import {shopDayAt,cutoffFor} from './shop-day.js';
const initial = 'opening-balance';
const correction = 'opening-balance-correction';

// A phone record's deposit/withdraw kind encodes its sign. Only the saved
// opening markers or an authoritative journal type classify it as opening.
export function accountOpeningType(record) {
  if (record?.openingAccountCorrection === true) return correction;
  if (record?.openingAccountInitial === true) return initial;
  const type = record?.desktopMovementId ? record.desktop?.type ?? record.type : record?.type;
  return type === initial || type === correction ? type : null;
}

export const isAccountOpening = record => accountOpeningType(record) !== null;

export function accountOpeningLabel(record) {
  const type = accountOpeningType(record);
  return type === correction ? 'تصحيح رصيد البداية' : type === initial ? 'رصيد البداية' : null;
}

export function accountOpeningBasis(state, account) {
  return account.openingBalance ?? state.opening.accounts[account.id] ?? 0;
}

function correctionTime(record) {
  return record.occurredAt ?? `${record.date}T${record.time || '00:00'}:00`;
}

export function requireLatestAccountOpeningCorrection(state, record) {
  const account = state.accounts.find(row => row.id === record.account);
  const latest = state.records.filter(row => row.account === record.account && !row.voided && row.status !== 'voided' && accountOpeningType(row) === correction)
    .sort((a, b) => (b.postingOrder ?? 0) - (a.postingOrder ?? 0) || correctionTime(b).localeCompare(correctionTime(a)) || b.id - a.id)[0];
  if (!account || latest?.id !== record.id) throw Error('يمكن تعديل أو إلغاء آخر تصحيح رصيد بداية فقط');
  if (!Number.isFinite(record.openingBalanceBefore) || !Number.isFinite(record.openingBalanceAfter) ||
      accountOpeningBasis(state, account) !== record.openingBalanceAfter) {
    throw Error('تسلسل تصحيحات رصيد البداية لا يسمح بهذه العملية');
  }
  return account;
}

export function createAccountWithOpening(state, fields, now = new Date()) {
  const name = String(fields.name ?? '').trim();
  const amount = Number(fields.balance ?? 0);
  if (!name) throw Error('أدخل اسم وسيلة الدفع.');
  if (!Number.isFinite(amount) || Math.abs(amount) > 1e14) throw Error('رصيد حساب غير صالح');
  let id = now.getTime();
  while (state.accounts.some(account => account.id === id)) id++;
  const account = {id, name, balance: amount, openingBalance: amount, active: true};
  state.accounts.push(account);
  state.opening.accounts[id] = 0;
  if (amount !== 0) {
    const identity = state.records.reduce((max, record) => Math.max(max, record.id), 100) + 1;
    const postingOrder = state.records.reduce((max, record) => Math.max(max, record.postingOrder ?? 0), 0) + 1;
    const occurredAt = now.toISOString();
    const day = shopDayAt(now,cutoffFor(state));
    const time = [now.getHours(), now.getMinutes()].map(part => String(part).padStart(2, '0')).join(':');
    state.records.unshift({id: identity, kind: amount > 0 ? 'deposit' : 'withdraw', number: `OPEN-${identity}`,
      title: 'رصيد البداية', account: id, total: Math.abs(amount), paid: Math.abs(amount), due: 0, lines: [],
      openingAccountInitial: true, operationDateVersion: 1, date: day, businessDate: day, dayCutoff: cutoffFor(state), time, occurredAt, recordedAt: occurredAt, createdAt: occurredAt, updatedAt: occurredAt,
      postingOrder, revision: 0, revisions: []});
  }
  return account;
}
