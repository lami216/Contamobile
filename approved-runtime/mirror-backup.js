import {validateState} from './database.js';
import {createDesktopBusinessBackup} from './desktop-backup-export.js';
const LOCK='v7-mirror-restore-lock', RECEIPT='v7-mirror-restore-receipt';
const fail=message=>{throw Error(message)};
const safeRevision=n=>Number.isSafeInteger(n)&&n>=0;
const hex=n=>typeof n==='string'&&/^[a-f0-9]{64}$/.test(n);
const secret=/^(password|passwordhash|passhash|pin|token|accesstoken|refreshtoken|session|sessiontoken|secret|devicekey|privatekey|license|licensetext|activationkey|proof|keyhash|viewerhash|viewerkey)$/i;
function canonical(value){
 if(value===null||typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(!value||typeof value!=='object')fail('Invalid snapshot value');
 return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
}
async function digest(text){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('')}
function sanitized(value){
 if(Array.isArray(value))return value.map(sanitized);
 if(value&&typeof value==='object'){
  const out={};
  for(const [key,item] of Object.entries(value)){
   if(['__proto__','constructor','prototype'].includes(key))fail('Unsafe snapshot key');
   if(secret.test(key))fail('Unexpected credential in business data');
   if(key==='users'){if(item===0)out[key]=0;else if(Array.isArray(item))out[key]=[];else fail('Invalid users field');}
   else out[key]=sanitized(item);
  }
  return out;
 }
 return value;
}
function publicUser(user){return Object.fromEntries(['id','name','username','role','active','capabilities'].filter(key=>Object.hasOwn(user,key)).map(key=>[key,structuredClone(user[key])]))}
export function mobileBusinessOnly(state){
 const copy=JSON.parse(JSON.stringify(state));
 validateState(copy);
 const result=sanitized(copy);
 result.users=[];
 validateState(result);return result;
}
export async function mobileEnvelope(shopId,state,createdAt){
 const mobileState=mobileBusinessOnly(state);
 const backup=JSON.parse(JSON.stringify(createDesktopBusinessBackup(mobileState,{createdAt}).backup));
 return {tenant:await digest(shopId),edition:'standard',backup,mobileState,mobileStateSha256:await digest(canonical(mobileState))};
}
export async function verifyMobileEnvelope(shopId,data){
 if(!data||data.tenant!==await digest(shopId)||data.edition!=='standard'||!hex(data.mobileStateSha256)||!data.mobileState||!Array.isArray(data.mobileState.users)||data.mobileState.users.length)fail('Backup belongs to another shop');
 const cleaned=mobileBusinessOnly(data.mobileState);
 if(canonical(cleaned)!==canonical(data.mobileState)||await digest(canonical(cleaned))!==data.mobileStateSha256)fail('Invalid mobile business snapshot');
 return cleaned;
}
const range=prefix=>IDBKeyRange.bound(prefix,prefix+'\uffff');
const key=shopId=>'v7-out:'+encodeURIComponent(shopId)+':';
async function purgeOutbox(tx,guard,shopId){
 // Cursor deletion is tied to the restore transaction, never performed before a commit.
 const request=tx.objectStore('meta').openCursor(range(key(shopId)));
 request.onsuccess=guard(()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue()}});
}
function scope(link){return {shopId:link.shopId,local:link.local||null,dbName:link.dbName}}
function sameScope(lock,link){return lock?.shopId===link.shopId&&lock.dbName===link.dbName&&lock.local===(link.local||null)}
function readRows(db,keys,work,mode='readonly'){
 return db.run(['snapshots','users','meta'],mode,(tx,done,abort,guard)=>{
  const v={};let remaining=keys.length;
  for(const [name,store,id] of keys){
   const request=id===null?tx.objectStore(store).getAll():tx.objectStore(store).get(id);
   request.onsuccess=guard(()=>{v[name]=request.result;if(!--remaining)work(tx,done,guard,v)})
  }
 },'Mirror backup transaction failed',true)
}
const rowKeys=[['row','snapshots','shop'],['lock','meta',LOCK],['receipt','meta',RECEIPT]];
async function readLocal(db){return readRows(db,rowKeys,(_tx,done,_guard,v)=>done(v))}
async function currentArchive(link,row){
 if(!row?.state||!safeRevision(row.revision)||row.revision===0||!Number.isFinite(Date.parse(row.updatedAt)))fail('No durable local snapshot');
 if(link.local&&String(row.state.originId)!==link.local)fail('Local shop mismatch');
 return mobileEnvelope(link.shopId,row.state,row.updatedAt);
}
async function freeze(db,link,pending,row,data){
 return readRows(db,rowKeys,(tx,done,_guard,v)=>{
  if(v.lock){if(!sameScope(v.lock,link)||v.lock.requestId!==pending.requestId)fail('Another restore is pending');done(v.lock);return}
  if(!v.row||v.row.revision!==row.revision||v.row.state.originId!==row.state.originId)fail('Local data changed; review again');
  const lock={id:LOCK,...scope(link),requestId:pending.requestId,epoch:pending.oldEpoch,revision:row.revision,originId:row.state.originId,data,phase:'frozen',backupId:pending.backup.id,expectedSha:pending.backup.sha256};
  tx.objectStore('meta').put(lock);done(lock);
 },'readwrite')
}
async function applyLocal(db,link,lock,reply){
 if(reply.requestId!==lock.requestId||reply.backupId!==lock.backupId||!hex(reply.backupSha256)||reply.backupSha256!==lock.expectedSha||reply.revision!==lock.revision+1||typeof reply.newEpoch!=='string'||reply.newEpoch===lock.epoch||!reply.recoveryBackupId)fail('Restore reply scope mismatch');
 if(await digest(canonical(reply.data))!==reply.backupSha256)fail('Restore payload checksum mismatch');
 const state=await verifyMobileEnvelope(link.shopId,reply.data);
 if(state.originId!==lock.originId)fail('Local shop origin mismatch');
 return readRows(db,[...rowKeys,['users','users',null]],(tx,done,guard,v)=>{
  if(!sameScope(v.lock,link)||v.lock.requestId!==lock.requestId)fail('Missing durable restore lock');
  if(v.lock.phase==='committed'){
   if(v.receipt?.requestId!==lock.requestId||v.receipt.backupSha256!==reply.backupSha256||v.receipt.epoch!==reply.newEpoch||v.row?.revision!==reply.revision)fail('Invalid durable restore receipt');
   done(v.receipt);return;
  }
  if(v.row?.revision!==lock.revision||v.row.state.originId!==lock.originId)fail('Local data changed despite restore lock');
  // Store the pre-restore data locally, including the existing accounts, and
  // preserve all account credentials/roles in the live database.
  const now=new Date().toISOString(),meta=tx.objectStore('meta'),snapshots=tx.objectStore('snapshots');
  meta.put({id:'safety-backup',backup:{state:v.row.state,users:v.users},savedAt:now});
  snapshots.put({id:'safety-backup',state:v.row.state,users:[],updatedAt:now});
  const restored={...state,users:v.users.map(publicUser)};
  // Existing in-progress invoices/transfer drafts must not be replayed after a
  // clock/epoch rollback. Preserve highest draft epochs and advance them.
  for(const field of ['posDraftEpochs']){
   const old=v.row.state[field]||{},next=restored[field]||{};
   if(typeof old==='object'&&typeof next==='object'&&!Array.isArray(old)&&!Array.isArray(next)){
    restored[field]=Object.fromEntries([...new Set([...Object.keys(old),...Object.keys(next),...v.users.map(u=>String(u.id))])].map(k=>{
      const n=Math.max(old[k]||0,next[k]||0);if(!safeRevision(n)||n===Number.MAX_SAFE_INTEGER)fail('Invalid local draft generation');return [k,n+1];
    }));
   }
  }
  const beforeWorkflow=v.row.state.workflowDraftEpochs||{},afterWorkflow=restored.workflowDraftEpochs||{};
  restored.workflowDraftEpochs=Object.fromEntries([...new Set([...Object.keys(beforeWorkflow),...Object.keys(afterWorkflow),...v.users.map(u=>String(u.id))])].map(id=>[id,Object.fromEntries(['transfer','adjustment','expense'].map(kind=>{
   const n=Math.max(beforeWorkflow[id]?.[kind]||0,afterWorkflow[id]?.[kind]||0);if(!safeRevision(n)||n===Number.MAX_SAFE_INTEGER)fail('Invalid workflow draft generation');return [kind,n+1]
  }))]));
  validateState(restored);
  // Advance revision, preserve local login and device activation; discard old projection queue.
  snapshots.put({id:'shop',state:restored,revision:reply.revision,updatedAt:now});
  const vr=meta.get('cloud-backup-revision');
  vr.onsuccess=guard(()=>{const prior=vr.result?.value??lock.revision;if(!safeRevision(prior)||prior===Number.MAX_SAFE_INTEGER)fail('Invalid local backup revision');meta.put({id:'cloud-backup-revision',value:Math.max(prior+1,reply.revision)})});
  purgeOutbox(tx,guard,link.shopId);
  const receipt={id:RECEIPT,...scope(link),requestId:lock.requestId,epoch:reply.newEpoch,revision:reply.revision,backupSha256:reply.backupSha256};
  meta.put(receipt);meta.put({id:LOCK,...scope(link),requestId:lock.requestId,phase:'committed'});
  done(receipt);
 },'readwrite')
}
async function completeLocal(db,link,receipt){
 return readRows(db,rowKeys,(tx,done,_guard,v)=>{
  if(!sameScope(v.lock,link)||v.lock.phase!=='committed'||v.lock.requestId!==receipt.requestId||v.receipt?.backupSha256!==receipt.backupSha256||v.row?.revision!==receipt.revision)fail('Restore receipt changed');
  tx.objectStore('meta').delete(LOCK);done(receipt);
 },'readwrite')
}
export const mirrorLockKey=LOCK;
export class MobileMirror {
 constructor(db,link,{onRestore=()=>globalThis.location?.reload(),now=()=>Date.now()}={}){
  this.db=db;this.link=link;this.onRestore=onRestore;this.now=now;this.status=null;this.lastError=null;this.flight=null;this.lastCapture=0;this.stopped=false;this.listeners=new Set();
 }
 tell(){for(const listener of this.listeners)listener(this)}
 async call(action,fields={}){
  const value=await this.link.backups({mirrorBackupVersion:1,action,...fields});
  if(!value||value.error)fail(value?.error||'Missing server response');return value;
 }
 async statusNow(){const s=await this.call('status');if(typeof s.epoch!=='string'||!Number.isSafeInteger(s.revision)||s.revision< -1)fail('Invalid mirror status');this.status=s;return s}
 async resume(local){
  const lock=local.lock;
  if(!sameScope(lock,this.link))fail('Local restore belongs to another binding');
  let receipt;
  if(lock.phase==='committed'){receipt=local.receipt;if(!sameScope(receipt,this.link)||receipt.requestId!==lock.requestId)fail('Missing local restore receipt');}
  else{
   if(lock.phase!=='frozen')fail('Invalid restore lock');
   const remote=await this.call('restore-status',{requestId:lock.requestId});
   if(remote.requestId!==lock.requestId||remote.oldEpoch!==lock.epoch)fail('Restore status scope mismatch');
   if(remote.status==='cancelled'){
    await readRows(this.db,rowKeys,(tx,done,_guard,v)=>{
     if(!sameScope(v.lock,this.link)||v.lock.phase!=='frozen'||v.lock.requestId!==lock.requestId||v.row?.revision!==lock.revision)fail('Cancelled restore has changed locally');
     tx.objectStore('meta').delete(LOCK);done(true);
    },'readwrite');
    this.status=await this.statusNow();this.lastError=null;this.tell();await this.onRestore({cancelled:true,requestId:lock.requestId});return false;
   }
   if(!['requested','applied'].includes(remote.status))fail('Unexpected restore status');
   const reply=await this.call('apply',{requestId:lock.requestId,epoch:lock.epoch,revision:lock.revision,data:lock.data,confirmation:'RESTORE-DEVICE:'+lock.requestId});
   receipt=await applyLocal(this.db,this.link,lock,reply);
  }
  const ack=await this.call('ack',{requestId:receipt.requestId,epoch:receipt.epoch,revision:receipt.revision,backupSha256:receipt.backupSha256});
  if(ack.restored!==true||ack.epoch!==receipt.epoch||ack.revision!==receipt.revision||ack.projectionPending!==false)fail('Restore acknowledgement rejected');
  await completeLocal(this.db,this.link,receipt);
  this.status=await this.statusNow().catch(()=>null);this.lastError=null;this.tell();await this.onRestore(receipt);return true;
 }
 async run(force=false){
  if(this.stopped)return;
  if(this.flight)return this.flight;
  this.flight=(async()=>{
   try{
    const local=await readLocal(this.db);if(!local.row)return;
    if(local.lock){await this.resume(local);return}
    const status=await this.statusNow();
    if(status.pending){this.tell();return}
    if(local.row.revision<status.revision)fail('Server backup revision is newer than local data; review with support');
    if(local.row.revision===status.revision&&status.backupId){this.lastError=null;await this.clearLegacyQueue();return;}
    if(!force&&this.now()-this.lastCapture<60000&&status.backupId)return;
    const data=await currentArchive(this.link,local.row);
    const result=await this.call('capture',{epoch:status.epoch,revision:local.row.revision,data});
    if(result.revision!==local.row.revision||result.epoch!==status.epoch)fail('Backup acknowledgement mismatch');
    this.lastCapture=this.now();await this.clearLegacyQueue();this.status=await this.statusNow();this.lastError=null;
   }catch(error){this.lastError=error.message;throw error}
   finally{this.tell()}
  })();
  try{return await this.flight}finally{this.flight=null}
 }
 async clearLegacyQueue(){
  if(this.legacyCleared)return;
  await this.db.run(['meta'],'readwrite',(tx,done,_abort,guard)=>{purgeOutbox(tx,guard,this.link.shopId);done(true)},'Could not clear acknowledged projection queue',true);
  this.legacyCleared=true;
 }
 async approve(pending){
  if(this.flight)await this.flight;
  const status=await this.statusNow();
  if(!pending||status.pending?.requestId!==pending.requestId||status.pending.status!=='requested'||!hex(status.pending.backup?.sha256))fail('Restore request changed');
  const local=await readLocal(this.db);
  if(!local.row||local.lock)fail('Local restore already pending');
  const data=await currentArchive(this.link,local.row);
  await freeze(this.db,this.link,status.pending,local.row,data);
  return this.run(true);
 }
}



