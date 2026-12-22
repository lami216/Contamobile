import {statementNote,movementStatement,financialStatementSource,financialStatementIndex} from './movement-statement.js';
import {recordNumber,recordReference} from './document-presentation.js';
import {displayStockMovementDocumentNumber} from './stock-settlement.js';
import {currencyCode,partyNetDelta,moneyAccountDelta} from './upgrade-state.js';
import {effectivePartyRecord,partyNetBalance} from './party-metrics.js';
import {translateText} from './i18n.js';
import {saleFacts,profitSummary,reportNetLines} from './commerce-facts.js';
import {stockBalanceAfter,stockNumber} from './accounting-numbers.js';
import {currentProductCosts,inventoryUnitCost,accountingTimestamp} from './cost-provenance.js';
import {payrollFacts,employeeLedger} from './payroll-domain.js';
import {expenseCategoryForRecord,expenseCategoryMatches} from './expense-category-domain.js';
import {partyOpeningNetDelta} from './party-opening-domain.js';
import {accountOpeningType,accountOpeningLabel} from './account-opening.js';

export const reportTitles={overview:'التقرير الشامل',sales:'حركة المبيعات',purchases:'حركة المشتريات','product-sales':'حركة المنتجات',stock:'حركة المخزون',profit:'تحليل الأرباح',debts:'الحسابات والديون','party-ledger':'كشف حسابات الأطراف',financial:'الحركة المالية',expenses:'المصاريف'};
export const onAccountFilter='__on-account';
export const financialReportTypeLabels={
 sale:'فاتورة بيع',purchase:'فاتورة شراء',expense:'فاتورة مصروف',
 'employee-payment':'حركة حساب موظف','party-receipt':'استلام من الطرف','party-payment':'دفع للطرف',
 'transfer-in':'تحويل داخل','transfer-out':'تحويل خارج','manual-deposit':'إيداع','manual-withdrawal':'سحب',
 'opening-balance':'رصيد بداية','opening-balance-correction':'تصحيح رصيد البداية','balance-correction':'تصحيح رصيد سابق'
};
export const financialSourceLabels=Object.freeze({sale:'فاتورة بيع',purchase:'فاتورة شراء',expense:'فاتورة مصروف',customer:'عميل',supplier:'مورد',trader:'تاجر',employee:'عامل','manual-deposit':'إيداع','manual-withdrawal':'سحب',transfer:'تحويل','opening-balance':'رصيد بداية',other:'أخرى'});
const financialSourceByType={'sale':'sale','purchase':'purchase','expense':'expense','employee-payment':'employee','manual-deposit':'manual-deposit','manual-withdrawal':'manual-withdrawal','transfer-in':'transfer','transfer-out':'transfer','opening-balance':'opening-balance','opening-balance-correction':'opening-balance','balance-correction':'opening-balance'};
function sourceGroup(record,source,type,party){
 if(['party-receipt','party-payment'].includes(type)){const role=party?.type??party?.partyType??source.partyType??record.partyType??record.desktop?.partyType;return ['customer','supplier','trader'].includes(role)?role:'other'}
 return financialSourceByType[type]||'other';
}
export const maxReportRangeDays=3660;
const operatingFinancialTypes=new Set(['sale','purchase','expense','employee-payment','party-receipt','party-payment']);
const localFinancialTypes={receive:'party-receipt',pay:'party-payment',deposit:'manual-deposit',withdraw:'manual-withdrawal'};

function financialReportType(record,source,delta){
 const saved=accountOpeningType(record)||(source!==record?source.type:null);
 const type=String(saved||(record.kind==='transfer'?(delta>0?'transfer-in':'transfer-out'):localFinancialTypes[record.kind]||record.kind));
 if(type.startsWith('sale:'))return 'sale';
 if(type.startsWith('purchase:'))return 'purchase';
 return type;
}

export const visibleReportMetrics=data=>data.metrics.filter(metric=>!metric.auditOnly);

const n=v=>Number(v)||0,sum=(rows,get)=>rows.reduce((total,row)=>total+n(get(row)),0);
const columns=(...items)=>items.map(([key,label,format='text'])=>({key,label,format}));
const matches=(text,search)=>{const normalize=v=>String(v||'').normalize('NFKD').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').toLocaleLowerCase();return normalize(search).split(/\s+/).filter(Boolean).every(word=>normalize(text).includes(word))};
const unknownWarning='التكلفة التاريخية غير مكتملة؛ لا يمكن تأكيد التكلفة والربح حتى مراجعة مصادرها.';
const finiteDate=date=>{try{return /^\d{4}-\d{2}-\d{2}$/.test(date||'')&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date}catch{return false}};
const idEqual=(a,b)=>String(a)===String(b);
function groupSoldProducts(facts){
 const groups=new Map();
 for(const fact of facts){
  const id=String(fact.productId);
  const row=groups.get(id)||{id,product:fact.product,quantity:0,total:0};
  row.quantity+=fact.quantity;
  row.total+=fact.revenue;
  groups.set(id,row);
 }
 return [...groups.values()].sort((a,b)=>a.product.localeCompare(b.product,undefined,{numeric:true,sensitivity:'base'}));
}
export function normalizeReportFilters(state,filters={}){
 const f={type:'overview',allTime:true,from:'',to:'',partyId:'',partyType:'',productId:'',categoryId:'',accountId:'',warehouse:'',direction:'',debtSide:'',movementType:'',groupBy:'invoice',search:'',expenseCategoryId:'',expenseCategoryKind:'',...filters};
 if(!reportTitles[f.type])throw Error('نوع التقرير غير صالح');
 if(!f.allTime&&(!finiteDate(f.from)||!finiteDate(f.to)||f.from>f.to))throw Error('أدخل فترة صحيحة');
 if(!f.allTime&&(Date.parse(f.to+'T00:00:00Z')-Date.parse(f.from+'T00:00:00Z'))/86400000>maxReportRangeDays)throw Error('مدة التقرير لا تتجاوز 3660 يوماً');
 if(f.type==='financial'&&f.movementSources!==undefined){
  if(!Array.isArray(f.movementSources)||f.movementSources.some(source=>!Object.hasOwn(financialSourceLabels,source)))throw Error('مصدر الحركة المالية غير صالح');
  f.movementSources=[...new Set(f.movementSources)];
 }
 const allowedSort={financial:['date','number','account','description','balanceBefore','balanceChange','balanceAfter','party'], 'party-ledger':['date','number','description','change','debit','credit','balance']};
 if(f.sortKey&&allowedSort[f.type]&&!allowedSort[f.type].includes(f.sortKey))throw Error('ترتيب التقرير غير صالح');
 if(f.sortDirection&&!['asc','desc'].includes(f.sortDirection))throw Error('ترتيب التقرير غير صالح');
 const accounts=f.type==='sales'?[...state.accounts,{id:onAccountFilter}]:state.accounts;
 for(const [key,list]of [['partyId',f.partyType==='employee'?state.employees||[]:state.parties],['productId',state.products],['categoryId',state.categories||[]],['accountId',accounts]])if(f[key]&&!list.some(x=>idEqual(x.id,f[key])))throw Error('اختيار التقرير غير موجود');
 if(f.partyType&&!['customer','supplier','trader','employee'].includes(f.partyType))throw Error('نوع الحساب غير صالح');
 if(f.expenseCategoryId&&f.expenseCategoryId!=='__uncategorized'&&!(state.expenseCategories||[]).some(c=>idEqual(c.id,f.expenseCategoryId)))throw Error('فئة المصروف غير موجودة');
 if(f.expenseCategoryKind&&!['recurring','nonrecurring'].includes(f.expenseCategoryKind))throw Error('نوع فئة المصروف غير صالح');
 if(['financial','party-ledger'].includes(f.type)&&['asc','desc'].includes(f.statementOrder)){f.sortKey='description';f.sortDirection=f.statementOrder;}
 if(f.warehouse&&!state.warehouses.includes(f.warehouse))throw Error('المخزن غير موجود');return f;
}
// Keep the recorded clock separate from the selected business date. The
// midnight segment follows the evening of the same business day.
function movementClock(record) {
 const raw=record.recordedAt||accountingTimestamp(record);
 const at=new Date(raw),valid=Number.isFinite(+at);
 const day=finiteDate(record.businessDate)?record.businessDate:record.date;
 const local=valid?new Date(+at-at.getTimezoneOffset()*60000).toISOString().slice(11,23):'';
 const time=record.recordedAt?local:(record.time||local);
 const stamp=time.length===5?time+':00.000':time.length===8?time+'.000':time;
 const cutoff=record.dayCutoff||record.desktop?.dayCutoff;
 const overnight=stamp&&cutoff&&stamp.slice(0,5)<cutoff;
 return {record,date:day,time:stamp.slice(0,5),key:[day,overnight?'1':'0',stamp,raw].join('|')};
}
function ledgerAdd(left,right){
 const value=left+right;
 if(Number.isSafeInteger(left)&&Number.isSafeInteger(right))return value;
 const noise=Math.min(1e-9,Number.EPSILON*Math.max(Math.abs(left),Math.abs(right))*4);
 if(Math.abs(value)<=noise)return 0;
 const rounded=Number(value.toPrecision(15));
 return Math.abs(rounded-value)<=noise?rounded:value;
}
function movementNotes(data,t){
 if(data.type!=='financial')return null;
 const notes=data.rows.filter(row=>statementNote(row));
 return notes.length?[[t('رقم المستند'),t('وسيلة الدفع'),t('ملاحظات الحركة')],...notes.map(row=>[row.number,row.account,statementNote(row)])]:null;
}
export function reportDataset(state,filters={}){
 const f=normalizeReportFilters(state,filters),all=state.records.filter(effectivePartyRecord),inRange=r=>f.allTime||r.date>=f.from&&r.date<=f.to;
 const productsById=new Map(state.products.map(p=>[p.id,p])),partiesById=new Map(state.parties.map(p=>[p.id,p])),accountsById=new Map(state.accounts.map(a=>[a.id,a]));
 const byProduct=line=>(!f.productId||idEqual(line.product,f.productId))&&(!f.categoryId||idEqual(productsById.get(line.product)?.categoryId,f.categoryId));
 const accountMatches=r=>{
  if(!f.accountId)return true;
  if(f.accountId===onAccountFilter)return r.account==null&&(r.desktop?.paymentMethod==='note'||n(r.due)>0&&n(r.paid)===0);
  return r.v7Payments?.some(p=>idEqual(p.account,f.accountId))||idEqual(r.account,f.accountId)||f.type==='financial'&&idEqual(r.to,f.accountId);
 };
 const byContext=r=>accountMatches(r)&&(!f.partyId||idEqual(r.party,f.partyId)||f.partyType==='employee'&&idEqual(r.employeeId,f.partyId))&&(!f.warehouse||[r.warehouse,r.from,r.toWarehouse].includes(f.warehouse));
 const records=all.filter(r=>inRange(r)&&byContext(r)&&(!f.productId&&!f.categoryId||(r.lines||[]).some(byProduct))).sort((a,b)=>accountingTimestamp(a).localeCompare(accountingTimestamp(b))||a.id-b.id);
 const result={type:f.type,title:reportTitles[f.type],filters:f,currency:currencyCode(state),columns:[],rows:[],metrics:[],records:[],opening:null,closing:null,warnings:[]};
 const metric=(key,label,value,format='money',costKnown=true)=>({key,label,value:value===null||!costKnown?null:n(value),format,costKnown});
 const period=f.allTime?{}:{from:f.from,to:f.to},payroll=payrollFacts(state,{...period,...(f.accountId?{accountId:f.accountId}:{})});
 const facts=['overview','sales','profit','product-sales'].includes(f.type)?saleFacts(state,{records,productPredicate:byProduct}):[],factGroups=new Map();for(const row of facts){const list=factGroups.get(row.documentId)||[];list.push(row);factGroups.set(row.documentId,list)}
 const documentsById=new Map(state.records.flatMap(r=>[[String(r.id),r],...(r.desktopId?[[String(r.desktopId),r]]:[])]));
 const parent=r=>r.parentDocumentId?documentsById.get(String(r.parentDocumentId)):null;
 const costIndex=['overview','stock'].includes(f.type)?currentProductCosts(state):new Map();
 const purchaseLike=r=>r.kind==='purchase'||r.kind==='return'&&parent(r)?.kind==='purchase';
 const saleLike=r=>r.kind==='sale'||r.kind==='return'&&!purchaseLike(r);
 const documentBase=r=>({id:r.id,action:'invoice:'+r.id,number:recordNumber(r),documentReference:recordReference(r),date:r.date,party:partiesById.get(r.party)?.name||r.employeeName||r.title||'',kind:r.kind,total:n(r.total),paid:n(r.paid),due:n(r.due),account:r.v7Payments?.map(p=>accountsById.get(p.account)?.name+' '+p.amount).join(' + ')||accountsById.get(r.account)?.name||'—',note:statementNote(r),employeeId:r.employeeId});
 const commerceRow=r=>{
  const row=documentBase(r),selected=reportNetLines(r).filter(byProduct),portion=sum(selected,l=>l.lineTotal),sign=r.kind==='return'?-1:1;
  if(saleLike(r)){const summary=profitSummary(factGroups.get(r.id)||[]);Object.assign(row,{total:summary.revenue,cost:summary.costKnown?summary.cost:null,profit:summary.costKnown?summary.profit:null,costKnown:summary.costKnown,unknownRevenue:summary.unknownRevenue});}
  else Object.assign(row,{total:sign*(f.productId||f.categoryId?portion:n(r.total)),cost:null,profit:null,costKnown:true});
  // A product filter selects net revenue after the invoice discount. It never
  // allocates against the undiscounted raw price or changes saved settlement.
  const ratio=f.productId||f.categoryId?(r.total?Math.abs(row.total)/r.total:0):1;row.paid=sign*n(r.paid)*ratio;row.due=sign*n(r.due)*ratio;return row;
 };
 const ordinaryExpenses=records.filter(r=>r.kind==='expense').filter(r=>expenseCategoryMatches(state,r,f)).map(r=>({...documentBase(r),...expenseCategoryForRecord(state,r),costKnown:true}));
 const wageRows=payroll.entries.filter(entry=>(!f.expenseCategoryId||f.expenseCategoryId==='__uncategorized')&&(!f.expenseCategoryKind||f.expenseCategoryKind==='recurring')&&(!f.partyId||idEqual(entry.employeeId,f.partyId))).map(entry=>({...documentBase(entry.record),date:entry.date,kind:entry.kind,party:entry.employeeName,total:entry.total,paid:entry.total,due:0,expenseCategoryId:'',expenseCategoryName:'',expenseCategoryKind:'recurring',costKnown:true,recognizedWage:true}));
 const expenseRows=[...ordinaryExpenses,...wageRows].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);
 const partyAccounts=state.parties.filter(p=>!p.archived).map(p=>({id:p.id,action:'ledger:'+p.id,name:p.name,party:p.name,type:p.type,partyType:p.type,phone:p.phone||'',receivable:Math.max(0,partyNetBalance(p)),payable:Math.max(0,-partyNetBalance(p))}));
 const employeeAccounts=payroll.employees.map(e=>({...e,party:e.name,type:'employee',action:'site:feature:employees-ledger:'+e.employeeId}));
 const currentAccounts=[...employeeAccounts,...partyAccounts];
 if(['sales','purchases','expenses','overview','profit'].includes(f.type)){
  const sales=records.filter(saleLike).map(commerceRow),purchases=records.filter(purchaseLike).map(commerceRow),summary=profitSummary(facts),expenses=sum(expenseRows,r=>r.total),net=summary.profit-expenses;
  result.records=f.type==='sales'?records.filter(saleLike):f.type==='purchases'?records.filter(purchaseLike):f.type==='expenses'?expenseRows.map(r=>documentsById.get(String(r.id))).filter(Boolean):f.type==='profit'?records.filter(r=>saleLike(r)||r.kind==='expense'):records.filter(r=>saleLike(r)||purchaseLike(r)||r.kind==='expense');
  result.rows=f.type==='sales'?sales:f.type==='purchases'?purchases:f.type==='expenses'?expenseRows:f.type==='profit'?sales:[...sales,...purchases,...expenseRows].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);
  result.costKnown=summary.costKnown;result.unknownRevenue=summary.unknownRevenue;result.payroll=payroll;result.expenseRows=expenseRows;
  result.columns=columns(['number','رقم الفاتورة'],['date','التاريخ'],['party','الطرف / البيان'],['total','الإجمالي','money'],['paid','المدفوع','money'],['due','على الحساب','money']);
  if(f.type==='sales'&&f.groupBy==='product'){
   result.salesByProduct=true;
   result.rows=groupSoldProducts(facts);
   result.columns=columns(['product','المنتج'],['quantity','الكمية المباعة','number'],['total','صافي المبيعات','money']);
   result.metrics=[metric('soldProducts','عدد المنتجات المباعة',result.rows.length,'count'),
    metric('soldQuantity','إجمالي الكمية المباعة',sum(result.rows,r=>r.quantity),'count'),
    metric('netSales','صافي المبيعات',summary.revenue)];
  }
  else if(f.type==='sales')result.metrics=[metric('sales','المبيعات',summary.revenue),metric('count','عدد العمليات',sales.filter(r=>r.kind==='sale').length,'count'),metric('paid','المدفوع عند البيع',sum(sales,r=>r.paid)),metric('due','الآجل عند البيع',sum(sales,r=>r.due)),metric('customerNet','صافي العملاء',sum(state.parties.filter(p=>p.type==='customer'),p=>p.balance))];
  else if(f.type==='purchases')result.metrics=[metric('purchases','المشتريات',sum(purchases,r=>r.total)),metric('count','عدد العمليات',purchases.filter(r=>r.kind==='purchase').length,'count'),metric('paid','المدفوع عند الشراء',sum(purchases,r=>r.paid)),metric('due','الآجل عند الشراء',sum(purchases,r=>r.due))];
  else if(f.type==='expenses'){
   result.columns=columns(['number','رقم الفاتورة'],['date','التاريخ'],['party','الطرف / البيان'],['expenseCategoryName','فئة المصروف'],['expenseCategoryKind','التصنيف'],['total','الإجمالي','money']);
   result.metrics=[metric('expenses','المصاريف',expenses),metric('recurring','متكررة',sum(expenseRows.filter(r=>r.expenseCategoryKind==='recurring'),r=>r.total)),metric('nonrecurring','غير متكررة',sum(expenseRows.filter(r=>r.expenseCategoryKind==='nonrecurring'),r=>r.total)),metric('count','عدد العمليات',expenseRows.length,'count')];
  }else{
   result.columns=columns(['number','رقم الفاتورة'],['date','التاريخ'],['kind','النوع'],['party','الطرف / البيان'],['total','الإجمالي','money'],['cost','تكلفة البيع','money'],['profit','الربح','money']);
   result.metrics=[metric('sales','المبيعات',summary.revenue),metric('cost','تكلفة البيع',summary.cost,'money',summary.costKnown),metric('grossProfit','الربح الإجمالي',summary.profit,'money',summary.costKnown),metric('expenses','المصاريف',expenses),metric('netProfit','صافي الربح',net,'money',summary.costKnown)];
  }
  if(f.type==='overview'){
   const inventory=state.products.reduce((total,p)=>total+sum(state.warehouses,w=>n(p.stocks?.[w]))*inventoryUnitCost({...p,lastPurchaseCost:costIndex.get(p.id)?.cost}),0);
   // Desktop916 charges wages in the period they accrue. A later release of an
   // old employee reserve remains visible in the ledger and adds no profit.
   const ownerAvailable=summary.profit-sum(ordinaryExpenses,r=>r.total)-payroll.workersAccrued;
   const employeeIds=new Set((state.employees||[]).map(employee=>String(employee.id)));
   result.wageAccrualRows=all.filter(r=>r.kind==='employee-accrual'&&employeeIds.has(String(r.employeeId)))
    .map(r=>({...documentBase(r),date:r.businessDate||r.date})).filter(inRange);
   result.metrics=[metric('accounts','الأرصدة',sum(state.accounts.filter(a=>!a.archived),a=>a.balance)),metric('inventory','قيمة المخزون',inventory),metric('receivable','لنا',sum(currentAccounts,p=>p.receivable)),metric('payable','علينا',sum(currentAccounts,p=>p.payable)),metric('sales','المبيعات',summary.revenue),metric('purchases','المشتريات',sum(purchases,r=>r.total)),metric('expenses','المصاريف',expenses),metric('netProfit','صافي الربح',net,'money',summary.costKnown),metric('workersExpense','أجور معترف بها',sum(wageRows,r=>r.total)),metric('workersAccrued','استحقاق الأجور',payroll.workersAccrued),metric('workersReserve','تغير احتياطي الأجور',payroll.workersReserveChange),metric('ownerAvailable','ربح المالك المتاح',ownerAvailable,'money',summary.costKnown)];
   result.currentAccounts=state.accounts.filter(a=>!a.archived).map(a=>({id:a.id,name:a.name,balance:a.balance}));result.currentParties=currentAccounts;result.warehouseValues=state.warehouses.map(w=>({name:w,value:sum(state.products,p=>n(p.stocks?.[w])*inventoryUnitCost({...p,lastPurchaseCost:costIndex.get(p.id)?.cost}))}));
  }
  if(['overview','sales','profit'].includes(f.type)&&!result.salesByProduct&&!summary.costKnown)result.warnings.push(unknownWarning);
 }else if(f.type==='party-ledger'){
  result.columns=columns(['date','التاريخ'],['number','رقم المستند'],['kind','النوع'],['description','البيان'],['change','الحركة','money'],['debit','لنا','money'],['credit','علينا','money'],['balance','الرصيد','money']);
  if(f.partyType==='employee'){
   if(!f.partyId){result.needsParty=true;return result}const ledger=employeeLedger(state,String(f.partyId),period);result.party={id:f.partyId,name:ledger.employee.name,type:'employee'};result.payrollLedgerSummary=ledger.summary;result.opening=ledger.summary.openingBalance;result.closing=ledger.summary.closingBalance;result.rows=[{id:'opening',date:f.allTime?'—':f.from,number:'—',kind:'رصيد البداية',change:0,debit:0,credit:0,balance:result.opening},...ledger.rows.slice().reverse().map(row=>({...row,number:row.documentNumber,kind:row.movementCode,balance:row.runningBalance}))];result.records=ledger.rows.map(row=>state.records.find(r=>r.id===row.id)).filter(Boolean);
  }else{
   const party=state.parties.find(p=>idEqual(p.id,f.partyId));if(!party){result.needsParty=true;return result}result.party=party;
   const history=all.filter(r=>r.party===party.id).sort((a,b)=>accountingTimestamp(a).localeCompare(accountingTimestamp(b))||a.id-b.id),delta=r=>r.kind==='party-opening'?partyOpeningNetDelta(r):partyNetDelta(r);
   let balance=n(state.opening.parties[party.id])*(party.type==='supplier'?-1:1);for(const r of history.filter(r=>!f.allTime&&r.date<f.from))balance+=delta(r);
   result.opening=balance;result.rows.push({id:'opening',date:f.allTime?'—':f.from,number:'—',kind:'رصيد البداية',change:0,debit:0,credit:0,balance});
   for(const r of history.filter(inRange)){const change=delta(r);balance+=change;result.rows.push({...documentBase(r),description:movementStatement(r,String(r.desktop?.title??r.desktop?.partyName??r.title??'')),descriptionCode:r.kind==='receive'?'party-receipt':r.kind==='pay'?'party-payment':'',change,debit:Math.max(0,change),credit:Math.max(0,-change),balance});result.records.push(r)}result.closing=balance;
  }
  result.metrics=[metric('opening','رصيد البداية',result.opening),metric('debit','الحركات لنا',sum(result.rows,r=>r.debit)),metric('credit','الحركات علينا',sum(result.rows,r=>r.credit)),metric('closing','الرصيد النهائي',result.closing)];
  if(f.partyType==='employee')result.metrics.push(metric('workersReserveReleased','احتياطي الأجور المحرر',result.payrollLedgerSummary.workersReserveReleased));
 }else if(f.type==='debts'){
  result.columns=columns(['party','الحساب'],['type','النوع'],['phone','الهاتف'],['receivable','لنا','money'],['payable','علينا','money']);
  result.rows=currentAccounts.filter(p=>(!f.partyId||idEqual(p.id,f.partyId))&&(!f.partyType||p.type===f.partyType)&&matches(p.name+' '+p.phone,f.search)).filter(r=>f.debtSide==='receivable'?r.receivable>0:f.debtSide==='payable'?r.payable>0:f.debtSide==='clear'?r.receivable===0&&r.payable===0:true);
  result.metrics=[metric('receivable','لنا',sum(result.rows,r=>r.receivable)),metric('payable','علينا',sum(result.rows,r=>r.payable)),metric('count','عدد الحسابات',result.rows.length,'count')];
 }else if(f.type==='product-sales'){
  const grouped=new Map();for(const p of state.products.filter(p=>byProduct({product:p.id})))grouped.set(p.id,{id:p.id,action:'product:'+p.id,product:p.name,quantity:0,total:0,cost:0,costKnown:true,unknownRevenue:0,purchases:0,purchasedQuantity:0,currentQuantity:sum(state.warehouses.filter(w=>!state.warehouseMeta?.[w]?.archived),w=>n(p.stocks?.[w]))});
  for(const row of facts){const group=grouped.get(row.productId);if(!group)continue;group.quantity+=row.quantity;group.total+=row.revenue;group.cost+=row.cost;group.costKnown&&=row.costKnown;group.unknownRevenue+=row.unknownRevenue;}
  for(const record of records.filter(purchaseLike))for(const line of reportNetLines(record).filter(byProduct)){const group=grouped.get(line.product);if(!group)continue;const sign=record.kind==='return'?-1:1;group.purchases+=sign*n(line.lineTotal);group.purchasedQuantity+=sign*n(line.qty);}
  result.rows=[...grouped.values()].map(r=>({...r,average:r.quantity?r.total/r.quantity:0,profit:r.costKnown?r.total-r.cost:null,cost:r.costKnown?r.cost:null}));result.records=records.filter(r=>saleLike(r)||purchaseLike(r));
  const known=result.rows.every(r=>r.costKnown);if(!known)result.warnings.push(unknownWarning);
  result.columns=columns(['product','المنتج'],['quantity','الكمية','number'],['currentQuantity','الرصيد الحالي','number'],['average','متوسط السعر','money'],['total','المبيعات','money'],['purchases','المشتريات','money'],['profit','الربح','money']);result.metrics=[metric('quantity','الوحدات المباعة',sum(result.rows,r=>r.quantity),'count'),metric('sales','المبيعات',sum(result.rows,r=>r.total)),metric('purchases','المشتريات',sum(result.rows,r=>r.purchases)),metric('grossProfit','الربح الإجمالي',sum(result.rows,r=>r.profit),'money',known)];
 }else if(f.type==='stock'){
  result.columns=columns(['date','التاريخ'],['product','المنتج'],['warehouse','المخزن'],['kind','النوع'],['number','رقم المستند'],['documentReference','المرجع الأصلي'],['before','قبل','number'],['delta','التغيير','number'],['after','بعد','number']);
  const balances=structuredClone(state.opening.stocks),events=state.stockEvents||[];
  if(events.length){for(const event of events){const record=documentsById.get(String(event.documentId)),product=productsById.get(Number(event.productId)),line={product:product?.id},date=record?.businessDate||event.businessDate||String(event.occurredAt||event.at||record?.date||'').slice(0,10),warehouse=event.warehouseId,delta=stockNumber(event.quantityDelta);if(delta===null)continue;balances[line.product]??={};const before=stockNumber(event.balanceBefore)??n(balances[line.product][warehouse]);const after=stockNumber(event.balanceAfter)??stockBalanceAfter(before,delta);balances[line.product][warehouse]=after;
   if(inRange({date})&&byProduct(line)&&(!f.warehouse||f.warehouse===warehouse)&&(!f.movementType||String(event.type).startsWith(f.movementType)))result.rows.push({id:event.id||result.rows.length,action:record?'invoice:'+record.id:undefined,date,product:product?.name||event.productName||'',warehouse,kind:event.type,number:displayStockMovementDocumentNumber(event,record),documentReference:event.documentNumber||record?.number||'',before,delta,after});}}
  else for(const r of all.slice().sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id))for(const l of r.lines||[]){const p=state.products.find(p=>p.id===l.product);let moves=[];if(['sale','purchase'].includes(r.kind))moves=[[r.warehouse,(r.kind==='sale'?-1:1)*l.qty]];else if(r.kind==='stocktransfer')moves=[[r.from,-l.qty],[r.toWarehouse,l.qty]];else if(r.kind==='adjustment')moves=[[l.warehouse||r.warehouse,l.delta]];
   for(const [warehouse,delta]of moves){balances[l.product]??={};const before=n(balances[l.product][warehouse]);balances[l.product][warehouse]=stockBalanceAfter(before,delta);if(inRange(r)&&byProduct(l)&&(!f.warehouse||f.warehouse===warehouse)&&(!f.movementType||f.movementType===r.kind))result.rows.push({id:r.id+'-'+l.product+'-'+warehouse,action:'invoice:'+r.id,date:r.date,product:p?.name||l.name,warehouse,kind:r.openingStock?'رصيد البداية':r.kind,number:recordNumber(r),documentReference:recordReference(r),before,delta,after:balances[l.product][warehouse]});}}
  const products=state.products.filter(p=>byProduct({product:p.id})),quantity=p=>f.warehouse?n(p.stocks[f.warehouse]):sum(Object.values(p.stocks),q=>q),value=p=>quantity(p)*inventoryUnitCost({...p,lastPurchaseCost:costIndex.get(p.id)?.cost});
  result.metrics=[metric('inventory','قيمة المخزون',sum(products,value)),metric('quantity','الوحدات',sum(products,quantity),'count'),metric('count','عدد المنتجات',products.length,'count'),metric('incoming','الداخل',sum(result.rows,r=>Math.max(0,r.delta)),'count'),metric('outgoing','الخارج',sum(result.rows,r=>Math.max(0,-r.delta)),'count')];result.stockBalances=products.map(p=>({id:p.id,action:'explain:audit:product:'+p.id,product:p.name,quantity:quantity(p),value:value(p)}));
 }else if(f.type==='financial'){
  result.columns=columns(['date','التاريخ'],['account','وسيلة الدفع'],['kind','نوع العملية'],
   ['balanceBefore','الرصيد قبل','money'],['balanceChange','التغيير','money'],['balanceAfter','الرصيد بعد','money'],
   ['party','الطرف'],['number','رقم المستند']);
  const statementIndex=financialStatementIndex(state),balances=new Map();
   const requestedType=localFinancialTypes[f.movementType]||f.movementType,requestedSources=f.movementSources===undefined?null:new Set(f.movementSources);
  const ordered=all.filter(r=>r.reversalOfMovementId==null&&!String(r.type||'').endsWith(':reversal'))
   .map(movementClock).sort((a,b)=>(a.key<b.key?-1:a.key>b.key?1:0)||n(a.record.postingOrder)-n(b.record.postingOrder)||a.record.id-b.record.id);
  // Local opening.accounts is the baseline *before* any separately posted
  // opening entries. Compute every leg before applying any view filters.
  const entries=[];
  for(const {record,date,time} of ordered){
   const accountIds=new Set([...(record.v7Payments||[]).map(p=>p.account),record.account,record.kind==='transfer'?record.to:null]);
   for(const accountId of accountIds){
    const account=accountsById.get(accountId);
    if(!account)continue;
    const delta=moneyAccountDelta(record,account.id);
    if(!delta)continue;
    entries.push({record,date,time,account,delta});
    if(state.opening?.accounts?.[account.id]==null&&Number.isFinite(account.balance)){
     balances.set(account.id,ledgerAdd(balances.get(account.id)??account.balance,-delta));
    }
   }
  }
  for(const {record,date,time,account,delta} of entries){
   const balanceBefore=balances.get(account.id)??n(state.opening?.accounts?.[account.id]??account.openingBalance);
   const balanceAfter=ledgerAdd(balanceBefore,delta);
   balances.set(account.id,balanceAfter);
   if(!inRange({date})||f.accountId&&!idEqual(account.id,f.accountId)||f.direction==='in'&&delta<0||f.direction==='out'&&delta>0)continue;
   const source=financialStatementSource(state,record,account.id,statementIndex);
   const type=financialReportType(record,source,delta);
   if(requestedType&&type!==requestedType&&!(requestedType==='transfer'&&type.startsWith('transfer-')))continue;
    const partyEntity=partiesById.get(record.party);
    const sourceKey=sourceGroup(record,source,type,partyEntity);
    if(requestedSources&&!requestedSources.has(sourceKey))continue;
    const party=type==='expense'?expenseCategoryForRecord(state,record).expenseCategoryName:
     partyEntity?.name||record.employeeName||
     (record.kind==='transfer'?accountsById.get(account.id===record.account?record.to:record.account)?.name:'')||'';
   result.rows.push({
    id:record.id+'-'+account.id,action:'invoice:'+record.id,date,time,number:recordNumber(record),
    documentReference:recordReference(record),account:account.name,kind:accountOpeningType(record)||record.kind,
     movementType:type,movementSource:sourceKey,kindLabel:accountOpeningLabel(record)||financialReportTypeLabels[type],
    operating:operatingFinancialTypes.has(type),note:statementNote(source),description:movementStatement(source),
    incoming:Math.max(delta,0),outgoing:Math.max(-delta,0),balance:balanceAfter,
    balanceBefore,balanceChange:delta,balanceAfter,party
   });
  }
  const operating=result.rows.filter(row=>row.operating);
  const incoming=sum(result.rows,row=>row.incoming),outgoing=sum(result.rows,row=>row.outgoing);
  const businessIncoming=sum(operating,row=>row.incoming),businessOutgoing=sum(operating,row=>row.outgoing);
  // Keep raw totals available for reconciliation while presenting the four
  // summaries shown in Desktop's report footer.
  result.metrics=[
   {...metric('incoming','الداخل',incoming),auditOnly:true},
   {...metric('outgoing','الخارج',outgoing),auditOnly:true},
   {...metric('net','الصافي',incoming-outgoing),auditOnly:true},
   metric('businessIncoming','المقبوضات التشغيلية',businessIncoming),
   metric('businessOutgoing','المدفوعات التشغيلية',businessOutgoing),
   metric('businessNet','صافي التدفق التشغيلي',businessIncoming-businessOutgoing),
   metric('balanceNet','صافي تغير الأرصدة خلال الفترة',incoming-outgoing)
  ];
 }
 if(['financial','party-ledger'].includes(f.type)&&f.sortKey){
  const opening=result.rows.filter(r=>r.id==='opening'),direction=f.sortDirection==='desc'?-1:1,numeric=new Set(['change','debit','credit','balance','balanceBefore','balanceChange','balanceAfter']);
  const sortValue=r=>f.sortKey==='date'?r.date+' '+(r.time||''):r[f.sortKey],compare=(a,b)=>{
   const av=sortValue(a),bv=sortValue(b);if(av==null||av==='')return bv==null||bv===''?0:1;if(bv==null||bv==='')return -1;
   return direction*(numeric.has(f.sortKey)?n(av)-n(bv):String(av).localeCompare(String(bv),undefined,{numeric:true,sensitivity:'base'}));
  };
  result.rows=[...opening,...result.rows.filter(r=>r.id!=='opening').sort(compare)];
 }
 result.warnings=[...new Set(result.warnings)];return result;
}
// Localize only semantic fallback codes. A saved statement remains literal user data.
function outputStatement(row,t){const note=statementNote(row);if(note)return note;const code=row.descriptionCode;
 if(code==='employee-opening')return t('رصيد بداية عامل')+' — '+t(row.credit>0?'مستحق للعامل':'مستحق على العامل');
 if(code==='employee-closure')return t('إقفال حساب عامل محذوف');if(code==='party-receipt')return t('استلام من الطرف');if(code==='party-payment')return t('دفع للطرف');
 return code?.startsWith('employee-')?t(row.description??''):row.description??'';
}
export function reportOutputModel(state,data,{language='ar',labels={}}={}){
 const t=v=>translateText(v,language),display=(value,column,row)=>column.key==='description'?outputStatement(row,t):value===null?t('غير مؤكد'):column.format==='money'?Number(value||0).toLocaleString(language==='fr'?'fr-FR':'en-US',{maximumFractionDigits:2})+' '+data.currency:column.key==='kind'?t(row.kindLabel||labels[value]||value):column.key==='expenseCategoryKind'?t(value==='nonrecurring'?'غير متكررة':'متكررة'):column.key==='type'?t(value==='employee'?'عامل':value==='supplier'?'مورد':value==='trader'?'تاجر':'عميل'):column.key==='date'?t(value)+(data.type==='financial'&&row.time?' '+row.time:''):value;
 const blocks=[{kind:'heading',text:t(data.title)},{kind:'text',text:data.filters.allTime?t('كل الفترة'):t(data.filters.from)+' — '+t(data.filters.to)}];
 if(data.party)blocks.push({kind:'text',text:data.party.name});
 for(const warning of data.warnings||[])blocks.push({kind:'text',text:t(warning)});
 const accountOptions=[...state.accounts,{id:onAccountFilter,name:t('على الحساب')}];
 const selections=[['productId',state.products,'المنتج'],['categoryId',state.categories||[],'الفئة'],['accountId',accountOptions,'وسيلة الدفع'],['expenseCategoryId',state.expenseCategories||[],'فئة المصروف']];for(const [key,list,label]of selections)if(data.filters[key])blocks.push({kind:'text',text:t(label)+': '+list.find(x=>idEqual(x.id,data.filters[key]))?.name});
 if(data.type==='financial'&&data.filters.movementSources!==undefined)blocks.push({kind:'text',text:t('مصادر الحركة المالية')+': '+(data.filters.movementSources.map(source=>t(financialSourceLabels[source])).join('، ')||t('لا مصادر محددة'))});
 if(data.salesByProduct)blocks.push({kind:'text',text:t('حسب المنتج')});
 blocks.push({kind:'table',rows:[[t('البيان'),t('القيمة')],...visibleReportMetrics(data).map(m=>[t(m.label),m.value===null?t('غير مؤكد'):m.format==='money'?Number(m.value).toLocaleString(language==='fr'?'fr-FR':'en-US',{maximumFractionDigits:2})+' '+data.currency:m.value])]});
 blocks.push({kind:'table',rows:[data.columns.map(c=>t(c.label)+(c.format==='money'?' '+data.currency:'')),...data.rows.map(r=>data.columns.map(c=>display(r[c.key],c,r)))]});
 const notes=movementNotes(data,t);if(notes)blocks.push({kind:'table',rows:notes});
 if(data.stockBalances)blocks.push({kind:'subheading',text:t('الرصيد الحالي')},{kind:'table',rows:[[t('المنتج'),t('الكمية'),t('القيمة')+' '+data.currency],...data.stockBalances.map(r=>[r.product,r.quantity,r.value])]});
 if(data.currentAccounts)blocks.push({kind:'subheading',text:t('الأرصدة الحالية')},{kind:'table',rows:[[t('الحساب'),t('الرصيد')+' '+data.currency],...data.currentAccounts.map(a=>[a.name,a.balance])]},{kind:'subheading',text:t('العملاء والموردون')},{kind:'table',rows:[[t('الحساب'),t('لنا')+' '+data.currency,t('علينا')+' '+data.currency],...data.currentParties.map(p=>[p.name,p.receivable,p.payable])]});
 return {language,dir:language==='fr'?'ltr':'rtl',brand:state.branding||'AlKarna',logo:state.brandInfo?.logo||'',branding:state.brandInfo||{},created:new Date().toLocaleDateString(language==='fr'?'fr-MR':'en-GB'),blocks};
}
export function reportWorkbookData(state,data,options={}){
 const language=options.language||'ar',t=v=>translateText(v,language),label=value=>t(options.labels?.[value]||value);
 const sheets=[{name:t('الملخص'),rows:[[t('البيان'),t('القيمة')],[t('المحل'),state.branding],[t('نوع التقرير'),t(data.title)],[t('العملة'),data.currency],[t('الفترة'),data.filters.allTime?t('كل الفترة'):data.filters.from+' — '+data.filters.to],...(data.party?[[t('الحساب'),data.party.name]]:[]),...(data.warnings||[]).map(w=>[t('ملاحظة'),t(w)]),...visibleReportMetrics(data).map(m=>[t(m.label)+(m.format==='money'?' '+data.currency:''),m.value===null?t('غير مؤكد'):m.value])]},
 {name:t('الحركات'),rows:[data.columns.map(c=>t(c.label)+(c.format==='money'?' '+data.currency:'')),...data.rows.map(row=>data.columns.map(c=>c.key==='description'?outputStatement(row,t):c.key==='kind'?row.kindLabel?t(row.kindLabel):label(row[c.key]):c.key==='expenseCategoryKind'?t(row[c.key]==='nonrecurring'?'غير متكررة':'متكررة'):c.key==='type'?t(row.type==='employee'?'عامل':row.type==='supplier'?'مورد':row.type==='trader'?'تاجر':'عميل'):c.key==='date'&&data.type==='financial'&&row.time?row.date+' '+row.time:row[c.key]===null?t('غير مؤكد'):row[c.key]??''))]}];
 if(data.type==='financial'&&data.filters.movementSources!==undefined)sheets[0].rows.splice(5,0,[t('مصادر الحركة المالية'),data.filters.movementSources.map(source=>t(financialSourceLabels[source])).join('، ')||t('لا مصادر محددة')]);
 if(data.type==='sales'){
  const scope=[[t('عرض المبيعات'),t(data.salesByProduct?'حسب المنتج':'حسب الفاتورة')]];
  const payment=data.filters.accountId===onAccountFilter?t('على الحساب'):state.accounts.find(a=>idEqual(a.id,data.filters.accountId))?.name;
  if(payment)scope.push([t('وسيلة الدفع'),payment]);
  if(data.filters.categoryId)scope.push([t('الفئة'),(state.categories||[]).find(c=>idEqual(c.id,data.filters.categoryId))?.name]);
  if(data.filters.productId)scope.push([t('المنتج'),state.products.find(p=>idEqual(p.id,data.filters.productId))?.name]);
  sheets[0].rows.splice(5,0,...scope);
 }
 const notes=movementNotes(data,t);if(notes)sheets.push({name:t('ملاحظات الحركة'),rows:notes});
 if(data.stockBalances)sheets.push({name:t('المخزون'),rows:[[t('المنتج'),t('الكمية'),t('القيمة')+' '+data.currency],...data.stockBalances.map(r=>[r.product,r.quantity,r.value])]});
 if(data.currentAccounts)sheets.push({name:t('الأرصدة'),rows:[[t('الحساب'),t('الرصيد')+' '+data.currency],...data.currentAccounts.map(a=>[a.name,a.balance])]},{name:t('الأطراف'),rows:[[t('الحساب'),t('لنا'),t('علينا')],...data.currentParties.map(p=>[p.name,p.receivable,p.payable])]});
 return sheets;
}
