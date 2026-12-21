import assert from 'node:assert/strict';
import test from 'node:test';
import {shopDayAt,validDayCutoff,stampDay,auditDateFields,installShopDay} from '../approved-runtime/shop-day.js';
import {accountingDateFields,assertAccountingDateSnapshot,operationDateSortKey} from '../approved-runtime/operation-dates.js';
import {partyOpeningCommand} from '../approved-runtime/party-opening-domain.js';
import {commandPayroll,materializePayroll} from '../approved-runtime/payroll-domain.js';
process.env.TZ='Africa/Nouakchott';
const at=iso=>new Date(iso+'Z');
const cutoff='04:00',owner={id:'admin',name:'Owner',role:'owner'};
test('Business day rollover and valid times',()=>{
 assert.equal(shopDayAt(at('2027-01-01T03:59:59'),cutoff),'2026-12-31');
 assert.equal(shopDayAt(at('2027-01-01T04:00:00'),cutoff),'2027-01-01');
 assert.equal(shopDayAt(at('2027-01-01T00:00:00')),'2027-01-01');
 assert.equal(shopDayAt(at('2028-03-01T00:00:00'),cutoff),'2028-02-29');
 for(const bad of ['4:00','24:00','00:60',null])assert(!validDayCutoff(bad));
});
test('Owner cutoff and dated invoices. Changes require review and preserve the original clock',()=>{
 const shop={auditEvents:[]};
 let modal='payment';
 let selected='04:00',role='owner';
 const api={language:()=> 'fr',getState:()=>shop,get actor(){return {...owner,role}},
  setModal:m=>{modal=m},getModal:()=>modal,form:()=>({dayCutoff:selected}),render(){},fail(){},
  field:(a,b)=>a+b,esc:v=>v,modalMarkup:(a,b)=>a+b};
 const picker=installShopDay(api);
 assert.equal(picker.menu()[0][1],'00:00');
 role='sales';assert.equal(picker.menu().length,0);assert.throws(()=>picker.action('cutoff'));
 role='owner';picker.action('cutoff');assert.match(picker.sheet(),/Heure de clôture/);
 picker.action('cutoff-save');assert.equal(shop.dayCutoff,cutoff);assert.equal(shop.auditEvents.length,1);
 const now=at('2026-12-20T00:30:20');
 for (const kind of ['sale','purchase','deposit','withdraw','transfer','stocktransfer','adjustment','pay','receive']){
  const record={id:10,kind,total:5000,paid:5000,account:1};
  Object.assign(record,accountingDateFields(record,null,shopDayAt(now,cutoff),now));
  stampDay(record,null,now,cutoff);assertAccountingDateSnapshot(record);
  assert.equal(record.recordedAt,now.toISOString());assert.equal(record.date,'2026-12-19');assert.equal(record.time,'00:30');
  const earlier={...record,recordedAt:'2026-12-19T23:59:59.000Z'};assert(operationDateSortKey(earlier)<operationDateSortKey(record));
  if(!['sale','purchase'].includes(kind))continue;
  const audit=auditDateFields(record,null,record.recordedAt);assert(audit.lateEntry);assert(!audit.manualDate);
  const change={...record,total:7000,paid:7000};
  const next=at('2026-12-23T11:00:00'),day='2026-12-17';
  assert.throws(()=>accountingDateFields(change,record,day,next));
  modal='payment';assert(!picker.review(change,record,day,next));
  assert.equal(modal,'feature-review-day');assert.match(picker.sheet(),/2026-12-17/);
  assert(picker.review(change,record,day,next));
  Object.assign(change,accountingDateFields(change,record,day,next,true));stampDay(change,record,next,cutoff);
  assertAccountingDateSnapshot(change);assert.equal(change.recordedAt,now.toISOString());assert.equal(change.date,day);
  const event=auditDateFields(change,record,next.toISOString());assert(event.manualDate);assert.equal(event.previousTotal,5000);assert.equal(event.total,7000);
  assert.equal(event.previousBusinessDate,'2026-12-19');assert.equal(event.businessDate,day);
  modal='payment';assert(!picker.review(change,record,day,next));assert(!picker.review(change,record,day,at('2026-12-24T04:00:10')));
 }
});
test('Party opening and employee accrual use shop date without changing audit time',async()=>{
 const state={records:[],products:[],parties:[{id:1,type:'customer',name:'Buyer',balance:0}],opening:{parties:{1:0}},warehouses:['Main'],warehouse:'Main',accounts:[{id:1,name:'Cash',balance:10000,active:true,archived:false}],employees:[],payrollFinancialMovements:[],auditEvents:[],dayCutoff:cutoff};
 const now='2027-01-01T02:00:00.000Z';
 const {record}=partyOpeningCommand(state,{type:'party-opening.post',partyId:1,direction:'receivable',amount:100},{actor:owner,now});
 assert.equal(record.date,'2026-12-31');assert.equal(record.recordedAt,now);
 const {state:withEmployee}=await commandPayroll(state,'employee.create',{name:'Worker',phone:'22001122',startDate:'2027-01-01',amount:500,intervalMonths:1,entitlement:'beginning'},{actor:owner,now});
 const early=await materializePayroll(withEmployee,{actor:owner,now});assert.equal(early.state.records.length,0);
 const next=await materializePayroll(early.state,{actor:owner,now:'2027-01-01T04:00:00.000Z'});assert.equal(next.state.records.length,1);
 assert.equal(next.state.records[0].date,'2027-01-01');assert.equal(next.state.records[0].recordedAt,'2027-01-01T04:00:00.000Z');
});