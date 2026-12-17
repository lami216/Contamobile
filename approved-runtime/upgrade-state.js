import {normalizeStockSettlementSequences,isStockSettlementDocument,validSettlementSequence,STOCK_SETTLEMENT_COUNTER_ID} from './stock-settlement.js';
import {ensurePayrollState,validatePayrollState} from './payroll-domain.js';
import {ensurePartyOpeningState,validatePartyOpeningState,partyOpeningNetDelta} from './party-opening-domain.js';
import {ensureExpenseCategoryState,validateExpenseCategoryState} from './expense-category-domain.js';
import {invoiceAmountFields,invoiceAmountNumber,sumInvoiceLineTotals} from './invoice-amount.js';
// Additive approved-runtime state, following the desktop settings and sequence contracts.
export const FEATURE_SCHEMA=4;
export const roundMoney=value=>Math.round((Number(value)+Number.EPSILON)*100)/100;
export function currencyCode(state){return /^[A-Z]{3}$/.test(state?.currency?.code||'')?state.currency.code:'MRU'}
export function validateCurrency(value){
 const code=String(value.code||'').trim().toUpperCase(),input=value.availableCodes||[];
 if(!/^[A-Z]{3}$/.test(code)||!Array.isArray(input)||input.length>30)throw Error('رمز العملة يجب أن يتكون من 3 أحرف إنجليزية');
 const availableCodes=[...new Set(['MRU',...input.map(v=>String(v).trim().toUpperCase()),code])];
 if(availableCodes.some(v=>!/^[A-Z]{3}$/.test(v))||availableCodes.length>30)throw Error('قائمة العملات غير صالحة');
 return {code,availableCodes};
}
const sharedCounterIds=['documentSequence:sale','documentSequence:purchase','documentSequence:expense',STOCK_SETTLEMENT_COUNTER_ID];
const validCounter=value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
/** Counter rows are canonical source metadata. Unrelated counters stay opaque. */
export function validateSharedCounters(state){
 if(state.counters!==undefined&&(!Array.isArray(state.counters)||state.counters.length>1000000))throw Error('عدادات المستندات غير صالحة');
 const seen=new Set();for(const row of state.counters||[]){if(!row||!sharedCounterIds.includes(row._id))continue;if(seen.has(row._id)||!validCounter(row.value))throw Error('عدادات المستندات غير صالحة');seen.add(row._id);}
 if(state.sequences!==undefined&&(!state.sequences||typeof state.sequences!=='object'||Array.isArray(state.sequences)))throw Error('عدادات المستندات غير صالحة');
 for(const key of ['sale','purchase','expense','stock-settlement'])if(state.sequences?.[key]!==undefined&&!validCounter(state.sequences[key]))throw Error('عدادات المستندات غير صالحة');
 return true;
}
function retainedSourceCounters(state){
 const sources=[state.desktopOriginal,...(state.desktopImportSources||[]).map(row=>row.backup)],rows=[],byId=new Map();
 for(const source of sources){
  const retained=source?.collections?.counters;if(retained===undefined)continue;
  if(!Array.isArray(retained))throw Error('عدادات النسخة الأصلية غير صالحة');
  const batch=structuredClone(retained);
  for(const row of batch){if(!row||!sharedCounterIds.includes(row._id))continue;const value=row.value;if(value&&typeof value==='object'&&Object.keys(value).length===1){for(const tag of ['$numberInt','$numberLong','$numberDouble','$numberDecimal'])if(Object.hasOwn(value,tag))row.value=Number(value[tag]);}}
  validateSharedCounters({counters:batch});
  for(const row of batch){const id=row?._id??row?.id,old=id==null?null:byId.get(String(id));if(old){if(sharedCounterIds.includes(row._id))old.value=Math.max(old.value,row.value);continue;}rows.push(row);if(id!=null)byId.set(String(id),row);}
 }
 return rows;
}
export function upgradeState(state){
 const before=JSON.stringify(state);
 ensurePayrollState(state);ensurePartyOpeningState(state);ensureExpenseCategoryState(state);
 state.currency=validateCurrency(state.currency||{code:'MRU',availableCodes:['MRU']});state.categories??=[];
 state.warehouseMeta??={};for(const name of state.warehouses)state.warehouseMeta[name]??={archived:false};
 state.salesWarehouse??=state.warehouse;state.sequences??={};if(state.counters===undefined)state.counters=retainedSourceCounters(state);state.brandInfo??={};validateSharedCounters(state);
 for(const a of state.accounts)if(a.active===undefined)a.active=!a.archived;
 for(const kind of ['sale','purchase','expense']){
  const records=state.records.filter(r=>r.kind===kind).slice().sort((a,b)=>a.id-b.id),used=new Set(records.map(r=>r.sequence).filter(Number.isSafeInteger));let next=0;
  for(const r of records){if(!r.sequence){while(used.has(++next)){}r.sequence=next;used.add(next)}r.number??=r.kind.toUpperCase()+'-'+r.id;}
  state.sequences[kind]=Math.max(state.sequences[kind]||0,state.counters.find(row=>row?._id==='documentSequence:'+kind)?.value||0,0,...used);
 }
 normalizeStockSettlementSequences(state,{orderedRecords:state.records.slice().sort((a,b)=>a.id-b.id)});state.originId??=crypto.randomUUID();state.featureSchema=FEATURE_SCHEMA;
 return before!==JSON.stringify(state);
}
export function nextDocumentNumber(state,kind){return Math.max(state.sequences?.[kind]||0,0,...state.records.filter(r=>r.kind===kind).map(r=>Number(r.sequence)||0))+1}
export function validateFeatureState(state){
 validatePayrollState(state);validatePartyOpeningState(state);validateExpenseCategoryState(state);validateSharedCounters(state);
 if(state.featureSchema>=4){
  if(!Array.isArray(state.counters))throw Error('بيانات عدادات المستندات غير مكتملة');
  const used=new Set();let maximum=0;for(const row of state.records.filter(isStockSettlementDocument)){if(!validSettlementSequence(row.settlementSequence)||used.has(row.settlementSequence))throw Error('ترقيم تسويات المخزون غير صالح');used.add(row.settlementSequence);maximum=Math.max(maximum,row.settlementSequence);}
  const counter=state.counters.find(row=>row?._id===STOCK_SETTLEMENT_COUNTER_ID),mirror=state.sequences?.['stock-settlement'],hasReservation=used.size||counter||(mirror??0)>0;
  if(hasReservation&&(!counter||mirror===undefined||counter.value!==mirror)||Math.max(counter?.value??0,mirror??0)<maximum)throw Error('عداد تسويات المخزون لا يطابق المستندات');
 }
 for(const r of state.records){
  let hasExact=false;
  for(const line of r.lines||[]){
   if(line.lineTotalMode===undefined)continue;
   if(!['exact','mobile-legacy','desktop-legacy'].includes(line.lineTotalMode)||!['sale','purchase','return'].includes(r.kind)||line.lineTotalMode==='exact'&&!['sale','purchase'].includes(r.kind))throw Error('نمط مجموع سطر الفاتورة غير صالح');
   if(line.lineTotalMode==='exact'){invoiceAmountFields(line,line);hasExact=true;}
  }
  if(hasExact){const values=r.lines.map(line=>invoiceAmountNumber(line.lineTotal));if(values.some(value=>value===null)||sumInvoiceLineTotals(values,true)!==r.total)throw Error('إجمالي الفاتورة لا يطابق مجموع سطورها');}
 }
 if(state.currency)validateCurrency(state.currency);
 if(state.categories){if(!Array.isArray(state.categories)||state.categories.length>10000)throw Error('قائمة الفئات غير صالحة');const ids=new Set(),names=new Set();for(const c of state.categories){const name=String(c.name||'').trim().toLocaleLowerCase();if(!Number.isSafeInteger(c.id)||c.id<=0||!name||ids.has(c.id)||names.has(name))throw Error('فئة مكررة أو غير صالحة');ids.add(c.id);names.add(name)}for(const p of state.products)if(p.categoryId&&!ids.has(p.categoryId))throw Error('فئة المنتج غير موجودة');}
 if(state.salesWarehouse&&!state.warehouses.includes(state.salesWarehouse))throw Error('مخزن البيع غير موجود');
 if(state.warehouseMeta&&state.warehouses.some(w=>!state.warehouseMeta[w]||typeof state.warehouseMeta[w].archived!=='boolean'))throw Error('بيانات المخزن غير صالحة');
 for(const p of state.products)if(p.openingCost!=null&&(!Number.isFinite(p.openingCost)||p.openingCost<0))throw Error('تكلفة رصيد البداية غير صالحة');
 if(state.warehouses.some(w=>['__proto__','constructor','prototype'].includes(w)||w.length>120))throw Error('اسم مخزن غير صالح');
 const finite=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e14;
 if(state.brandInfo){const b=state.brandInfo;if(b.logo&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo)||b.logo.length>700000))throw Error('صورة شعار غير صالحة');if(b.nameFont&&!['tahoma','arial','segoe-ui','times-new-roman'].includes(b.nameFont)||b.nameFontSize!=null&&(!finite(b.nameFontSize)||b.nameFontSize<16||b.nameFontSize>32)||b.nameFontWeight!=null&&![400,600,800].includes(b.nameFontWeight))throw Error('إعدادات خط غير صالحة');}
 for(const a of state.accounts)if(a.openingBalance!=null&&!finite(a.openingBalance))throw Error('رصيد بداية غير صالح');
 for(const r of state.records){for(const l of r.lines||[])if(l.warehouse&&!state.warehouses.includes(l.warehouse))throw Error('المخزن غير موجود');if(r.openingCorrection&&(!state.products.some(p=>p.id===r.openingProduct)||!['openingTotalBefore','openingTotalAfter','openingCostBefore','openingCostAfter'].every(k=>finite(r[k])&&r[k]>=0)))throw Error('تصحيح رصيد البداية غير صالح');}
 if(state.stockEvents){if(!Array.isArray(state.stockEvents)||state.stockEvents.length>1000000)throw Error('سجل المخزون غير صالح');const products=new Set(state.products.map(p=>String(p.id))),warehouses=new Set(state.warehouses);for(const e of state.stockEvents)if(!products.has(e.productId)||!warehouses.has(e.warehouseId)||!finite(e.quantityDelta))throw Error('حركة مخزون غير صالحة');}
 return true;
}
export function setCategory(state,id,name){
 const value=String(name||'').trim();if(!value||value.length>80||state.categories.some(c=>c.id!==id&&c.name.toLocaleLowerCase()===value.toLocaleLowerCase()))throw Error('أدخل اسم فئة فريدًا');
 if(id){const c=state.categories.find(c=>c.id===id);if(!c)throw Error('الفئة غير موجودة');c.name=value;return id;}
 const next=Math.max(0,...state.categories.map(c=>c.id))+1;state.categories.push({id:next,name:value});return next;
}
export function deleteCategory(state,id){state.categories=state.categories.filter(c=>c.id!==id);for(const p of state.products)if(p.categoryId===id)p.categoryId=null;}
export function archiveParty(state,id){const p=state.parties.find(p=>p.id===id);if(!p)throw Error('الحساب غير موجود');if(p.balance!==0)throw Error('لا يمكن أرشفة حساب لديه رصيد قائم');p.archived=true;}
export function archiveWarehouse(state,name){
 if(!state.warehouses.includes(name))throw Error('المخزن غير موجود');
 if(state.salesWarehouse===name)throw Error('عيّن مخزن بيع آخر أولًا');
 if(state.products.some(p=>Object.values({quantity:p.stocks[name]||0}).some(q=>q!==0)))throw Error('المخزن يحتوي على بضاعة');
 // Keep the identity and historical references; every picker excludes archived warehouses.
 state.warehouseMeta[name]={...state.warehouseMeta[name],archived:true};if(state.warehouse===name)state.warehouse=state.salesWarehouse;
}
export function activeWarehouses(state){return state.warehouses.filter(w=>!state.warehouseMeta?.[w]?.archived)}
export function partyNetDelta(record){
 if(record.kind==='settlement')return record.partyBalanceDelta;
 if(record.kind==='return')return (record.returnParentKind==='purchase'?1:-1)*Number(record.due||0);
 if(record.kind==='party-opening')return partyOpeningNetDelta(record);
 if(record.kind==='sale')return Number(record.due)||0;if(record.kind==='purchase')return -(Number(record.due)||0);
 if(record.kind==='receive')return -Number(record.total);if(record.kind==='pay')return Number(record.total);return 0;
}
export function moneyAccountDelta(record,id){
 if(record.v7Payments&&['sale','purchase'].includes(record.kind))return (record.kind==='sale'?1:-1)*(record.v7Payments.find(p=>p.account===id)?.amount||0);
 if(record.kind==='return')return record.account===id?(record.returnParentKind==='purchase'?1:-1)*Number(record.paid||0):0;
 if(record.kind==='party-opening'||record.kind==='settlement'||record.kind==='employee-opening'||record.kind==='employee-accrual'||record.kind==='employee-closure')return 0;
 if(record.kind==='employee-payment')return record.account===id?(record.employeePaymentDirection==='deposit'?1:-1)*record.total:0;
 let value=record.account===id?(['sale','receive','deposit'].includes(record.kind)?Number(record.paid||0):-Number(record.paid||0)):0;
 if(record.kind==='transfer'&&record.to===id)value+=Number(record.total);return value;
}

export function cashAccount(state){return state.accounts.find(a=>a.code==='cash'||a.desktop?.code==='cash')||state.accounts.find(a=>a.id===1&&!a.code&&!a.desktop?.code&&!a.desktopId)||null;}
