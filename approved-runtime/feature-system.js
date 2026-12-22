import {validAccountingDay} from './operation-dates.js';

const reviewSize=10;
const datedKinds=new Set(['sale','purchase','expense','pay','receive','payment','party-cash','party-opening','deposit','withdraw','account-transfer','account-adjustment','transfer','stocktransfer','adjustment','employee-payment']);
const safeId=value=>typeof value==='string'&&value.length>0&&value.length<=150;
const owner=actor=>actor?.role==='owner'&&actor.id!=null;
const reviewError=()=>Error('هذه المراجعة متاحة لصاحب المحل فقط');
const scope=(state,actor)=>{
 if(!owner(actor)||!safeId(state?.originId))throw reviewError();
 return 'owner-date-reviews:'+JSON.stringify([state.originId,String(actor.id)]);
};

// Only an explicit staff date exception needs attention. Overnight rollover
// is normal and already appears in the accounting journal; never acknowledge it
// or rewrite audit events just because its accounting day differs from the clock.
export function ownerDateAlerts(state,actor,reviewed=[]){
 if(!owner(actor))throw reviewError();
 const known=new Set(Array.isArray(reviewed)?reviewed:[]),seen=new Set(),alerts=[];
 for(const event of state.auditEvents||[]){
  const kind=typeof event?.action==='string'?event.action.split('.'):[];
  if(kind.length!==2||!datedKinds.has(kind[0])||!['post','update'].includes(kind[1])||
   event.status!=='committed'||event.actor?.principalType!=='user'||event.actor.id==null||String(event.actor.id)===String(actor.id)||
   !safeId(event.id)||known.has(event.id)||seen.has(event.id)||!validAccountingDay(event.businessDate)||!Number.isFinite(Date.parse(event.createdAt)))continue;
  const editing=kind[1]==='update';
  if(editing?(!validAccountingDay(event.previousBusinessDate)||event.previousBusinessDate===event.businessDate):event.manualDate!==true)continue;
  seen.add(event.id);
  alerts.push({id:event.id,actor:String(event.actor.name??event.actor.id),kind:kind[0],number:String(event.number??event.entityId??'—'),
   before:editing?event.previousBusinessDate:null,after:event.businessDate,recordedAt:event.createdAt,
   originalRecordedAt:editing&&Number.isFinite(Date.parse(event.recordedAt))?event.recordedAt:null});
 }
 alerts.sort((a,b)=>Date.parse(b.recordedAt)-Date.parse(a.recordedAt)||a.id.localeCompare(b.id));
 return {total:alerts.length,rows:alerts.slice(0,reviewSize)};
}

// Reviews live in IndexedDB metadata, scoped to this installation and owner;
// the accounting record, balances, backup payload and audit journal are unchanged.
export async function confirmOwnerDateAlerts(database,state,actor,ids){
 const id=scope(state,actor);
 if(!Array.isArray(ids)||ids.length<1||ids.length>reviewSize||ids.some(value=>!safeId(value)))throw Error('طلب مراجعة غير صالح');
 return database.run('meta','readwrite',(tx,finish,abort,guard)=>{
  const store=tx.objectStore('meta'),req=store.get(id);
  req.onsuccess=guard(()=>{
   const prior=Array.isArray(req.result?.reviewed)?req.result.reviewed:[];
   const pending=new Set(ownerDateAlerts(state,actor,prior).rows.map(row=>row.id));
   // A repeated confirmation from another tab is harmless. A forged or stale
   // selection cannot mark unrelated events or a different owner's review.
   if(ids.some(value=>!pending.has(value)&&!prior.includes(value)))return abort(Error('تغيرت قائمة المراجعة، افتحها من جديد'));
   const reviewed=[...new Set([...prior,...ids])];
   store.put({id,reviewed});finish(reviewed);
  });
 });
}

export function installSystemFeatures(api){
 let exitAfterSave=false;
 const tr=(ar,fr)=>api.language()==='fr'?fr:ar;
 const alertTitle=()=>tr('مراجعة تغييرات التواريخ','Vérification des dates modifiées');
 let reviewKey=null,readReviews=null,shownIds=[],shownKey=null;
 function activeKey(){try{return scope(S,api.actor)}catch{return null}}
 function fetchReviews(key){
  return api.database.get('meta',key).then(row=>{
   const list=Array.isArray(row?.reviewed)?row.reviewed.filter(safeId):[];
   if(activeKey()===key){reviewKey=key;readReviews=list;}
   return list;
  });
 }
 function alertMenu(always=false){
  const key=activeKey();if(!key){reviewKey=null;readReviews=null;shownIds=[];return ''}
  if(reviewKey!==key){reviewKey=key;readReviews=null;fetchReviews(key).then(()=>{if(activeKey()===key)api.render()}).catch(()=>{});}
  const n=readReviews===null?null:ownerDateAlerts(S,api.actor,readReviews).total;
  if(!always&&!n)return '';
  return listMenu([[alertTitle(),n===null?tr('فتح سجل المراجعة','Ouvrir la vérification'):n?tr('بانتظار المراجعة: ','À vérifier : ')+n:tr('لا توجد تغييرات غير مراجعة','Aucune modification à vérifier'),'calendar','site:feature:date-alert-open']]);
 }
 const originalHome=home;home=function(){return alertMenu()+originalHome()};
 const originalMore=more;more=function(){return alertMenu(true)+originalMore()};
 const previousSettings=settings;settings=function(){return previousSettings()+section('حماية البيانات')+listMenu([['تذكير بحفظ ملف قبل الخروج',S.exitBackupReminder===false?'موقوف':'فعال','shield','site:feature:backup-reminder']])};
 globalThis.karnaBeforeExit=()=>{if(!api.actor||S.exitBackupReminder===false)return false;const last=(S.auditEvents||[]).filter(e=>!['site:backup','site:feature:exit-backup'].includes(e.action)).at(-1)?.at;if(!last||S.lastBackupAt&&last<=S.lastBackupAt)return false;act('site:feature:exit-reminder');return true};
 return {
  handles:command=>['backup-reminder','exit-reminder','exit-backup','exit-now','date-alert-open','date-alert-confirm'].includes(command),
  permission(command){return command==='backup-reminder'||command==='exit-backup'?'settings.backup.manage':null},
  sheet(){
   if(modal==='feature-date-alerts'){
    if(!activeKey()||readReviews===null)return null;
    const {total,rows}=ownerDateAlerts(S,api.actor,readReviews);shownIds=rows.map(row=>row.id);shownKey=activeKey();
    const dateTime=value=>api.esc(new Date(value).toLocaleString(api.language()==='fr'?'fr-FR':'ar-MR'));
    const cards=rows.map(row=>`<div class="panel"><div class="row"><div class="copy"><strong>${api.esc(row.actor)} · ${api.esc(row.number)}</strong><small>${tr('وقت التسجيل أو التعديل','Enregistrement ou modification')}: ${dateTime(row.recordedAt)}</small>${row.originalRecordedAt?`<small>${tr('وقت التسجيل الأصلي','Enregistrement initial')}: ${dateTime(row.originalRecordedAt)}</small>`:''}${row.before?`<small>${tr('التاريخ السابق','Date précédente')}: <b dir="ltr">${api.esc(row.before)}</b></small>`:''}<small>${tr('تاريخ الحركة','Date de l’opération')}: <b dir="ltr">${api.esc(row.after)}</b></small></div></div></div>`).join('');
    return api.modalMarkup(alertTitle(),total?`<p class="notice">${tr('بانتظار المراجعة: ','À vérifier : ')}${total}</p>${cards}<p class="notice">${tr('تأكيد المراجعة لا يغيّر أي حركة أو تاريخ.','La confirmation ne modifie aucune opération ni date.')}</p>`:`<p class="notice">${tr('لا توجد تغييرات غير مراجعة','Aucune modification à vérifier')}</p>`,total?'site:feature:date-alert-confirm':'',tr('تمت مراجعة هذه الحركات','Confirmer la vérification'),'feature-sheet');
   }
   if(modal!=='feature-exit-reminder')return null;return api.modalMarkup('قبل إغلاق المحل',`<p class="notice">لديك تغييرات بعد آخر ملف احتياطي حفظته خارج التطبيق. هذا التذكير مستقل عن النسخ على السيرفر.</p><div class="feature-action-pair">${api.can('settings.backup.manage')?'<button class="feature-button" data-action="site:feature:exit-backup">حفظ ملف والخروج</button>':''}<button class="feature-button" data-action="close">متابعة العمل</button></div><button class="feature-button" data-action="site:feature:exit-now">خروج دون حفظ ملف الآن</button>`,'','حفظ','feature-sheet')},
  async action(command){
   if(command==='date-alert-open'){const key=scope(S,api.actor);await fetchReviews(key);if(activeKey()!==key)throw reviewError();modal='feature-date-alerts';return render()}
   if(command==='date-alert-confirm'){const key=scope(S,api.actor);if(modal!=='feature-date-alerts'||shownKey!==key||!shownIds.length)throw Error('افتح قائمة المراجعة أولًا');const next=await confirmOwnerDateAlerts(api.database,S,api.actor,shownIds);if(activeKey()!==key)throw reviewError();readReviews=next;return render()}
   if(command==='backup-reminder'){S.exitBackupReminder=S.exitBackupReminder===false;return render()}if(command==='exit-reminder'){modal='feature-exit-reminder';return render()}if(command==='exit-now'){modal=null;window.NativeHost?.closeApp();return render()}if(command==='exit-backup'){await api.siteAction('site:backup');S.lastBackupAt=new Date().toISOString();exitAfterSave=true;}},
  afterSave(){if(exitAfterSave){exitAfterSave=false;window.NativeHost?.closeApp()}}
 };
}
