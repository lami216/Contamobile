import {startMirror,queueMirror} from './v7-events.js';
import {validateFeatureState} from './upgrade-state.js';
import {CAPABILITIES} from './permissions.js';
import {historicalSettlementProjection} from './historical-settlement.js';
import {sha256Hex} from './accounting-hash.js';
export class StoreError extends Error {}
function historicalSettlementPartyMatches(party,sourceId){
 if(!party||sourceId==null)return false;
 const canonical=String(sourceId);
 if([party.desktopId,party.canonicalId].some(value=>value!=null&&String(value)===canonical))return true;
 for(const key of [party.importKey,...(Array.isArray(party.importKeys)?party.importKeys:[])]){
  if(key==='desktop:parties:'+canonical||key==='canonical:parties:'+canonical)return true;
  if(typeof key!=='string')continue;
  const native=key.match(/^mobile:(.+):parties:([1-9]\d*)$/);
  if(native&&Number.isSafeInteger(Number(native[2]))&&canonical==='mobile:'+sha256Hex(native[1]).slice(0,32)+':party:'+native[2])return true;
 }
 return false;
}
function validateHistoricalSettlement(state,record,finite){
 const source=record.desktop,party=state.parties.find(row=>row.id===record.party),projection=historicalSettlementProjection(source);
 if(record.importReadOnly!==true||record.importReadOnlyReason!=='historical-settlement'||
  typeof record.desktopId!=='string'||!record.desktopId||source?.id!==record.desktopId||source.kind!=='settlement'||
  !historicalSettlementPartyMatches(party,source.partyId)||!projection||!finite(record.partyBalanceDelta)||record.partyBalanceDelta!==projection.partyBalanceDelta||
  record.total!==source.total||record.status!==(source.status||'posted')||record.voided!==(source.status==='voided')||
  (record.paid??0)!==0||(record.due??0)!==0||record.account!=null||record.otherParty!=null||record.lines.length||
  [record.warehouse,record.from,record.toWarehouse,record.to].some(value=>value!=null))throw new StoreError('بيانات التسوية التاريخية غير صالحة');
}
export class ShopDatabase {
  constructor(name='alkarna-site-v1'){this.name=name;this.db=null;this.revision=0;this.opening=null}
  async open(){
    if(this.opening)return this.opening;
    if(this.db)return this;
    const opening=(async()=>{
      const connection=await new Promise((resolve,reject)=>{
        const request=indexedDB.open(this.name,1);let blocked=false;
        request.onupgradeneeded=()=>{for(const name of ['snapshots','users','meta'])if(!request.result.objectStoreNames.contains(name))request.result.createObjectStore(name,{keyPath:'id'})};
        request.onblocked=()=>{blocked=true;reject(new StoreError('أغلق نوافذ المحل الأخرى ثم أعد المحاولة. لم تتغير بياناتك.'))};
        request.onsuccess=()=>{if(blocked){request.result.close();return}resolve(request.result)};
        request.onerror=()=>reject(new StoreError('تعذّر فتح التخزين المحلي. لم تُحذف بياناتك أو تُعد تهيئتها.',{cause:request.error}));
      });
      if(!['snapshots','users','meta'].every(name=>connection.objectStoreNames.contains(name))){connection.close();throw new StoreError('بنية التخزين المحلي غير مكتملة. لا تُنشئ محلاً جديدًا؛ استخدم مدخل دعم استرجاع البيانات.')}
      const invalidate=()=>{connection.close();if(this.db===connection)this.db=null};
      connection.onversionchange=invalidate;connection.onclose=()=>{if(this.db===connection)this.db=null};this.db=connection;return this;
    })();
    this.opening=opening;try{return await opening}finally{if(this.opening===opening)this.opening=null}
  }
  async transaction(stores,mode='readonly'){
    for(let attempt=0;attempt<2;attempt++){
      await this.open();const connection=this.db;if(!connection)continue;
      try{return connection.transaction(stores,mode)}catch(error){
        if(error?.name!=='InvalidStateError'||attempt===1)throw error;
        // Retry only transaction CREATION after a closed connection. No read/write request
        // has run yet; aborted or uncertain financial transactions are never replayed.
        if(this.db===connection)this.db=null;connection.close();
      }
    }
    throw new StoreError('تعذّر إعادة فتح التخزين المحلي. أعد فتح التطبيق دون حذف بياناته.');
  }
  async run(stores,mode,setup,message='لم يكتمل الحفظ؛ لم تُسجّل العملية',mirrorInternal=false){
    const names=Array.isArray(stores)?stores:[stores];
    const checkLock=mode==='readwrite'&&!mirrorInternal&&names.some(name=>['snapshots','users'].includes(name));
    const tx=await this.transaction(checkLock?[...new Set([...names,'meta'])]:stores,mode);
    return new Promise((resolve,reject)=>{
      let value,failure=null;
      const abort=error=>{failure=error;try{tx.abort()}catch{reject(failure)}};
      const guard=fn=>(...args)=>{try{fn(...args)}catch(error){abort(error)}};
      tx.oncomplete=()=>failure?reject(failure):resolve(value);
      tx.onabort=()=>reject(failure||new StoreError(tx.error?.name==='QuotaExceededError'?'مساحة الجهاز غير كافية للحفظ. لم تُسجّل العملية؛ حرّر مساحة ثم أعد المحاولة.':message,{cause:tx.error}));
      tx.onerror=()=>{}; // Let IndexedDB abort first; never report failure while a write may still commit.
      const start=guard(()=>setup(tx,result=>{value=result},abort,guard));
      if(checkLock){const lock=tx.objectStore('meta').get('v7-mirror-restore-lock');lock.onsuccess=guard(()=>{if(lock.result)throw new StoreError('استرجاع النسخة قيد التأكيد. لم تُسجّل العملية.');start()});}else start();
    });
  }
  async get(store,id){return this.run(store,'readonly',(tx,result)=>{const request=tx.objectStore(store).get(id);request.onsuccess=()=>result(request.result)},'تعذّرت قراءة البيانات المحلية')}
  async all(store){return this.run(store,'readonly',(tx,result)=>{const request=tx.objectStore(store).getAll();request.onsuccess=()=>result(request.result)},'تعذّرت قراءة البيانات المحلية')}
  async cloudSnapshot(){
    return this.run(['snapshots','users','meta'],'readonly',(tx,result,abort,guard)=>{
      const values={};let pending=3;
      const done=guard(()=>{if(--pending)return;const row=values.shop;assertShop(row);validateState(row.state);validateUsers(values.users);
        const revision=values.version?.value??row.revision;if(!Number.isSafeInteger(revision)||revision<0)throw new StoreError('تعذّر قراءة إصدار النسخ؛ بيانات المحل لم تتغير');
        result({revision,payload:{format:'alkarna-web-backup',schemaVersion:1,createdAt:new Date().toISOString(),state:row.state,users:values.users}});
      });
      for(const [key,request]of [['shop',tx.objectStore('snapshots').get('shop')],['users',tx.objectStore('users').getAll()],['version',tx.objectStore('meta').get('cloud-backup-revision')]])request.onsuccess=()=>{values[key]=request.result;done()};
    },'تعذّر تجهيز نسخة متسقة؛ بيانات المحل لم تتغير');
  }
  async put(store,value){const copy=structuredClone(value);return this.run(store,'readwrite',(tx,result)=>{tx.objectStore(store).put(copy);result(copy)})}
  async applyCloudBootstrap(prepared){
    const p=structuredClone(prepared);
    const ids=['grantId','intentId','shopId','ownerId','backupId'];
    if(p?.stage!=='prepared'||p.purpose!=='cloud-bootstrap'||!ids.every(key=>typeof p[key]==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(p[key]))||! /^[a-f0-9]{64}$/.test(p.sha256||'')||typeof p.text!=='string')throw new StoreError('تفويض استعادة نسخة السيرفر غير صالح');
    const bytes=new TextEncoder().encode(p.text);
    if(bytes.length<2||bytes.length>8*1024*1024)throw new StoreError('حجم نسخة السيرفر غير صالح');
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    if(hash!==p.sha256)throw new StoreError('لم تتطابق بصمة نسخة السيرفر');
    let payload;
    try{payload=JSON.parse(p.text)}catch{throw new StoreError('نسخة السيرفر غير صالحة')}
    if(payload.format!=='alkarna-web-backup'||payload.schemaVersion!==1||payload.state?.originId!==p.shopId)throw new StoreError('النسخة لا تطابق المحل الموافق عليه');
    validateState(payload.state);validateUsers(payload.users);
    if(!payload.users.some(user=>user.id===p.ownerId&&user.role==='owner'&&user.active!==false))throw new StoreError('حساب المالك غير موجود في النسخة');
    const copy=structuredClone(payload.state),users=structuredClone(payload.users);
    const outcome=await this.run(['snapshots','users','meta'],'readwrite',(tx,result,abort,guard)=>{
      const snapshots=tx.objectStore('snapshots'),accounts=tx.objectStore('users'),meta=tx.objectStore('meta'),values={};let pending=5;
      const done=guard(()=>{
        if(--pending)return;
        const receipt=values.receipt;
        if(receipt){
          if(!ids.every(key=>receipt[key]===p[key])||receipt.sha256!==p.sha256||values.shop?.state?.originId!==p.shopId)throw new StoreError('إيصال الاستعادة لا يطابق النسخة');
          result({alreadyApplied:true,revision:values.shop.revision});return;
        }
        if(values.shop||values.userCount||values.snapshotCount||values.metaCount)throw new StoreError('هذا الهاتف يحتوي بيانات. استعادة الهاتف البديل تتطلب محلاً فارغًا');
        const now=new Date().toISOString(),scope=Object.fromEntries(ids.map(key=>[key,p[key]]));
        queueMirror(tx,null,copy,1);
        snapshots.put({id:'shop',state:copy,revision:1,updatedAt:now});
        for(const user of users)accounts.put(user);
        meta.put({id:'cloud-bootstrap:'+p.grantId,...scope,sha256:p.sha256,appliedAt:now});
        const reportedRevision=typeof p.localRevision==='string'&&/^\d+$/.test(p.localRevision)?Number(p.localRevision):p.localRevision;
        const sourceRevision=Number.isSafeInteger(reportedRevision)&&reportedRevision>=0&&reportedRevision<Number.MAX_SAFE_INTEGER?reportedRevision:0;
        meta.put({id:'cloud-backup-revision',value:sourceRevision+1});
        result({alreadyApplied:false,revision:1});
      });
      for(const [key,request]of [['receipt',meta.get('cloud-bootstrap:'+p.grantId)],['shop',snapshots.get('shop')],['userCount',accounts.count()],['snapshotCount',snapshots.count()],['metaCount',meta.count()]])request.onsuccess=()=>{values[key]=request.result;done()};
    },'لم تكتمل الاستعادة؛ أعد المحاولة دون حذف التطبيق');
    this.revision=outcome.revision;return outcome;
  }
  async createSession(user,session){
    // Password verification is asynchronous; recovery may have replaced that
    // account meanwhile. Bind the session to the verified record atomically.
    const expected=structuredClone(user),copy=structuredClone(session);
    if(!expected||typeof copy?.id!=='string'||!copy.id.startsWith('session:')||copy.user!==expected.id||!Number.isFinite(copy.expiresAt))throw loginChanged();
    return this.run(['users','meta'],'readwrite',(tx,result,abort,guard)=>{
      const request=tx.objectStore('users').get(expected.id);
      request.onsuccess=guard(()=>{
        if(request.result?.active===false||!sameStoredRecord(request.result,expected))throw loginChanged();
        tx.objectStore('meta').put(copy);result(copy);
      });
    });
  }
  async load(){
    const loaded=await this.run(['snapshots','users','meta'],'readonly',(tx,result,abort,guard)=>{
      const values={};let pending=4;
      const done=guard(()=>{
        if(--pending)return;
        const row=values.shop;
        if(!row){
          if(values.users||values.snapshots||values.meta)throw incompleteShop();
          result({state:null,revision:0});return;
        }
        assertShop(row);try{validateState(row.state)}catch(error){throw new StoreError('بيانات المحل غير مكتملة أو غير صالحة. لم تُستبدل؛ استخدم مدخل دعم استرجاع البيانات.',{cause:error})}
        result({state:row.state,revision:row.revision});
      });
      for(const [key,request]of [['shop',tx.objectStore('snapshots').get('shop')],['users',tx.objectStore('users').count()],['snapshots',tx.objectStore('snapshots').count()],['meta',tx.objectStore('meta').count()]])request.onsuccess=()=>{values[key]=request.result;done()};
    },'تعذّر قراءة المحل؛ لم تتغير البيانات المحلية');
    this.revision=loaded.revision;startMirror(this);return loaded.state;
  }
  async accountingResetBootstrap(){
    return this.run(['snapshots','users','meta'],'readonly',(tx,result,abort,guard)=>{
      const values={};let pending=3;
      const done=guard(()=>{if(--pending)return;const b=values.bootstrap;if(!b){result(null);return}
        if(values.users!==0||values.shop?.state?.originId!==b.shopId||!validResetTarget(b))throw incompleteShop();
        result(structuredClone(b));
      });
      for(const [key,request]of [['shop',tx.objectStore('snapshots').get('shop')],['users',tx.objectStore('users').count()],['bootstrap',tx.objectStore('meta').get('accounting-reset-bootstrap')]])request.onsuccess=()=>{values[key]=request.result;done()};
    });
  }
  async resetAccounting(prepared,emptyState){
    const p=structuredClone(prepared),copy=structuredClone(emptyState),expected=this.revision;
    if(p?.stage!=='prepared'||!validResetTarget(p)||p.accountingResetId!==p.requestId)throw new StoreError('تفويض تهيئة المحاسبة غير صالح');
    validateState(copy);
    if(copy.originId!==p.shopId||copy.products.length||copy.parties.length||copy.records.length||copy.users?.length||copy.accounts.some(a=>a.balance!==0))throw new StoreError('بيانات بداية المحاسبة غير صالحة');
    const outcome=await this.run(['snapshots','users','meta'],'readwrite',(tx,result,abort,guard)=>{
      const snapshots=tx.objectStore('snapshots'),users=tx.objectStore('users'),meta=tx.objectStore('meta'),values={};let pending=4;
      const done=guard(()=>{
        if(--pending)return;const receipt=values.meta.find(x=>x.id==='accounting-reset:'+p.requestId),row=values.shop;
        if(receipt){if(!sameResetTarget(receipt,p))throw new StoreError('تعارض في إيصال تهيئة المحاسبة');assertShop(row);result({alreadyApplied:true,revision:row.revision});return}
        assertShop(row);if(row.revision!==expected)throw revisionConflict();
        if(row.state.originId!==p.shopId||!values.owner||values.owner.role!=='owner'||values.owner.active===false)throw new StoreError('التفويض لا يخص مالك هذا المحل');
        const oldCloud=values.meta.find(x=>x.id==='cloud-backup-revision')?.value??expected;
        if(!Number.isSafeInteger(oldCloud)||oldCloud<0)throw new StoreError('إصدار النسخ غير صالح؛ لم تتغير البيانات');
        const now=new Date().toISOString(),target={requestId:p.requestId,grantId:p.grantId,intentId:p.intentId,shopId:p.shopId,ownerId:p.ownerId};
        // Only non-secret single-use receipts survive. No business rollback snapshot,
        // user verifier, session, import, cached recovery intent or cloud consent remains.
        const receipts=values.meta.filter(x=>typeof x.id==='string'&&(x.id.startsWith('accounting-reset:')||x.id.startsWith('owner-recovery:')));
        snapshots.clear();users.clear();meta.clear();for(const receipt of receipts)meta.put(receipt);
        snapshots.put({id:'shop',state:copy,revision:expected+1,updatedAt:now});
        meta.put({id:'accounting-reset:'+p.requestId,...target,appliedAt:now});
        meta.put({id:'accounting-reset-barrier',requestId:p.requestId});
        meta.put({id:'accounting-reset-bootstrap',...target});
        meta.put({id:'cloud-backup-revision',value:Math.max(oldCloud,expected)+1});
        result({alreadyApplied:false,revision:expected+1});
      });
      for(const [key,request]of [['shop',snapshots.get('shop')],['owner',users.get(p.ownerId)],['receipt',meta.get('accounting-reset:'+p.requestId)],['meta',meta.getAll()]])request.onsuccess=()=>{values[key]=request.result;done()};
    },'لم تكتمل التهيئة؛ بقيت بياناتك السابقة');
    this.revision=outcome.revision;return outcome;
  }
  async recoverOwner(prepared){
    const p=structuredClone(prepared),password=p?.password;
    if(p?.stage!=='prepared'||!['shopId','ownerId','requestId','grantId','intentId'].every(k=>typeof p[k]==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(p[k]))||password?.algorithm!=='PBKDF2-SHA256'||password.iterations!==210000||! /^[a-f0-9]{32}$/.test(password.salt)||! /^[a-f0-9]{64}$/.test(password.hash))throw new StoreError('تفويض الاستعادة غير صالح');
    const hasUsername=Object.hasOwn(p,'username'),username=hasUsername?normalizeRecoveryUsername(p.username):null;
    // Credentials, public profile, receipt and session revocation commit together.
    // Legacy password-only recovery deliberately retains the original snapshot bytes.
    const outcome=await this.run(['users','meta','snapshots'],'readwrite',(tx,setResult,abort,guard)=>{
      const users=tx.objectStore('users'),meta=tx.objectStore('meta'),result={applied:true,alreadyApplied:false};setResult(result);
      const deny=message=>abort(new StoreError(message)),receipt=meta.get('owner-recovery:'+p.grantId);
      receipt.onsuccess=guard(()=>{
        if(receipt.result){const r=receipt.result;if(r.ownerId!==p.ownerId||r.shopId!==p.shopId||r.intentId!==p.intentId||r.requestId!==p.requestId)return deny('تعارض في إيصال الاستعادة');result.alreadyApplied=true;
          const current=users.get(p.ownerId);current.onsuccess=guard(()=>{if(current.result)result.username=current.result.username;});return}
        const shop=tx.objectStore('snapshots').get('shop');shop.onsuccess=guard(()=>{
          if(shop.result?.state?.originId!==p.shopId)return deny('هذا التفويض يخص محلاً آخر');
          const barrier=meta.get('accounting-reset-barrier');barrier.onsuccess=guard(()=>{
          if(barrier.result&&p.accountingResetId!==barrier.result.requestId)return deny('انتهى تفويض الاستعادة بعد تهيئة المحاسبة؛ اطلب تفويضًا جديدًا');
          const all=users.getAll();all.onsuccess=guard(()=>{
            const owner=all.result.find(user=>user.id===p.ownerId);
            if(owner?.role!=='owner'||owner.active===false)return deny('الاستعادة خاصة بحساب المالك الفعال');
            if(hasUsername&&all.result.some(user=>user.id!==p.ownerId&&typeof user.username==='string'&&user.username.trim().toLowerCase()===username))throw recoveryUsernameError('RECOVERY_USERNAME_TAKEN','اسم المستخدم مستخدم لحساب آخر. اختر اسمًا مختلفًا.');
            const priorRevision=shop.result.revision,recovered={...owner,password:structuredClone(password),updatedAt:new Date().toISOString(),...(hasUsername?{username}:{})};
            users.put(recovered);result.username=recovered.username;
            if(hasUsername&&username!==owner.username){
              const row=shop.result;assertShop(row);
              row.state.users=all.result.map(user=>user.id===p.ownerId?recovered:user).map(user=>({id:user.id,name:user.name,username:user.username,role:user.role,active:user.active,capabilities:user.capabilities}));
              row.revision++;row.updatedAt=new Date().toISOString();tx.objectStore('snapshots').put(row);result.revision=row.revision;
            }
            advanceCloudRevision(tx,guard,priorRevision);
            meta.put({id:'owner-recovery:'+p.grantId,ownerId:p.ownerId,shopId:p.shopId,intentId:p.intentId,requestId:p.requestId,username:recovered.username,appliedAt:new Date().toISOString()});
            const cursor=meta.openCursor();cursor.onsuccess=guard(()=>{const c=cursor.result;if(c){if(typeof c.value.id==='string'&&c.value.id.startsWith('session:')&&c.value.user===p.ownerId)c.delete();c.continue()}});
          });
          });
        });
      });
    },'لم تكتمل الاستعادة؛ أعد المحاولة');
    // The app reloads its financial state before adopting this newer revision.
    // In-flight actions must retain their old revision and reject stale writes.
    return outcome;
  }
  async save(state,backup=null,userChanges=[]){
    const copy=structuredClone(state),savedBackup=backup?structuredClone(backup):null,changes=structuredClone(userChanges),expected=this.revision;validateState(copy);
    if(!Array.isArray(changes)||changes.some(change=>!change||!change.user||!Object.hasOwn(change,'expectedUser'))||new Set(changes.map(change=>change.user.id)).size!==changes.length)throw new StoreError('حسابات المستخدمين غير صالحة في النسخة');
    const revision=await this.run(['snapshots','meta','users'],'readwrite',(tx,result,abort,guard)=>{
      const store=tx.objectStore('snapshots'),request=store.get('shop');
      const write=guard(row=>{
        if(row)assertShop(row);
        if((row?.revision??0)!==expected)throw revisionConflict();
        const finish=()=>{
          if(savedBackup)store.put({id:'before-compact-product-names',state:savedBackup,updatedAt:new Date().toISOString()});
          queueMirror(tx,row?.state,copy,expected+1);
          store.put({id:'shop',revision:expected+1,state:copy,updatedAt:new Date().toISOString()});result(expected+1);
          advanceCloudRevision(tx,guard,expected);
        };
        if(!changes.length){finish();return}
        const users=tx.objectStore('users'),request=users.getAll();
        request.onsuccess=guard(()=>{
          const merged=new Map(request.result.map(user=>[user.id,user]));
          for(const change of changes){
            const current=merged.get(change.user.id);
            // Owner recovery changes credentials without advancing the shop revision.
            // Check the edited account independently so a stale form cannot undo it.
            if(change.expectedUser===null?current!==undefined:!current||!sameStoredRecord(current,change.expectedUser))throw revisionConflict();
            merged.set(change.user.id,change.user);
          }
          const allUsers=[...merged.values()];validateUsers(allUsers);
          copy.users=allUsers.map(user=>({id:user.id,name:user.name,username:user.username,role:user.role,active:user.active,capabilities:user.capabilities}));
          for(const change of changes)users.put(change.user);
          finish();
        });
      });
      request.onsuccess=guard(()=>{
        if(request.result){write(request.result);return}
        let pending=3,total=0;for(const name of ['snapshots','meta','users']){const count=tx.objectStore(name).count();count.onsuccess=guard(()=>{total+=count.result;if(--pending===0){if(total)throw incompleteShop();write(null)}})}
      });
    });
    this.revision=revision;return revision;
  }
  async replace(state,users){
    // Clone and validate before opening a write transaction. In particular boolean/object
    // IDs are invalid IDB keys and must never throw only AFTER users.clear() was queued.
    const copy=structuredClone(state),incoming=structuredClone(users),expected=this.revision;validateState(copy);validateUsers(incoming);
    const revision=await this.run(['snapshots','users','meta'],'readwrite',(tx,result,abort,guard)=>{
      const snapshots=tx.objectStore('snapshots'),accounts=tx.objectStore('users'),meta=tx.objectStore('meta'),values={};let pending=5;
      const done=guard(()=>{
        if(--pending)return;const old=values.shop;
        if(old)assertShop(old);else if(values.users.length||values.snapshots||values.meta)throw incompleteShop();
        if((old?.revision??0)!==expected)throw revisionConflict();
        if(values.bootstrap&&(values.users.length||copy.originId!==values.bootstrap.shopId||incoming.length!==1||incoming[0].id!==values.bootstrap.ownerId||incoming[0].role!=='owner'))throw new StoreError('أنشئ حساب المالك لبدء المحاسبة الجديدة');
        const now=new Date().toISOString();
        if(old&&!values.bootstrap){
          meta.put({id:'safety-backup',backup:{state:old.state,users:values.users},savedAt:now});
          snapshots.put({id:'safety-backup',state:old.state,users:[],updatedAt:now});
        }
        queueMirror(tx,old?.state,copy,expected+1);
        snapshots.put({id:'shop',state:copy,revision:expected+1,updatedAt:now});accounts.clear();for(const user of incoming)accounts.put(user);result(expected+1);
        if(values.bootstrap)meta.delete('accounting-reset-bootstrap');
        advanceCloudRevision(tx,guard,expected);
      });
      for(const [key,request]of [['shop',snapshots.get('shop')],['users',accounts.getAll()],['snapshots',snapshots.count()],['meta',meta.count()],['bootstrap',meta.get('accounting-reset-bootstrap')]])request.onsuccess=()=>{values[key]=request.result;done()};
    },'فشلت الاستعادة؛ بقيت البيانات السابقة');
    this.revision=revision;
  }
}
function validResetTarget(value){return ['shopId','ownerId','requestId','grantId','intentId'].every(k=>typeof value?.[k]==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(value[k]))}
function recoveryUsernameError(code,message){const error=new StoreError(message);error.code=code;return error}
function normalizeRecoveryUsername(value){
  if(typeof value!=='string')throw recoveryUsernameError('RECOVERY_USERNAME_INVALID','أدخل اسم مستخدم صالحًا.');
  const username=value.trim().toLowerCase();
  if(!username)throw recoveryUsernameError('RECOVERY_USERNAME_INVALID','أدخل اسم مستخدم صالحًا.');
  return username;
}
function sameResetTarget(a,b){return ['shopId','ownerId','requestId','grantId','intentId'].every(k=>a[k]===b[k])}
function advanceCloudRevision(tx,guard,fallback=0){
  const meta=tx.objectStore('meta'),request=meta.get('cloud-backup-revision');
  request.onsuccess=guard(()=>{const previous=request.result?.value??fallback;if(!Number.isSafeInteger(previous)||previous<0)throw new StoreError('تعذّر قراءة إصدار النسخ؛ لم تُسجّل العملية');meta.put({id:'cloud-backup-revision',value:Math.max(previous,fallback)+1})});
}
function incompleteShop(){return new StoreError('سجل المحل مفقود أو غير مكتمل مع وجود بيانات محلية. لا تُنشئ محلاً جديدًا؛ استخدم مدخل دعم استرجاع البيانات.')}
function revisionConflict(){return new StoreError('تغيّرت البيانات من نافذة أخرى. أعد تحميل الموقع قبل متابعة التسجيل أو الاستعادة.')}
function loginChanged(){return new StoreError('تغيّرت بيانات الدخول. سجّل الدخول مجددًا بكلمة المرور الحالية.')}
function assertShop(row){if(!row||row.id!=='shop'||!row.state||typeof row.state!=='object'||Array.isArray(row.state)||!Number.isSafeInteger(row.revision)||row.revision<0)throw incompleteShop()}
function sameStoredRecord(left,right){
  if(Object.is(left,right))return true;
  if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
  const keys=Object.keys(left).sort(),other=Object.keys(right).sort();
  return keys.length===other.length&&keys.every((key,index)=>key===other[index]&&sameStoredRecord(left[key],right[key]));
}
function validateUsers(users){
  if(!Array.isArray(users)||users.length>100000)throw new StoreError('حسابات المستخدمين غير صالحة في النسخة');
  const validId=id=>typeof id==='string'&&id.trim().length>0||Number.isSafeInteger(id)&&id>0;
  for(const u of users)if(!u||!validId(u.id)||typeof u.username!=='string'||!u.username.trim()||!['owner','manager','accountant','sales','custom'].includes(u.role)||!/^([a-f0-9]{64})$/.test(u.password?.hash||'')||!/^([a-f0-9]{32})$/.test(u.password?.salt||''))throw new StoreError('حساب مستخدم غير صالح في النسخة');
  for(const u of users)if(u.capabilities&&(!Array.isArray(u.capabilities)||u.capabilities.some(c=>!CAPABILITIES.includes(c))))throw new StoreError('صلاحيات مستخدم غير صالحة');
  if(new Set(users.map(u=>u.username)).size!==users.length||new Set(users.map(u=>u.id)).size!==users.length)throw new StoreError('حسابات مكررة في النسخة');
  if(!users.some(u=>u.role==='owner'&&u.active!==false))throw new StoreError('النسخة تحتاج حساب مالك فعال');
}
function validateWorkflowDraftEpochs(state){
  if(state.workflowDraftEpochs===undefined)return;
  const epochs=state.workflowDraftEpochs,invalid=()=>{throw new StoreError('بيانات حفظ المسودة غير صالحة')};
  if(!epochs||typeof epochs!=='object'||Array.isArray(epochs)||Object.keys(epochs).length>100000)invalid();
  for(const [user,kinds]of Object.entries(epochs)){
    if(!user||!kinds||typeof kinds!=='object'||Array.isArray(kinds))invalid();
    for(const [kind,epoch]of Object.entries(kinds))if(!['transfer','adjustment','expense'].includes(kind)||!Number.isSafeInteger(epoch)||epoch<0)invalid();
  }
}
export function validateState(s){if(s?.featureSchema>=4&&!Array.isArray(s.counters))throw new StoreError('بيانات المحل الجديدة غير مكتملة: counters');if(s?.featureSchema>=3)for(const key of ['employees','payrollFinancialMovements','expenseCategories','auditEvents'])if(!Array.isArray(s[key]))throw new StoreError('بيانات المحل الجديدة غير مكتملة: '+key);if(!s||typeof s!=='object'||!s.opening)throw new StoreError('بنية البيانات غير صالحة');for(const k of ['products','parties','accounts','records','warehouses'])if(!Array.isArray(s[k])||s[k].length>100000)throw new StoreError('بيانات '+k+' غير صالحة');for(const k of ['products','parties','accounts','records']){const ids=s[k].map(x=>x.id);if(ids.some(id=>!Number.isSafeInteger(id)||id<=0)||new Set(ids).size!==ids.length)throw new StoreError('معرّفات مكررة أو غير صالحة في '+k)}if(!s.warehouses.length||new Set(s.warehouses).size!==s.warehouses.length||s.warehouses.some(x=>typeof x!=='string'||!x.trim()))throw new StoreError('أسماء المخازن غير صالحة');const finite=(n)=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=1e14;for(const p of s.products){if(!p.name?.trim()||![p.price,p.cost,p.wholesale??p.price].every(n=>finite(n)&&n>=0)||!p.stocks||Object.values(p.stocks).some(n=>!finite(n)||n<0)||Object.keys(p.stocks).some(w=>!s.warehouses.includes(w)))throw new StoreError('بيانات المنتج غير صالحة')}for(const a of s.accounts)if(!a.name?.trim()||!finite(a.balance))throw new StoreError('رصيد حساب غير صالح');for(const p of s.parties)if(!p.name?.trim()||!['customer','supplier','trader'].includes(p.type)||!finite(p.balance))throw new StoreError('حساب طرف غير صالح');const traderPhones=new Set();for(const p of s.parties.filter(p=>p.type==='trader')){if(typeof p.phone!=='string'||p.archived!==undefined&&typeof p.archived!=='boolean'||p.phone&&traderPhones.has(p.phone))throw new StoreError('بيانات التاجر غير صالحة');if(p.phone)traderPhones.add(p.phone)}const kinds=['sale','purchase','expense','receive','pay','deposit','withdraw','transfer','stocktransfer','adjustment','offset','settlement','party-opening','employee-opening','employee-accrual','employee-payment','employee-closure','return'];for(const r of s.records){if(r.v7Payments!=null){
 const parts=r.v7Payments;
 if(!Array.isArray(parts)||!['sale','purchase'].includes(r.kind)||parts.some(p=>!finite(p.amount)||p.amount<=0||!s.accounts.some(a=>a.id===p.account))||
 new Set(parts.map(p=>p.account)).size!==parts.length||(parts[0]?.account??null)!==r.account||!finite(r.paid)||!finite(r.due)||
 Math.abs(parts.reduce((n,p)=>n+p.amount,0)-r.paid)>0.000001||Math.abs(r.total-r.paid-r.due)>0.000001||
 (r.due>0&&!s.parties.some(p=>p.id===r.party&&(p.type==='trader'||p.type===(r.kind==='sale'?'customer':'supplier')))))throw new StoreError('توزيع الدفع غير صحيح')
}if(!kinds.includes(r.kind)||!finite(r.total)||r.total<0||!Array.isArray(r.lines)||!/^\d{4}-\d{2}-\d{2}$/.test(r.date||''))throw new StoreError('مستند غير صالح');if(!finite(r.paid??0)||!finite(r.due??0)||(r.paid??0)<0||(r.due??0)<0||r.to&&!s.accounts.some(a=>a.id===r.to)||r.otherParty&&!s.parties.some(p=>p.id===r.otherParty)||[r.warehouse,r.from,r.toWarehouse].filter(Boolean).some(w=>!s.warehouses.includes(w)))throw new StoreError('مبالغ أو مراجع المستند غير صالحة');if(r.party&&!s.parties.some(p=>p.id===r.party)||r.account&&!s.accounts.some(a=>a.id===r.account))throw new StoreError('المستند يشير إلى حساب غير موجود');for(const l of r.lines)if(!s.products.some(p=>p.id===l.product)||!finite(l.qty)||!finite(l.price)||l.qty<0||r.kind==='adjustment'&&!finite(l.delta))throw new StoreError('بند فاتورة غير صالح')}for(const r of s.records)if(r.kind==='settlement')validateHistoricalSettlement(s,r,finite);validateWorkflowDraftEpochs(s);validateFeatureState(s);return true}
export async function passwordDigest(password,salt){const saltBytes=salt?Uint8Array.from(salt.match(/.{2}/g),x=>parseInt(x,16)):crypto.getRandomValues(new Uint8Array(16));const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:saltBytes,iterations:210000},key,256);const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');return {algorithm:'PBKDF2-SHA256',iterations:210000,salt:hex(saltBytes),hash:hex(bits)}}
export async function verifyPassword(password,stored){if(!stored?.salt||!stored?.hash)return false;const got=await passwordDigest(password,stored.salt);let diff=got.hash.length^stored.hash.length;for(let i=0;i<got.hash.length;i++)diff|=got.hash.charCodeAt(i)^stored.hash.charCodeAt(i);return diff===0}
