/** Owner-only backup controls on the existing accounting UI. No server password
 * is stored, and a pending administrator request always requires local review. */
export function createMirrorPanel(api){
 const t=(ar,fr)=>api.language()==='fr'?fr:ar;
 const controller=()=>globalThis.ContaMirrorController;
 const owner=()=>api.actor()?.role==='owner';
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n};
 let overlay=null,body=null,busy=false,observed=null;
 function label(){
  const c=controller();
  if(!c)return t('نسخ السيرفر','Sauvegardes serveur');
  if(c.status?.pending)return t('استرجاع ينتظر التأكيد','Restauration à confirmer');
  if(c.lastError)return t('نسخ السيرفر · بانتظار الاتصال','Sauvegardes serveur · en attente');
  return t('نسخ السيرفر','Sauvegardes serveur');
 }
 function markup(){return owner()&&globalThis.ContaMirror?.backups?'<button type="button" class="primary" data-mirror-panel>'+label()+'</button>':''}
 function text(value){if(body)body.replaceChildren(node('p',value,'notice'))}
 function close(){if(!busy){overlay?.remove();overlay=body=null}}
 function button(name,task,primary=false){
  const b=node('button',name,primary?'recovery-primary':'recovery-secondary');b.type='button';
  b.onclick=async()=>{if(busy||!owner())return;busy=true;b.disabled=true;try{await task()}catch{const message=node('p',t('لم يكتمل الطلب. تحقق من الاتصال أو بيانات الحساب ثم أعد المحاولة. لم تُحذف بياناتك.','Demande non confirmée. Vérifiez la connexion ou le compte puis réessayez. Vos données restent conservées.'),'notice');body?.append(message)}finally{busy=false;b.disabled=false}};return b;
 }
 const time=value=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString(api.language()==='fr'?'fr-FR':'ar-MR'):'—'};
 async function show(){
  const c=controller();if(!c||!owner())return close();
  const s=await c.statusNow();if(!body)return;
  body.replaceChildren();
  body.append(node('p',s.revision>=0?t('آخر نسخة محفوظة برقم مراجعة '+s.revision,'Dernière sauvegarde : révision '+s.revision):t('لم تُرفع أول نسخة كاملة بعد.','La première sauvegarde complète n’a pas encore été envoyée.')));
  if(s.pending){
   const p=s.pending;
   body.append(node('p',t('نسخة مطلوبة للاسترجاع: ','Version à restaurer : ')+time(p.backup?.createdAt),'notice'));
   if(p.status==='requested')body.append(button(t('تأكيد الاسترجاع على هذا الجهاز','Confirmer la restauration sur cet appareil'),async()=>{
    if(api.isBusy())throw Error('Busy');
    if(!confirm(t('ستُحفظ نسخة من بياناتك الحالية قبل إرجاع بيانات المحل إلى التاريخ المحدد. لا يتغير ترخيص الجهاز أو حسابات الدخول. هل أنت متأكد؟','Une copie des données actuelles sera conservée avant la restauration. La licence et les identifiants locaux restent inchangés. Confirmer ?')))return;
    text(t('جارٍ الاسترجاع الآمن. لا تغلق التطبيق.','Restauration en cours. Ne fermez pas l’application.'));
    await c.approve(p);
   },true));
   else body.append(button(t('متابعة الاسترجاع المحفوظ','Reprendre la restauration'),()=>c.run(true),true));
   return;
  }
  body.append(button(t('حفظ نسخة الآن','Sauvegarder maintenant'),async()=>{await c.run(true);await show()},true));
  const password=node('input');password.type='password';password.autocomplete='off';password.placeholder=t('كلمة مرور حساب المحل على السيرفر','Mot de passe du compte serveur');password.setAttribute('aria-label',password.placeholder);
  const list=node('div');body.append(password,button(t('عرض النسخ المحفوظة','Afficher les versions'),async()=>{
   const pass=password.value;password.value='';if(!pass)throw Error('Password required');
   const result=await c.call('list',{password:pass});
   list.replaceChildren();
   const versions=result.versions||result.backups||[];
   if(!versions.length){list.append(node('p',t('لا توجد نسخ محفوظة.','Aucune sauvegarde.')));return}
   for(const version of versions)list.append(button(time(version.createdAt)+' · '+t('مراجعة ','Révision ')+version.revision,async()=>{
    const entered=password.value;password.value='';if(!entered){password.focus();throw Error('Password required')}
    const prepared=await c.call('prepare',{password:entered,backupId:version.id});
    if(!prepared.token)throw Error('Invalid preparation');
    if(!confirm(t('تطلب استرجاع نسخة ','Demander la restauration de la version du ')+time(version.createdAt)+' ?'))return;
    await c.call('confirm',{password:entered,token:prepared.token,confirmation:'RESTORE:'+version.id});await show();
   }));
   list.prepend(node('p',t('لاسترجاع نسخة، أعد إدخال كلمة المرور ثم اخترها.','Pour restaurer, saisissez de nouveau le mot de passe puis sélectionnez la version.')));
  }),list);
 }
 async function open(){
  if(overlay||!owner()||!controller())return;
  overlay=node('div',null,'owner-recovery-overlay');overlay.dir=api.language()==='fr'?'ltr':'rtl';
  overlay.dataset.appearance=document.querySelector('#phone')?.dataset.appearance||'dark';
  const panel=node('section',null,'owner-recovery-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label',label());
  const header=node('header');const closeButton=node('button',t('إغلاق','Fermer'),'recovery-secondary');closeButton.type='button';closeButton.onclick=close;
  header.append(node('h2',label()),closeButton);body=node('div',null,'recovery-body');panel.append(header,body);overlay.append(panel);document.body.append(overlay);closeButton.focus();
  text(t('جارٍ قراءة النسخ…','Lecture des sauvegardes…'));
  try{await show()}catch{text(t('تعذّر الاتصال بالسيرفر. بيانات المحل المحلية محفوظة.','Serveur indisponible. Les données locales sont conservées.'));body.append(button(t('إعادة المحاولة','Réessayer'),show,true))}
 }
 document.addEventListener('click',event=>{if(event.target.closest('[data-mirror-panel]'))open()});
 const refresh=()=>{
  const c=controller();
  if(c!==observed){observed=c;c?.listeners.add(refresh)}
  const existing=document.querySelector('[data-mirror-panel]');if(existing)existing.textContent=label();
  let notice=document.querySelector('#mirror-restore-notice');
  if(!owner()||!c?.status?.pending){notice?.remove();return}
  if(!notice){notice=node('button',label(),'primary');notice.id='mirror-restore-notice';notice.dataset.mirrorPanel='';notice.style.cssText='position:fixed;bottom:80px;left:12px;right:12px;z-index:50;width:auto;max-width:430px;margin:auto';document.body.append(notice)}
  notice.textContent=label();
 };
 setInterval(refresh,1500);
 return {markup,open,refresh};
}
