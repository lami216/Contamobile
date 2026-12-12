import assert from 'node:assert/strict';
import test from 'node:test';
import {reportDataset,reportOutputModel,reportWorkbookData,onAccountFilter} from '../approved-runtime/report-data.js';
import {upgradeState} from '../approved-runtime/upgrade-state.js';

const tea={id:1,name:'Tea',categoryId:1,stocks:{Main:40}};
const rice={id:2,name:'Rice',categoryId:2,stocks:{Main:40}};
const line=(product,qty,price)=>({id:'line-'+product.id,product:product.id,name:product.name,qty,price,lineTotal:qty*price,costAtSale:5});
const sale=(id,account,total,paid,due,lines,extra={})=>({
 id,kind:'sale',title:'Customer',account,total,paid,due,lines,warehouse:'Main',
 date:'2026-12-05',time:'12:00',occurredAt:'2026-12-05T12:00:00Z',status:'posted',...extra
});
const state={
 products:[tea,rice],categories:[{id:1,name:'Drinks'},{id:2,name:'Foods'}],
 parties:[],accounts:[{id:1,code:'cash',name:'Cash',balance:300},{id:2,name:'Card',balance:150}],
 records:[
  sale(101,1,90,90,0,[line(tea,2,30),line(rice,1,40)]),
  sale(102,2,60,35,25,[line(tea,3,20)]),
  sale(103,null,80,0,80,[line(tea,4,20)]),
  sale(104,1,50,50,0,[line(tea,5,10)],{date:'2026-11-15',occurredAt:'2026-11-15T12:00:00Z'}),
  sale(105,1,100,100,0,[line(tea,10,10)],{status:'voided',voided:true})
 ],
 warehouses:['Main'],warehouse:'Main',opening:{accounts:{1:0,2:0},parties:{},stocks:{1:{Main:40},2:{Main:40}}},
 stockEvents:[],users:[],branding:'Synthetic Shop',originId:'sales-report-916'
};
upgradeState(state);
const initial=JSON.stringify(state),period={allTime:false,from:'2026-12-01',to:'2026-12-31'};
const report=(filters={})=>reportDataset(state,{type:'sales',groupBy:'product',...period,...filters});
const productTotals=data=>Object.fromEntries(data.rows.map(row=>[row.product,[row.quantity,row.total]]));

test('sales by product groups net discounted amounts under the same period/category/product/account filters as invoices',()=>{
 const grouped=report();
 assert.deepEqual(productTotals(grouped),{Rice:[1,36],Tea:[9,194]});
 assert.deepEqual(grouped.metrics.map(metric=>[metric.key,metric.value]),[['soldProducts',2],['soldQuantity',10],['netSales',230]]);
 assert.deepEqual(productTotals(report({categoryId:'1',accountId:'1'})),{Tea:[2,54]});
 assert.deepEqual(productTotals(report({productId:'1',accountId:'2'})),{Tea:[3,60]});
 assert.deepEqual(productTotals(report({productId:'1',accountId:onAccountFilter})),{Tea:[4,80]});
 assert.deepEqual(report({groupBy:'invoice',accountId:'2'}).rows.map(row=>[row.id,row.paid,row.due]),[[102,35,25]]);
 assert.deepEqual(report({groupBy:'invoice',accountId:onAccountFilter}).rows.map(row=>[row.id,row.paid,row.due]),[[103,0,80]]);
 assert.equal(JSON.stringify(state),initial);
});

test('PDF and XLSX use the selected full report scope and printable columns for both sales modes',()=>{
 for(const language of ['ar','fr']){
  const grouped=report({categoryId:'1',accountId:'1'});
  const pdf=reportOutputModel(state,grouped,{language});
  const workbook=reportWorkbookData(state,grouped,{language});
  assert.equal(pdf.blocks.some(block=>block.text?.includes('Cash')),true);
  assert.equal(workbook[0].rows.some(row=>row.includes('Cash')),true);
  assert.deepEqual(workbook[1].rows[1],['Tea',2,54]);
  assert.equal(workbook[1].rows[0].length,3);
  assert.equal(pdf.blocks.at(-1).rows[1][0],'Tea');
  assert.equal(pdf.blocks.at(-1).rows[1][1],2);
  const invoices=report({groupBy:'invoice',accountId:onAccountFilter});
  const invoiceWorkbook=reportWorkbookData(state,invoices,{language});
  assert.equal(invoiceWorkbook[0].rows.some(row=>row.includes(language==='fr'?'À crédit':'على الحساب')),true);
  assert.equal(invoiceWorkbook[1].rows[0].length,6);
  assert.equal(invoiceWorkbook[1].rows[1][3],80);
 }
 assert.equal(JSON.stringify(state),initial);
});
