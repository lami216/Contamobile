import assert from 'node:assert/strict';
import test from 'node:test';
import {accountingDateFields, accountingDisplayFields, accountingDocumentDay, assertAccountingDateSnapshot,
 operationDateSortKey, validAccountingDay} from '../approved-runtime/operation-dates.js';
import {assignNewVoucher, documentReferenceSearchValues, financialVoucherDisplayNumber, validateDesktopVoucherNumbers,
 voucherDisplayNumber} from '../approved-runtime/voucher-numbers.js';
import {desktopToMobileState} from '../approved-runtime/desktop-state-862.js';
import {recordNumber, recordReference} from '../approved-runtime/document-presentation.js';
import {displayStockMovementDocumentNumber} from '../approved-runtime/stock-settlement.js';

const now = new Date('2026-12-12T23:30:40.000Z');

test('backdated sale and purchase keep the real clock and cannot change accounting day on edit', () => {
 for (const kind of ['sale', 'purchase']) {
  const saved = {kind, ...accountingDateFields({kind}, null, '2024-02-29', now)};
  assert.deepEqual([saved.businessDate, saved.date, saved.recordedAt, saved.createdAt, saved.occurredAt],
   ['2024-02-29', '2024-02-29', now.toISOString(), now.toISOString(), now.toISOString()]);
  assert.equal(accountingDocumentDay(saved), '2024-02-29');
  assert.equal(accountingDisplayFields(saved).date, '2024-02-29');
  assert.doesNotThrow(() => assertAccountingDateSnapshot(saved));
  assert.deepEqual(accountingDateFields(saved, saved, '2024-02-29', now), {});
  assert.throws(() => accountingDateFields(saved, saved, '2024-03-01', now), {status:409});
  assert.throws(() => assertAccountingDateSnapshot({...saved, occurredAt: '2024-02-29T12:00:00.000Z'}), {status:400});
 }
 for (const day of ['', '2026-02-29', '2026-04-31', '2026-1-01', ' 2026-01-01 ', null]) assert.equal(validAccountingDay(day), null);
});

test('editable posting dates do not rewrite original time or invent legacy recording instants', () => {
 const saved = {kind:'deposit', ...accountingDateFields({kind:'deposit'}, null, '2026-12-05', now)};
 const editAt = new Date('2026-12-18T09:45:00.000Z');
 const edited = {...saved, ...accountingDateFields(saved, saved, '2026-12-04', editAt)};
 assert.equal(accountingDocumentDay(edited), '2026-12-04');
 assert.equal(edited.recordedAt, saved.recordedAt);
 assert.equal(edited.occurredAt, saved.occurredAt);
 assert.equal(edited.updatedAt, editAt.toISOString());
 assert.doesNotThrow(() => assertAccountingDateSnapshot(edited));
 const old = {kind:'deposit', date:'2026-12-03', time:'08:00', businessDate:'2023-12-04'};
 assert.equal(accountingDocumentDay(old), '2026-12-03');
 assert.deepEqual(accountingDisplayFields(old), {});
 assert.deepEqual(accountingDateFields(old, old, undefined, now), {});
 assert.throws(() => accountingDateFields(old, old, '2026-12-02', now), {status:409});
 const first = {kind:'sale', ...accountingDateFields({kind:'sale'}, null, '2026-12-01', new Date(2026, 11, 10, 9))};
 const second = {kind:'sale', ...accountingDateFields({kind:'sale'}, null, '2026-12-01', new Date(2026, 11, 9, 10))};
 assert(operationDateSortKey(first) < operationDateSortKey(second));
});

test('new short IDs keep legacy references, voided reservations, and transfer families', () => {
 const old = {id:1,kind:'adjustment',number:'OLD-REF',date:'2026-12-01',settlementSequence:12,active:false};
 const state = {records:[old, {id:2,kind:'adjustment',number:'AD99'},
  {id:3,kind:'adjustment',number:'VOIDED',voucherPrefix:'AD',voucherSequence:3,voided:true},
  {id:7,kind:'sale',number:'7',sequence:7}],
  counters:[{_id:'documentVoucherSequence:AD',value:30}]};
 const historical = structuredClone(state.records);
 const next = {id:8, kind:'adjustment', number:'NEW-REF'};
 assert.equal(assignNewVoucher(state, next), 'AD100');
 assert.equal(recordNumber(next), 'AD100');
 assert.equal(displayStockMovementDocumentNumber({documentNumber:'RAW'}, next), 'AD100');
 assert.equal(recordReference(old), 'OLD-REF');
 assert(documentReferenceSearchValues(next).includes('NEW-REF'));
 assert(documentReferenceSearchValues(next).includes('AD100'));
 for (const [kind, number] of [['stocktransfer','TR1'],['transfer','BT1'],['pay','PT1'],['receive','PT2']]) {
  const row = {kind, id:9};
  assert.equal(assignNewVoucher(state, row), number);
 }
 assert.deepEqual(state.records, historical);
 assert.equal(recordNumber(old), '12');
});

test('financial opening/reversal share one number and a conflicting issued tuple rolls back every assignment', () => {
 const original = {id:'source', documentId:'src',type:'opening-balance',amount:200,occurredAt:now.toISOString(),voucherPrefix:'BO',voucherSequence:1};
 const reverse = {id:'reverse',documentId:'src',type:'opening-balance:reversal',isReversal:true,amount:200,voucherPrefix:'BO',voucherSequence:1};
 const state = {records:[],financialMovements:[original,reverse]};
 const correction = {id:1,kind:'deposit',number:'MOB',openingAccountCorrection:true};
 assert.equal(assignNewVoucher(state, correction), 'BC1');
 assert.equal(voucherDisplayNumber(correction), 'BC1');
 assert.equal(financialVoucherDisplayNumber(original), 'BO1');
 assert.equal(financialVoucherDisplayNumber(reverse), 'BO1');
 assert.equal(original.amount, 200);
 assert.doesNotThrow(() => validateDesktopVoucherNumbers([], state.financialMovements));
 assert.equal(assignNewVoucher(state, {id:2,kind:'opening-balance',number:'NEW'}), 'BO2');
 const before = structuredClone(state);
 assert.throws(() => validateDesktopVoucherNumbers([], [original, {...reverse,voucherSequence:2}]), {status:409});
 assert.deepEqual(state, before);
});

test('Desktop import retains explicit dates and vouchers without reinterpreting legacy invoice days', () => {
 const base = {format:'conta-backup',schemaVersion:1,createdAt:now.toISOString(),collections:{products:[],parties:[],
  warehouses:[{_id:'w',name:'Synthetic',isSalesDefault:true}],paymentAccounts:[{id:'cash',code:'cash',name:'Synthetic',balance:0}],financialMovements:[]}};
 const common = {number:'original-reference',total:0,paidTotal:0,dueTotal:0,lines:[],warehouseId:'w',status:'posted'};
 base.collections.documents = [
  {id:'new',kind:'purchase',...common,...accountingDateFields({kind:'purchase'},null,'2026-12-01',now)},
  {id:'legacy',kind:'sale',...common,businessDate:'2026-11-11',occurredAt:now.toISOString()},
  {id:'count',kind:'adjustment',...common,voucherPrefix:'AD',voucherSequence:5,...accountingDateFields({kind:'adjustment'},null,'2026-12-11',now)}
 ];
 const original = structuredClone(base);
 const state = desktopToMobileState(base);
 const lookup = id => state.records.find(row => row.desktopId === id);
 assert.equal(lookup('new').date,'2026-12-01');
 assert.equal(lookup('new').occurredAt,now.toISOString());
 assert.equal(lookup('legacy').date,'2026-11-11');
 assert.equal(lookup('legacy').desktop.businessDate,'2026-11-11');
 assert.equal(recordNumber(lookup('count')),'AD5');
 assert.equal(recordReference(lookup('count')),'original-reference');
 assert.deepEqual(base, original);
 base.collections.documents[0].recordedAt = '2026-12-01T10:00:00Z';
 assert.throws(() => desktopToMobileState(base), {status:400});
});
