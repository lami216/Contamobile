import {accountingDocumentDay,validAccountingDay} from './operation-dates.js';

// Day boundaries move the accounting label only. Keep real clocks for history,
// permissions, token expiry and recovery on both platforms.
export const validDayCutoff=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
export const cutoffFor=state=>validDayCutoff(state?.dayCutoff)?state.dayCutoff:'00:00';
export function beforeCutoff(now,cutoff){
 return validDayCutoff(cutoff)&&now.getHours()*60+now.getMinutes()<Number(cutoff.slice(0,2))*60+Number(cutoff.slice(3));
}
export function shopDayAt(now=new Date(),cutoff='00:00'){
 if(!Number.isFinite(+now))throw Error('وقت تسجيل الحركة غير صالح');
 return new Date(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate()-(beforeCutoff(now,cutoff)?1:0))).toISOString().slice(0,10);
}
const invoice=record=>record?.kind==='sale'||record?.kind==='purchase';
const payments=r=>r?.v7Payments?.map(({account,amount})=>({account,amount}))||
 (r?.account&&r.paid>0?[{account:r.account,amount:r.paid}]:[]);
export function auditDateFields(row,old,createdAt){
 return {kind:row.kind,number:row.number||String(row.id),businessDate:accountingDocumentDay(row),
  previousBusinessDate:old?accountingDocumentDay(old):null,dayCutoff:cutoffFor(row),createdAt,
  recordedAt:row.recordedAt||row.occurredAt||row.createdAt||null,
  lateEntry:!old&&invoice(row)&&row.lateEntry===true,manualDate:row.manualDate===true,
  previousTotal:old?.total??null,total:row.total,previousPayments:payments(old),payments:payments(row)};
}
export function stampDay(row,old,now,cutoff){
 if(old){
  row.manualDate=accountingDocumentDay(row)!==accountingDocumentDay(old);
  return;
 }
 row.dayCutoff=cutoff;
 row.lateEntry=beforeCutoff(now,cutoff);
 row.manualDate=accountingDocumentDay(row)!==shopDayAt(now,cutoff);
}
export function installShopDay(api){
 const tr=(ar,fr)=>api.language()==='fr'?fr:ar;
 const title=()=>tr('وقت انتهاء اليوم','Heure de clôture');
 const restricted=()=>{if(api.actor?.role!=='owner')throw Error(tr('هذا الإعداد متاح للمالك فقط','Ce réglage est réservé au propriétaire'))};
 let review=null;
 const cutoff=()=>cutoffFor(api.getState());
 const today=()=>shopDayAt(new Date(),cutoff());
 globalThis.karnaShopDay=Object.freeze({today});
 return {
  handles:command=>command==='cutoff'||command==='cutoff-save',
  permission:()=> 'settings.branding.manage',
  menu:()=>api.actor?.role==='owner'?[[title(),cutoff(),'calendar','site:feature:cutoff']]:[],
  sheet(){
   if(api.getModal()==='feature-cutoff'){
    restricted();
    const help=tr('الافتراضي منتصف الليل. قبل هذا الوقت تُحسب الحركة ضمن اليوم السابق مع حفظ ساعة تسجيلها. لا تتغير الحركات المحفوظة.','Par défaut, minuit. Avant cette heure, les opérations comptent pour la veille. Les heures et les opérations déjà enregistrées sont conservées.');
    return api.modalMarkup(title(),api.field(title(),'<input name="dayCutoff" type="time" dir="ltr" required step="60" value="'+cutoff()+'" aria-describedby="cutoff-help">')+'<p id="cutoff-help" class="notice">'+help+'</p>','site:feature:cutoff-save',tr('حفظ','Enregistrer'),'feature-sheet');
   }
   if(api.getModal()==='feature-review-day'&&review){
    const message=tr('سيظهر تغيير التاريخ في سجل التعديلات.','Ce changement figurera dans le journal des modifications.');
    return api.modalMarkup(tr('مراجعة تاريخ الفاتورة','Vérifier la date de facture'),
      api.field(review.editing?tr('التاريخ السابق','Date précédente'):tr('يوم العمل','Journée en cours'),'<output dir="ltr">'+api.esc(review.base)+'</output>')+
      api.field(tr('التاريخ المختار','Date choisie'),'<output dir="ltr">'+api.esc(review.day)+'</output>')+
      '<p class="notice">'+message+'</p><button type="button" class="secondary" data-action="pos:checkout">'+tr('مراجعة الفاتورة','Revoir la facture')+'</button>',
      'post-sale',tr('تأكيد التاريخ وحفظ الفاتورة','Confirmer et enregistrer'),'feature-sheet');
   }
  },
  action(command){
   restricted();
   if(command==='cutoff'){api.setModal('feature-cutoff');return api.render()}
   if(api.getModal()!=='feature-cutoff')throw Error(tr('راجع إعداد انتهاء اليوم','Vérifiez la clôture'));
   const next=api.form().dayCutoff;
   if(!validDayCutoff(next))throw Error(tr('حدّد وقتًا صحيحًا','Précisez une heure valide'));
   const state=api.getState();
   if(next!==cutoff()){
    state.auditEvents??=[];
    state.auditEvents.push({id:crypto.randomUUID(),action:'day-cutoff.update',createdAt:new Date().toISOString(),
     status:'committed',previousDayCutoff:cutoff(),dayCutoff:next,actor:{id:api.actor.id,name:api.actor.name,principalType:'owner'}});
    state.dayCutoff=next;
   }
   api.setModal(null);api.render();
  },
  // Keep approvals out of persisted drafts. Recheck the current shop day,
  // editor, original revision and complete totals at the moment of posting.
  review(row,old,day,now){
   if(!invoice(row))return true;
   const current=shopDayAt(now,cutoff());
   const base=old?accountingDocumentDay(old):current;
   if(day!==undefined&&!validAccountingDay(day))throw Error(tr('تاريخ الفاتورة غير صالح','Date de facture incorrecte'));
   const key=JSON.stringify([api.actor?.id,api.getState().originId,row.kind,row.id,old?.revision,base,day,current,cutoff(),row.total,row.due,payments(row),row.party]);
   if(api.getModal()==='feature-review-day'){
    const pending=review;review=null;
    if(pending?.key===key&&performance.now()-pending.issued<120000)return true;
    api.setModal('payment');api.render();
    api.fail(tr('تغيّر اليوم أو انتهت المهلة. راجع التاريخ.','La journée a changé ou le délai a expiré. Vérifiez la date.'));
    return false;
   }
   review=null;
   if(day===undefined||day===base)return true;
   review={day,base,key,issued:performance.now(),editing:!!old};
   api.setModal('feature-review-day');api.render();
   return false;
  }
 };
}
