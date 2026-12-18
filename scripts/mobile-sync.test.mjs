import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate as settle} from 'node:timers/promises';
import {queueMirror,startMirror} from '../approved-runtime/v7-events.js';

// Synthetic IndexedDB adapter. Writes are invisible until the transaction commits.
function fixture(t){
  const timers=t.mock.timers;
  timers.enable({apis:['setTimeout']});
  const tick=async ms=>{timers.tick(ms);await settle()};
  const events=new EventTarget(),rows=new Map(),calls=[];
  const link={enabled:true,local:'demo',dbName:'fixture',shopId:'test',
    async push(batch){
      calls.push(structuredClone(batch));
      return response(batch);
    }};
  let response=batch=>({accepted:batch.map(v=>v.id)});
  const originals=new Map();
  function expose(key,value){
    originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  }
  expose('ContaMirror',link);
  expose('navigator',{onLine:true});
  expose('IDBKeyRange',{bound:(from,to)=>({from,to})});
  expose('addEventListener',events.addEventListener.bind(events));
  expose('removeEventListener',events.removeEventListener.bind(events));
  const request=result=>{
    const req={result};
    queueMicrotask(()=>req.onsuccess());
    return req;
  };
  const meta={
    get:()=>request({id:'already-seeded'}),
    getAll:({from,to},limit)=>request([...rows.values()].filter(r=>r.id>=from&&r.id<=to).slice(0,limit)),
    delete:id=>rows.delete(id)
  };
  const db={name:link.dbName,db:{},run(stores,mode,setup){
    return new Promise((resolve,reject)=>{
      setup({objectStore:()=>meta},resolve,reject,fn=>fn);
      if(mode==='readwrite'&&stores.length===1)resolve();
    });
  }};
  t.after(async()=>{
    db.db=null;
    events.dispatchEvent(new Event('online'));
    await settle();
    for(const [key,d] of originals){
      if(d)Object.defineProperty(globalThis,key,d);else delete globalThis[key];
    }
  });
  let revision=0;
  function write(n=1){
    const tx=new EventTarget(),queued=[];
    tx.db=db;
    tx.objectStore=()=>({add:entry=>queued.push(entry)});
    revision++;
    queueMirror(tx,null,{originId:'demo',products:[],parties:[],accounts:[],records:
      Array.from({length:n},(_,i)=>({kind:'sale',id:revision+'-'+i,day:'2026-12-18',total:10,lines:[]}))
    },revision);
    return ()=>{
      for(const entry of queued)rows.set(entry.id,entry);
      tx.dispatchEvent(new Event('complete'));
    };
  }
  startMirror(db);
  return {db,rows,calls,write,tick,respond:fn=>{response=fn},online(){
    navigator.onLine=true;
    events.dispatchEvent(new Event('online'));
  }};
}
test('only committed changes trigger a coalesced report upload',async t=>{
  const f=fixture(t);await settle();
  f.write(); // Aborted transaction has no complete event.
  await f.tick(1000);
  assert.equal(f.calls.length,0);
  f.write()();f.write()();f.write()();
  await f.tick(349);
  assert.equal(f.calls.length,0);
  await f.tick(1);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].length,3);
  assert.equal(f.rows.size,0);
});
test('offline queue flushes on reconnect in ordered batches of 50',async t=>{
  const f=fixture(t);await settle();
  navigator.onLine=false;
  f.write(112)();
  await f.tick(35000);
  assert.equal(f.calls.length,0);
  assert.equal(f.rows.size,112);
  f.online();await settle();
  assert.deepEqual(f.calls.map(b=>b.length),[50,50,12]);
  assert.equal(f.rows.size,0);
});
test('lost and partial acknowledgements retain IDs; no overlapping requests',async t=>{
  const f=fixture(t);await settle();
  const first=Promise.withResolvers();
  f.respond(()=>first.promise);
  f.write(2)();await f.tick(350);
  f.online();f.write()();await f.tick(60000);
  assert.equal(f.calls.length,1);
  assert.equal(f.rows.size,3);
  first.reject(new Error('response lost'));await settle();
  f.respond(batch=>({accepted:[batch[0].id]}));
  await f.tick(1999);assert.equal(f.calls.length,1);
  await f.tick(1);assert.equal(f.rows.size,3);
  assert.deepEqual(f.calls[1].slice(0,2),f.calls[0]);
  f.respond(batch=>({accepted:batch.map(v=>v.id)}));
  await f.tick(3999);assert.equal(f.calls.length,2);
  await f.tick(1);
  assert.deepEqual(f.calls[2],f.calls[1]);
  assert.equal(f.rows.size,0);
});
test('changing accounts cannot acknowledge or move an in-flight batch',async t=>{
  const f=fixture(t);await settle();
  const first=Promise.withResolvers();
  f.respond(()=>first.promise);
  f.write()();await f.tick(350);
  globalThis.ContaMirror={...globalThis.ContaMirror,shopId:'other'};
  startMirror(f.db);
  first.resolve({accepted:[f.calls[0][0].id]});
  await settle();await f.tick(30000);
  assert.equal(f.rows.size,1);
  assert.equal(f.calls.length,1);
});
