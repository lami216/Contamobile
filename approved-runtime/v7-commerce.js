// Classic runtime companion for the shared, touch-first seller UI.
globalThis.v7Commerce=(()=>{
 const t=(ar,fr)=>document.documentElement.lang==='fr'?fr:ar;
 const amt=n=>Number(Number(n).toFixed(6));
 const isPack=n=>Number.isSafeInteger(n)&&n>=2&&n<=1000000;
 const input=(name,value='')=>productValue(name,value);
 function priceModes(){
  if(saleType!=='sale')return '';
  return `<div class="v7-price-modes"><button type="button" aria-pressed="${posMode!=='wholesale'}" data-action="pos:mode:retail">${t('بيع الفرد','Détail')}</button><button type="button" aria-pressed="${posMode==='wholesale'}" data-action="pos:mode:wholesale">${t('بيع الجملة','Gros')}</button></div>`;
 }
 function productFields(p){
  const size=Number(p?.packSize);
  return `<div class="pair">${field(t('أفراد في الكرتون','Unités par carton'),input('packSize',size||''))}${field(t('سعر بيع الجملة','Prix de gros'),input('wholesale',p?.wholesale??''))}</div>
   <div class="pair">${field(t('بيع الفرد','Vente / unité'),input('price',p?.price??''))}${field(t('شراء الفرد','Achat / unité'),input('cost',p?.cost??''))}</div>
   <div data-v7-box class="pair" ${isPack(size)?'':'hidden'}>${field(t('بيع الكرتون','Vente / carton'),input('boxPrice',size?amt(p.price*size):''))}${field(t('شراء الكرتون','Achat / carton'),input('boxCost',size?amt(p.cost*size):''))}</div>`;
 }
 function productInput(form,f){
  const el=form.elements,size=Number(el.packSize.value),active=isPack(size);
  for(const node of form.querySelectorAll('[data-v7-box]'))node.hidden=!active;
  for(const [piece,box]of [['price','boxPrice'],['cost','boxCost']]){
   if(!active)continue;
   if(f.name===box)el[piece].value=f.value===''?'':String(+f.value/size);
   if(f.name===piece||f.name==='packSize')el[box].value=el[piece].value===''?'':String(amt(+el[piece].value*size));
  }
  if(el.qty){
   if(!active)el.openBoxes.value='0';
   const warn=active&&+el.qty.value>=size;
   form.querySelector('.v7-warning').hidden=!warn;
  }
 }
 function productValues(f,edit){
  const size=+(f.packSize||0),cartons=edit?0:+(f.openBoxes||0),pieces=edit?0:+f.qty;
  if(f.packSize&&!isPack(size)||!Number.isSafeInteger(cartons)||cartons<0||cartons&&!size||!Number.isSafeInteger(pieces)||pieces<0)throw Error(t('راجع عدد الأفراد والكراتين','Vérifiez les quantités'));
  if(f.wholesale&&(!Number.isFinite(+f.wholesale)||+f.wholesale<0))throw Error(t('سعر الجملة غير صالح','Prix de gros incorrect'));
  return {qty:pieces+cartons*size,fields:{packSize:size||0,wholesale:f.wholesale?+f.wholesale:+f.price}};
 }
 function opening(){
  return `<div data-v7-box hidden>${field(t('كراتين كاملة','Cartons entiers'),input('openBoxes','0'))}</div><p class="v7-warning" hidden>${t('احسب الأفراد وحدهم والكراتين وحدها. لا تضف محتوى الكراتين مرتين.','Comptez séparément les unités en vrac et les cartons entiers.')}</p>`;
 }
 const factor=(line,p)=>line.packSnapshot?.size??p.packSize;
 const part=(q,n)=>Math.floor(q/n);
 function caption(line,p){
  const n=factor(line,p);
  if(!isPack(n))return '';
  const boxes=part(line.qty,n),loose=amt(line.qty-boxes*n);
  return [boxes?boxes+' '+t('كرتون','carton(s)'):'',loose?loose+' '+t('فرد','unité(s)'):''].filter(Boolean).join(' + ');
 }
 function editor(line,p){
  const size=factor(line,p);
  if(!isPack(size))return null;
  const boxes=part(line.qty,size),loose=amt(line.qty-boxes*size);
  const byBox=line.packSnapshot?.byBox===true;
  const rate=Number(line.packSnapshot?.rate??posUnitPrice(p));
  return `<section class="v7-line" data-size="${size}" data-rate="${rate}">
   <small>${size} ${t('فرد في الكرتون','unités par carton')}</small>
   <div class="pair">${field(t('كراتين','Cartons'),input('v7boxes',boxes))}${field(t('أفراد','Unités'),input('v7loose',loose))}</div>
   <div class="pair">${field(t('السعر','Prix'),input('v7rate',byBox?amt(line.price*size):line.price))}
    ${field(t('أساس السعر','Prix par'),`<select name="v7basis"><option value="single">${t('فرد','Unité')}</option><option value="carton" ${byBox?'selected':''}>${t('كرتون','Carton')}</option></select>`)}</div>
   <output class="v7-sum" aria-live="polite">${caption(line,p)} · ${money(globalThis.karnaBusiness.lineTotal(line),'xs')}</output>
   <input type="hidden" name="quantity" value="${line.qty}"><input type="hidden" name="price" value="${line.price}">
  </section>`;
 }
 function lineInput(form,target){
  const block=form.querySelector('.v7-line'),size=+block.dataset.size,reference=+block.dataset.rate,e=form.elements;
  const q=Number(e.v7boxes.value)*size+Number(e.v7loose.value),value=Number(e.v7rate.value);
  // Infer price basis only. A price never changes the physical count.
  if(target===e.v7rate&&reference>0&&!e.v7basis.dataset.chosen)e.v7basis.value=Math.abs(value-reference*size)<Math.abs(value-reference)?'carton':'single';
  if(target===e.v7basis)e.v7basis.dataset.chosen='true';
  const unit=e.v7basis.value==='carton'?value/size:value;
  e.quantity.value=q;e.price.value=unit;
  block.querySelector('output').textContent=Number.isFinite(q*unit)?caption({qty:q},{packSize:size})+' · '+amt(q*unit)+' MRU':'';
 }
 function lineValues(line,p,f){
  if(!('v7basis' in f))return null;
  const size=factor(line,p);
  if(!isPack(size)||![+f.v7boxes,+f.v7loose].every(x=>Number.isSafeInteger(x)&&x>=0)||!Number.isSafeInteger(+f.quantity)||+f.quantity!==+f.v7boxes*size+(+f.v7loose)||+f.quantity<=0)throw Error(t('راجع الكميات','Vérifiez les quantités'));
  const rate=line.packSnapshot?.rate??posUnitPrice(p);
  return {qty:+f.quantity,price:+f.price,lineTotal:amt(+f.quantity*(+f.price)),lineTotalMode:'exact',packSnapshot:{size,rate,byBox:f.v7basis==='carton',...(S.canonicalCloud?{boxes:+f.v7boxes,loose:+f.v7loose}: {})}};
 }
 let draft=null;
 const choices=()=>S.accounts.filter(a=>historicalEntityAvailable(a,'account')).map(a=>({id:String(a.id),name:a.name})).concat({id:'debt',name:t('دين','Crédit')});
 const rows=()=>draft||[{id:settlement==='note'?'debt':String(paymentAccount||''),amount:null}];
 function calculate(total,list,valid){
  const seen=new Set(),payments=[];let left=amt(total),due=0;
  for(const row of list){
   const amount=row.amount===null?left:+row.amount;
   if(seen.has(row.id)||!valid.includes(row.id)||!Number.isFinite(amount)||amount<=0||amt(amount)>left||amt(amount)!==amount)throw Error(t('راجع وسائل الدفع والمبالغ','Vérifiez les paiements'));
   seen.add(row.id);left=amt(left-amount);
   if(row.id==='debt')due=amount;else payments.push({account:+row.id,amount});
  }
  if(left&&due)throw Error(t('أكمل توزيع المبلغ','Répartissez la totalité'));
  due=amt(due+left);
  return {paid:amt(total-due),due,payments};
 }
 function remaining(list,i){return Math.max(0,amt(cartTotal()-list.slice(0,i).reduce((s,r)=>s+Number(r.amount||0),0)))}
 function payment(){
  const methods=choices(),list=rows(),multiple=list.length>1;
  const pick=multiple?t('اختر وسيلة','Sélectionner'):t('وسيلة الدفع','Paiement');
  queueMicrotask(totals);
  const content=list.map((r,i)=>`<div class="v7-row">
   <select aria-label="${pick}" data-v7-method="${i}"><option value="">${pick}</option>${methods.filter(a=>!list.some((b,k)=>b.id===a.id&&k!==i)).map(a=>`<option value="${a.id}" ${a.id===r.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select>
   ${multiple?`<input inputmode="decimal" aria-label="${t('المبلغ','Montant')}" data-v7-amount="${i}" value="${esc(r.amount??remaining(list,i))}"><button type="button" data-v7-delete="${i}" aria-label="${t('حذف','Retirer')}">×</button>`:''}
  </div>`).join('');
  return `<div class="v7-methods">${content}
    ${list.length<methods.length?`<button type="button" data-v7-add>+ ${t('إضافة وسيلة دفع','Ajouter un paiement')}</button>`:''}
    <output aria-live="polite"></output></div>`;
 }
 function totals(){
  const root=document.querySelector('.v7-methods');
  if(!root)return;
  let status='';
  try{const {due}=calculate(cartTotal(),rows(),choices().map(m=>m.id));if(due)status=t('دين يتطلب تحديد الطرف','Crédit · tiers requis')+' '+due+' MRU'}catch{status=t('أكمل توزيع الدفع','Complétez les paiements')}
  root.querySelector('output').textContent=status;
 }
 function start(){
  if(!draft)return;
  const plan=calculate(cartTotal(),rows(),choices().map(m=>m.id));
  if((plan.due||S.saleParty)&&!S.parties.some(p=>p.id===S.saleParty&&(p.type==='trader'||p.type===(saleType==='sale'?'customer':'supplier'))&&historicalEntityAvailable(p,'party')))throw Error(t('اختر العميل أو المورد لتسجيل الدين','Sélectionnez le client ou le fournisseur'));
  settlement=plan.paid?'paid':'note';paymentAccount=plan.payments[0]?.account??null;
  return plan;
 }
 function post(record,plan){
  if(!plan)return;
  record.paid=plan.paid;record.due=plan.due;record.account=plan.payments[0]?.account??null;
  record.v7Payments=plan.payments;record.subtitle=plan.due?t('دين','Crédit'):t('دفع','Paiement');
 }
 function restore(record){
  if(!Array.isArray(record?.v7Payments)&&!(record?.paid>0&&record?.due>0)){draft=null;return}
  const items=record.v7Payments||[{account:record.account,amount:record.paid}];
  draft=items.map(p=>({id:String(p.account),amount:p.amount}));
  if(record.due)draft.push({id:'debt',amount:record.due});
  if(draft.length)draft.at(-1).amount=null;
 }
 function refresh(){
  const list=rows(),first=list.find(r=>r.id&&r.id!=='debt');
  if(first)paymentAccount=+first.id;
  settlement=list.length===1&&list[0].id==='debt'?'note':'paid';
  render();totals();globalThis.karnaSavePosDraft?.();
 }
 document.addEventListener('click',e=>{
  if(modal!=='payment'||!e.target.closest('.v7-methods'))return;
  if(e.target.closest('[data-v7-add]')){
   const list=rows();if(list.length>=choices().length)return;
   if(list.at(-1).amount===null)list.at(-1).amount=String(remaining(list,list.length-1));
   draft=[...list,{id:'',amount:null}];refresh();
  }else if(e.target.closest('[data-v7-delete]')){
   draft.splice(+e.target.closest('[data-v7-delete]').dataset.v7Delete,1);draft.at(-1).amount=null;refresh();
  }
 });
 document.addEventListener('change',e=>{
  const el=e.target;
  if(el.name==='v7basis')lineInput(el.form,el);
  if(!el.hasAttribute('data-v7-method'))return;
  draft=rows();draft[+el.dataset.v7Method].id=el.value;refresh();
 });
 document.addEventListener('input',e=>{
  const el=e.target;
  if(el.form?.elements.packSize)productInput(el.form,el);
  if(el.name?.startsWith('v7'))lineInput(el.form,el);
  if(!el.hasAttribute('data-v7-amount'))return;
  const i=+el.dataset.v7Amount;draft[i].amount=el.value;
  for(let j=i+1;j<draft.length;j++)if(draft[j].amount===null)el.form.querySelector('[data-v7-amount="'+j+'"]').value=remaining(draft,j);
  totals();globalThis.karnaSavePosDraft?.();
 });
 return {productFields,productValues,opening,editor,lineValues,caption,payment,start,post,restore,calculate,refresh,priceModes,
   snapshot:()=>structuredClone(draft),resume:r=>{draft=Array.isArray(r)&&r.length?structuredClone(r):null}};
})();

