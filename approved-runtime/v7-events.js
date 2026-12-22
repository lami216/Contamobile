// Projection for approved installations only. Do not copy raw business or authentication objects.
import {mobileLineTotal} from './invoice-amount.js';
import {MobileMirror} from './mirror-backup.js';

const clip=(s,limit=120)=>String(s??'').slice(0,limit);
const numeric=n=>Number.isFinite(+n)?+n:0;
const formatLine=(l,categories,products)=>{
  const product=products.get(String(l.product));
  const size=l.packSnapshot?.size;
  return {name:clip(l.name||product?.name||l.description||l.product||'—'),quantity:numeric(l.qty??l.delta),unitPrice:numeric(l.price),
    ...(size>1?{packSize:size,boxes:Math.floor(l.qty/size),pieces:l.qty%size}:{}),
    productId:clip(l.product),category:clip(categories.get(String(product?.categoryId))),
    ...(Number.isFinite(l.costAtSale)?{cost:l.costAtSale}:{}),lineTotal:numeric(mobileLineTotal(l))};
};
function project(state){
  const categories=new Map((state.categories||[]).map(c=>[String(c.id),c.name]));
  const products=new Map(state.products.map(p=>[String(p.id),p]));
  const parties=new Map(state.parties.map(p=>[String(p.id),p.name]));
  const accounts=new Map(state.accounts.map(a=>[String(a.id),a.name]));
  return (group,r)=>{
    if(group==='products')return {label:clip(r.name),sku:clip(r.sku),category:clip(categories.get(String(r.categoryId))),
      price:numeric(r.price),cost:numeric(r.cost),stock:Object.values(r.stocks||{}).reduce((sum,q)=>sum+numeric(q),0),
      packSize:r.packSize||1};
    if(group==='parties'||group==='accounts')return {label:clip(r.name),balance:numeric(r.balance)};
    if(group!=='records')return {label:clip(r.name)};
    const method=id=>clip(accounts.get(String(id))||id);
    const direction=r.kind==='return'?(r.returnParentKind==='purchase'?'in':'out'):
      r.kind==='employee-payment'?(r.employeePaymentDirection==='deposit'?'in':'out'):
      ['receive','deposit','collection'].includes(r.kind)?'in':['withdraw','pay'].includes(r.kind)?'out':'';
    const payments=r.v7Payments||((r.paid>0&&r.account!=null)?[{account:r.account,amount:r.paid}]:[]);
    const tenders=payments.map(p=>({method:method(p.account),amount:p.amount}));
    if(r.due>0)tenders.push({method:'note',amount:r.due});
    return {label:clip(r.title||r.kind),number:clip(r.number??r.id),day:r.businessDate||r.date,
      ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(r.dayCutoff)?{dayCutoff:r.dayCutoff}:{}),
      ...(Number.isFinite(Date.parse(r.recordedAt))?{recordedAt:new Date(r.recordedAt).toISOString()}:{}),
      ...(r.lateEntry===true?{lateEntry:true}:{}),...(r.manualDate===true?{manualDate:true}:{}),
      total:numeric(r.total),paid:numeric(r.paid),due:numeric(r.due),
      ...(r.kind==='transfer'&&r.account!=null&&r.to!=null?{fromMethod:method(r.account),toMethod:method(r.to)}:{}),
      ...(direction?{direction}:{}),
      warehouse:clip(r.warehouse),...(tenders.length?{tenders}:{}),
      ...(r.costKnown!==false&&Number.isFinite(r.profit)?{profit:r.profit}:{}),
      ...(r.party!=null?{party:clip(parties.get(String(r.party)))}:{}),
      lines:(r.lines||[]).map(l=>formatLine(l,categories,products))};
  };
}
const kinds={products:'product',parties:'party',accounts:'other',categories:'other',expenseCategories:'other'};
const type=k=>['sale','purchase','expense','return'].includes(k)?k:/transfer/.test(k)?'transfer':/pay|receive|deposit|withdraw|collection/.test(k)?'payment':/stock|adjustment/.test(k)?'stock':'other';
const isDead=r=>!!(r?.voided||r?.isArchived||r?.archived||r?.isDeleted);
const equivalent=(a,b,group)=>group==='records'?JSON.stringify(a)===JSON.stringify(b):
  ['name','price','cost','sku','categoryId','wholesale','packSize','type','balance','active'].every(key=>a[key]===b[key])
  &&JSON.stringify(a.stocks)===JSON.stringify(b.stocks)&&isDead(a)===isDead(b);
export function changes(previous,next,at=new Date().toISOString()){
  const events=[],before=previous&&project(previous),after=project(next);
  const actor=clip(globalThis.karnaCurrentActor?.()?.name);
  for(const group of ['records',...Object.keys(kinds)]){
    const old=new Map((previous?.[group]||[]).map(r=>[String(r.id),r]));
    const visit=(a,b)=>{
      const r=b||a,entityId=clip(group==='records'?r.id:group+'-'+r.id),kind=kinds[group]||type(r.kind);
      if(a&&b&&equivalent(a,b,group))return;
      const action=!b?'delete':isDead(b)?'void':a?'update':'create';
      const fields=b?after(group,b):before(group,a);
      const when=!previous&&Number.isFinite(Date.parse(r.updatedAt||r.createdAt||r.occurredAt))?new Date(r.updatedAt||r.createdAt||r.occurredAt).toISOString():at;
      events.push({id:crypto.randomUUID(),kind,entityId,action,at:when,...(actor?{actor}:{}),...fields,...(a?{before:before(group,a)}:{})});
    };
    for(const r of next[group]||[]){visit(old.get(String(r.id)),r);old.delete(String(r.id))}
    for(const r of old.values())visit(r,null);
  }
  return events;
}
const binding=()=>globalThis.ContaMirror?.enabled&&globalThis.ContaMirror.shopId?globalThis.ContaMirror:null;
const prefix=link=>'v7-out:'+encodeURIComponent(link.shopId)+':'+encodeURIComponent(link.local)+':';
function enqueue(tx,link,prev,next,revision){
  const meta=tx.objectStore('meta'),key=prefix(link);
  let i=0;
  for(const event of changes(prev,next)){
    const id=key+String(revision).padStart(16,'0')+':'+String(i++).padStart(8,'0')+':'+event.id;
    meta.add({id,event});
  }
  return i;
}
export function queueMirror(tx,prev,next,revision){
  const link=binding();
  if(link&&String(next.originId)===link.local&&(typeof link.backups==='function' ? tx.db.name===link.dbName : enqueue(tx,link,String(prev?.originId)===link.local?prev:null,next,revision))){
    // Upload only after the transaction commits. Local accounting never waits for the network.
    tx.addEventListener('complete',()=>watchers.get(tx.db.name)?.kick(),{once:true});
  }
}
const watchers=new Map();
export function startMirror(db){
  const link=binding();if(!link)return;
  const existing=watchers.get(db.name);
  if(typeof link.backups==='function'){
    if(existing?.link===link&&existing.db===db)return;
    existing?.stop();let timer;const controller=new MobileMirror(db,link);
    const run=()=>{clearTimeout(timer);if(!db.db||binding()!==link){watcher.stop();return;}controller.run().catch(()=>{}).finally(()=>{if(watchers.get(db.name)===watcher)timer=setTimeout(run,30000)});};
    const watcher={link,db,kick:()=>{if(!controller.flight){clearTimeout(timer);timer=setTimeout(run,1000)}},stop:()=>{clearTimeout(timer);controller.stopped=true;globalThis.removeEventListener?.('online',run);globalThis.removeEventListener?.('alkarna-network-available',run);if(watchers.get(db.name)===watcher)watchers.delete(db.name);if(globalThis.ContaMirrorController===controller)globalThis.ContaMirrorController=null}};
    watchers.set(db.name,watcher);globalThis.ContaMirrorController=controller;globalThis.addEventListener?.('online',run);globalThis.addEventListener?.('alkarna-network-available',run);run();return;
  }
  if(existing?.link===link&&existing.db===db)return;
  existing?.stop();
  const key=prefix(link);
  let timer,busy=false,pending=false,seeded=false,failures=0;
  const current=()=>db.db&&binding()===link&&watchers.get(db.name)===watcher;
  const online=()=>globalThis.navigator?.onLine!==false;
  function stop(){
    clearTimeout(timer);
    if(watchers.get(db.name)===watcher)watchers.delete(db.name);
    globalThis.removeEventListener?.('online',run);
  }
  function schedule(delay){
    clearTimeout(timer);
    timer=setTimeout(run,delay);
  }
  function kick(){
    if(!current())return stop();
    if(pending||failures||!online())return;
    pending=true;
    if(!busy)schedule(350);
  }
  async function run(){
    if(!current())return stop();
    if(busy){pending=true;return}
    clearTimeout(timer);
    pending=false;busy=true;
    try{
      if(!seeded){
        seeded=await db.run(['meta','snapshots'],'readwrite',(tx,done,abort,guard)=>{
          const meta=tx.objectStore('meta'),marker='v7-seed:'+encodeURIComponent(link.shopId)+':'+encodeURIComponent(link.local),req=meta.get(marker);
          req.onsuccess=guard(()=>{
            if(req.result)return done(true);
            const snap=tx.objectStore('snapshots').get('shop');
            snap.onsuccess=guard(()=>{
              if(!snap.result||String(snap.result.state.originId)!==link.local)return done(false);
              const count=meta.count(IDBKeyRange.bound(key,key+'\uffff'));
              count.onsuccess=guard(()=>{
                if(!count.result)enqueue(tx,link,null,snap.result.state,snap.result.revision);
                meta.put({id:marker});done(true);
              });
            });
          });
        });
      }
      if(!seeded||!online())return;
      for(let n=0;n<10;n++){
        const rows=await db.run(['meta'],'readonly',(tx,done,abort,guard)=>{
          const req=tx.objectStore('meta').getAll(IDBKeyRange.bound(key,key+'\uffff'),50);
          req.onsuccess=guard(()=>done(req.result));
        });
        if(!rows.length){failures=0;break}
        if(!current()||!online())break;
        // Budget each event once, even for a long invoice. Always preserve queue order.
        let bytes=2;
        const encoder=new TextEncoder();
        for(let i=0;i<rows.length;i++){
          bytes+=encoder.encode(JSON.stringify(rows[i].event)).length+1;
          if(i&&bytes>1500000){rows.length=i;break}
        }
        const response=await link.push(rows.map(r=>r.event));
        const accepted=new Set(response.accepted||[]);
        if(!rows.every(r=>accepted.has(r.event.id)))throw Error('Incomplete acknowledgement');
        if(!current())return;
        await db.run(['meta'],'readwrite',tx=>{for(const r of rows)tx.objectStore('meta').delete(r.id)});
        failures=0;
        if(n===9)pending=true;
      }
    }catch{
      // Retain original event IDs on timeout or partial acknowledgement.
      failures=Math.min(failures+1,5);
    }finally{
      busy=false;
      if(!current())stop();
      else if(!online())schedule(30000);
      else if(failures)schedule(Math.min(30000,2000*2**(failures-1)));
      else schedule(pending?350:30000);
    }
  }
  const watcher={link,db,kick,stop};
  watchers.set(db.name,watcher);
  globalThis.addEventListener?.('online',run);
  run();
}
