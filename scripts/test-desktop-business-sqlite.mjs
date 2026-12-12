// Paired-repository integration gate. Run using the Desktop's Node22 + tsx
// dependency adapter; Desktop's own committed tests do not depend on this repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createDesktopBusinessBackup} from '../approved-runtime/desktop-backup-export.js';
import {desktopToMobileState} from '../approved-runtime/desktop-state-862.js';
import {applyRecordRevision,applyRecordEffect} from '../approved-runtime/business-accounting.js';
import {recordStockRevision} from '../approved-runtime/stock-domain.js';
import {currentProductCosts} from '../approved-runtime/cost-provenance.js';
import {createAccountWithOpening} from '../approved-runtime/account-opening.js';
import {currentMobileBusinessFixture,reference,exportedAt} from './desktop-business-fixture.mjs';
const fromDesktop=relative=>import(pathToFileURL(path.join(reference,relative)));
const {sqliteHarness}=await fromDesktop('tests/sqlite-harness.mjs'),{createNativeBackup,parseAndValidateBackup,restoreNativeBackup}=await fromDesktop('lib/backup.ts'),{buildReport,parseReportFilters}=await fromDesktop('lib/reports.ts'),{execute}=await fromDesktop('app/api/command/route.ts');
const {convertMobileBackup}=await fromDesktop('lib/mobile-backup.ts'),{mobileCostBasisSignature,currentProductCost}=await fromDesktop('lib/product-cost.ts'),{mobileBackupV23}=await fromDesktop('tests/fixtures/mobile-backup-v23.mjs');
async function setup(t){const previous=process.env.ALKARNA_USER_DATA,h=await sqliteHarness();process.env.ALKARNA_USER_DATA=h.directory;t.after(async()=>{await h.close();if(previous===undefined)delete process.env.ALKARNA_USER_DATA;else process.env.ALKARNA_USER_DATA=previous;});return h;}
const parsed=state=>parseAndValidateBackup(JSON.stringify(createDesktopBusinessBackup(state,{createdAt:exportedAt})));
test('Desktop SQLite classifies exported phone openings separately and can reverse the current correction', async t=>{
 const h=await setup(t),phone=await currentMobileBusinessFixture();
 const account=createAccountWithOpening(phone,{name:'Opening exchange test',balance:150},new Date('2026-11-23T10:05:00Z'));
 const correction={...phone.records[0],id:phone.records[0].id+1,kind:'withdraw',number:'OPEN-TEST-RESET',title:'تصحيح رصيد البداية',
  openingAccountInitial:false,openingAccountCorrection:true,openingBalanceBefore:150,openingBalanceAfter:0,note:'تصفير رصيد البداية'};
 applyRecordEffect(phone,correction,1);
 account.openingBalance=0;
 phone.records.unshift(correction);
 const backup=parsed(phone),canonical=backup.collections.paymentAccounts.find(row=>row.name===account.name);
 const movements=backup.collections.financialMovements.filter(row=>row.paymentMethod===canonical.id);
 assert.deepEqual(movements.map(row=>row.type).sort(),['opening-balance','opening-balance-correction']);
 assert(!backup.collections.documents.some(row=>row.paymentMethod===canonical.id));
 await h.db.transaction(session=>restoreNativeBackup(h.db,backup,session));
 const url=new URL('http://local/?type=financial&allTime=true&unpaged=true');
 url.searchParams.set('paymentAccountId',canonical.id);
 const report=await buildReport(h.db,parseReportFilters(url));
 assert.deepEqual(report.rows.map(row=>row.movementType).sort(),['opening-balance','opening-balance-correction']);
 assert.equal(report.summary.businessIncoming,0);
 assert.equal(report.summary.businessOutgoing,0);
 const change=movements.find(row=>row.type==='opening-balance-correction');
 await h.db.transaction(session=>execute(h.db,session,{type:'account-opening-balance-correction.void',movementId:change.id}));
 const restored=await h.db.collection('paymentAccounts').findOne({id:canonical.id});
 assert.equal(restored.openingBalance,150);
 assert.equal(restored.balance,150);
});
test('actual Desktop SQLite → phone → strict business transport → Desktop keeps six report summaries and IDs',async t=>{
 const h=await setup(t),initial=parsed(await currentMobileBusinessFixture());await h.db.transaction(session=>restoreNativeBackup(h.db,initial,session));const first=await createNativeBackup(h.db),filters=type=>parseReportFilters(new URL(`http://local/?type=${type}&allTime=true&unpaged=true`)),summaries={};for(const type of ['overview','sales','purchases','expenses','financial','debts'])summaries[type]=(await buildReport(h.db,filters(type))).summary;
 const phone=desktopToMobileState(first),returned=parsed(phone);for(const name of ['products','parties','paymentAccounts','employees','expenseCategories','warehouses'])assert.deepEqual(returned.collections[name].map(r=>r.id??r._id).sort(),first.collections[name].map(r=>r.id??r._id).sort(),name);await h.db.transaction(session=>restoreNativeBackup(h.db,returned,session));for(const type of Object.keys(summaries))assert.deepEqual((await buildReport(h.db,filters(type))).summary,summaries[type],type);
});
test('a real phone revision replaces the stale imported journal exactly once and Desktop can subsequently reverse its current payment',async t=>{
 const h=await setup(t),original=parsed(await currentMobileBusinessFixture()),phone=desktopToMobileState(original),previous=phone.records.find(r=>r.kind==='expense'),next={...structuredClone(previous),total:25,paid:25,note:'تعديل أصلي\nRévision littérale',revision:previous.revision+1,updatedAt:'2026-11-23T10:30:00.000Z',revisions:[{...structuredClone(previous),revisions:undefined}]};applyRecordRevision(phone,previous,next);phone.records[phone.records.indexOf(previous)]=next;const updated=parsed(phone),doc=updated.collections.documents.find(d=>d.id===previous.desktopId),rows=updated.collections.financialMovements.filter(m=>m.documentId===doc.id);assert.equal(rows.filter(m=>m.status!=='reversed'&&!m.isReversal).length,1);assert.equal(rows.find(m=>m.status!=='reversed'&&!m.isReversal).amount,25);assert(rows.some(m=>m.isReversal&&m.reversalOfMovementId));assert(rows.some(m=>m.status==='reversed'));assert.equal(doc.note,next.note);for(const row of rows)assert(!Object.hasOwn(row,'balanceBefore')&&!Object.hasOwn(row,'balanceAfter'));
 await h.db.transaction(session=>restoreNativeBackup(h.db,updated,session));const account=await h.db.collection('paymentAccounts').findOne({id:doc.paymentMethod});await h.db.transaction(session=>execute(h.db,session,{type:'expense.void',documentId:doc.id,expectedRevision:doc.revision}));assert.equal((await h.db.collection('paymentAccounts').findOne({id:account.id})).balance,account.balance+25);assert.equal((await h.db.collection('documents').findOne({id:doc.id})).status,'voided');
});
test('a temporary native acquisition does not rebase the imported snapshot and both real void paths recover the same original cost',async t=>{
 const h=await setup(t),desktop=convertMobileBackup(mobileBackupV23()),originalProduct=desktop.collections.products[0];originalProduct.mobileImportedCurrentCost=12;originalProduct.mobileImportedCostBasis=mobileCostBasisSignature(originalProduct.id,desktop.collections.documents);const phone=desktopToMobileState(desktop),product=phone.products.find(p=>p.desktopId===originalProduct.id);assert.equal(currentProductCosts(phone).get(product.id).cost,12);
 const before=structuredClone(phone),id=phone.records.reduce((max,r)=>Math.max(max,r.id),100)+1,purchase={id,kind:'purchase',number:'NATIVE-COST-CORRECTION',sequence:(phone.sequences.purchase||0)+1,date:'2026-11-23',time:'10:00',occurredAt:'2026-11-23T10:00:00.000Z',createdAt:'2026-11-23T10:00:00.000Z',updatedAt:'2026-11-23T10:00:00.000Z',revision:0,total:15,paid:15,due:0,party:phone.parties.find(p=>p.type==='supplier').id,account:phone.accounts[0].id,warehouse:phone.warehouse,lines:[{id:'cost-recovery-native-line',product:product.id,name:product.name,qty:1,price:15,lineTotal:15,lineTotalMode:'exact'}]};applyRecordEffect(phone,purchase,1);phone.records.unshift(purchase);phone.sequences.purchase=purchase.sequence;recordStockRevision(phone,null,purchase,before,'post');assert.equal(currentProductCosts(phone).get(product.id).cost,15);
 const output=parsed(phone),exportedProduct=output.collections.products.find(p=>p.id===originalProduct.id);assert.equal(exportedProduct.mobileImportedCurrentCost,12);assert.equal(exportedProduct.mobileImportedCostBasis,originalProduct.mobileImportedCostBasis);await h.db.transaction(session=>restoreNativeBackup(h.db,output,session));let sourceProduct=await h.db.collection('products').findOne({id:originalProduct.id});assert.equal(await currentProductCost(h.db,{},sourceProduct),15);
 const sourcePurchase=output.collections.documents.find(d=>d.number===purchase.number);await h.db.transaction(session=>execute(h.db,session,{type:'purchase.void',documentId:sourcePurchase.id,expectedRevision:0}));sourceProduct=await h.db.collection('products').findOne({id:originalProduct.id});assert.equal(await currentProductCost(h.db,{},sourceProduct),12);
 const previous=structuredClone(phone);applyRecordEffect(phone,purchase,-1);purchase.voided=true;purchase.revision++;purchase.voidedAt='2026-11-23T11:00:00.000Z';purchase.updatedAt=purchase.voidedAt;recordStockRevision(phone,purchase,null,previous,'void');assert.equal(currentProductCosts(phone).get(product.id).cost,12);
});
