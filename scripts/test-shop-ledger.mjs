import assert from 'node:assert/strict';
import {reportDataset,reportOutputModel,reportWorkbookData} from '../approved-runtime/report-data.js';
import {journal} from '../approved-runtime/v7-report.js';
import {changes} from '../approved-runtime/v7-events.js';
import {translateText} from '../approved-runtime/i18n.js';
import {reportHtml} from '../approved-runtime/report-output.js';

process.env.TZ='Africa/Nouakchott';
const day='2026-12-19',after='2026-12-20';
const row=(id,kind,paid,at,extra={})=>({id,number:'F'+id,kind,total:paid,paid,due:0,account:1,lines:[],date:day,businessDate:day,recordedAt:at+':00.000Z',occurredAt:at+':00.000Z',dayCutoff:'04:00',...extra});
const sale=row(1,'sale',5000,day+'T23:00',{party:1,note:'الاختبار <script>',v7Payments:[{account:1,amount:4000},{account:2,amount:1000}]});
const late=row(3,'expense',200,after+'T00:45',{lateEntry:true});
const initial={products:[],parties:[{id:1,name:'عميل',type:'customer',balance:0}],accounts:[{id:1,name:'نقد',balance:3300},{id:2,name:'مصرف',balance:1500}],records:[
 late,row(4,'transfer',500,after+'T01:00',{to:2}),sale,row(5,'purchase',30,after+'T02:00',{voided:true}),row(6,'deposit',90,after+'T04:00',{date:after,businessDate:after}),row(7,'expense',19,after+'T02:30',{status:'reversed'})],
 warehouses:['المخزن الرئيسي'],opening:{accounts:{1:0,2:0},parties:{},stocks:{}},branding:'اختبار',auditEvents:[]};
const report=(s,f={})=>reportDataset(s,{type:'financial',allTime:false,from:day,to:day,...f});
const triples=r=>r.rows.map(x=>[x.balanceBefore,x.balanceChange,x.balanceAfter]);
const before=structuredClone(initial);
assert.deepEqual(triples(report(initial)),[[0,4000,4000],[0,1000,1000],[4000,-200,3800],[3800,-500,3300],[1000,500,1500]]);
assert.deepEqual(initial,before);
const amended=structuredClone(initial),invoice=amended.records.find(r=>r.id===1);
invoice.paid=invoice.total=7000;invoice.v7Payments[0].amount=6000;amended.accounts[0].balance+=2000;
assert.deepEqual(triples(report(amended,{accountId:'1',direction:'out'})),[[6000,-200,5800],[5800,-500,5300]]);
assert.deepEqual(triples(report(amended,{accountId:'1',movementType:'transfer-out'})),[[5800,-500,5300]]);
assert.deepEqual(triples(report(amended,{from:after,to:after})),[[5300,90,5390]]);
assert.deepEqual(triples(report(amended,{accountId:2})),[[0,1000,1000],[1000,500,1500]]);
const changedDay=structuredClone(amended);changedDay.records[2].businessDate=after;
assert.deepEqual(triples(report(changedDay,{accountId:'1',direction:'out'})),[[0,-200,-200],[-200,-500,-700]]);
const small=structuredClone(initial);small.records=[row(1,'deposit',.1,day+'T20:00'),row(2,'deposit',.2,day+'T20:15'),row(3,'expense',.3,day+'T23:00')];
assert.deepEqual(triples(report(small)),[[0,.1,.1],[.1,.2,.3],[.3,-.3,0]]);
const labels=['date','account','kind','balanceBefore','balanceChange','balanceAfter','party','number'];
for(const language of ['ar','fr']){
 const data=report(amended),book=reportWorkbookData(amended,data,{language}),pdf=reportOutputModel(amended,data,{language});
 assert.deepEqual(data.columns.map(c=>c.key),labels);
 assert.deepEqual(book[1].rows[1].slice(3,6),[0,6000,6000]);assert.equal(book[1].rows[1][6],'عميل');
 assert.equal(book[2].rows[1][2],sale.note);
 assert(reportHtml(pdf).includes('&lt;script&gt;'));
 assert.equal(translateText('الرصيد بعد',language),language==='fr'?'Solde après':'الرصيد بعد');
}
amended.auditEvents=[{action:'sale.post',entityId:'1',createdAt:after+'T01:00:00Z',businessDate:day,lateEntry:true,kind:'sale',total:5000},
 {action:'sale.update',entityId:'1',createdAt:after+'T04:15:00Z',kind:'sale',businessDate:day,previousTotal:5000,total:7000},
 {action:'sale.post',entityId:'1',createdAt:day+'T23:00:00Z',kind:'sale',businessDate:day}];
assert.equal(journal(amended,day,day).length,0);
const history=journal(amended,after,after);
assert.equal(history.length,2);assert.equal(history[0].previousTotal,5000);assert.equal(history[0].total,7000);assert(history[1].late);assert.equal(history[1].time,'01:00');
const events=changes(null,amended),transfer=events.find(e=>e.kind==='transfer');
assert.equal(transfer.fromMethod,'نقد');assert.equal(transfer.toMethod,'مصرف');
const entry=events.find(e=>e.entityId==='3');assert.equal(entry.lateEntry,true);assert.equal(entry.dayCutoff,'04:00');assert.equal(entry.recordedAt,late.recordedAt);
console.log('PASS financial balances, late ledger order, split, edit, void, transfer, signed filters, notes, Excel and PDF, AR/FR and mirror dates');
