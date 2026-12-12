// Offline Conta build 916, lib/document-sequences.ts. Short numbers are display metadata.
const prefixes = Object.freeze({
 adjustment: 'AD', stocktransfer: 'TR', payment: 'PT', pay: 'PT', receive: 'PT',
 'party-opening': 'PO', 'employee-opening': 'WO', 'employee-accrual': 'WA',
 'employee-payment': 'WP', 'employee-closure': 'WC', transfer: 'BT', 'account-transfer': 'BT',
 'account-adjustment': 'BA', deposit: 'BA', withdraw: 'BA', return: 'RT', settlement: 'PS', offset: 'OF',
 'opening-balance': 'BO', 'opening-balance-correction': 'BC'
});

const validSequence = value => Number.isSafeInteger(value) && value > 0;
const hasVoucher = row => Object.hasOwn(row, 'voucherPrefix') || Object.hasOwn(row, 'voucherSequence');
const counterId = prefix => `documentVoucherSequence:${prefix}`;
const voucherError = message => Object.assign(new Error(message), { status: 409 });

function movementPrefix(row) {
 const type = String(row.type ?? '').replace(/:reversal$/, '');
 return type === 'opening-balance' || type === 'opening-balance-correction' ? prefixes[type] : null;
}

function recordPrefix(row) {
 if (row.openingAccountCorrection === true) return 'BC';
 if (row.openingAccountInitial === true || row.openingAccountBalance === true || row.openingAccount === true) return 'BO';
 if (row.desktopMovementId) return movementPrefix(row.desktop ?? row);
 const kind = row.desktop?.kind;
 if (row.kind === 'transfer' && kind === 'transfer') return 'TR';
 return Object.hasOwn(prefixes, row.kind) ? prefixes[row.kind] : null;
}

function issuedNumber(row, expected) {
 return expected && row.voucherPrefix === expected && validSequence(row.voucherSequence)
  ? `${expected}${row.voucherSequence}` : null;
}

export function voucherDisplayNumber(record) {
 if (!record) return null;
 const expected = recordPrefix(record);
 return issuedNumber(record, expected) ?? (record.desktop ? issuedNumber(record.desktop, expected) : null);
}

export function financialVoucherDisplayNumber(movement) {
 return movement ? issuedNumber(movement, movementPrefix(movement)) : null;
}

export function documentReferenceSearchValues(record) {
 return [...new Set([record.id, record.number, record.legacyBillCode, record.sequence, record.dailySequence,
  record.settlementSequence, voucherDisplayNumber(record)].filter(value => value != null).map(String))];
}

function movementSource(row) {
 return String(row.documentId || row.id || '').trim();
}

function movementReversal(row) {
 return row.isReversal === true || String(row.type ?? '').endsWith(':reversal');
}

/** Reserve a new voucher inside the caller's transaction; do not rewrite old rows. */
export function assignNewVoucher(state, record) {
 const prefix = recordPrefix(record);
 if (!prefix || record.desktopMovementId) return null;
 if (hasVoucher(record)) {
  const number = issuedNumber(record, prefix);
  if (!number) throw voucherError('ترقيم السند القصير غير صالح');
  return number;
 }
 const _id = counterId(prefix), existing = (state.counters ?? []).filter(row => row._id === _id);
 const counter = existing[0];
 if (existing.length > 1 || counter && (!Number.isSafeInteger(counter.value) || counter.value < 0)) {
  throw voucherError('عداد السندات القصيرة غير صالح');
 }
 let maximum = counter?.value ?? 0;
 const legacy = new RegExp(`^${prefix}([1-9][0-9]*)$`);
 for (const row of state.records ?? []) {
  if (row === record || recordPrefix(row) !== prefix) continue;
  const found = voucherDisplayNumber(row) ?? legacy.exec(String(row.number ?? ''))?.[0];
  const sequence = found ? Number(found.slice(prefix.length)) : 0;
  if (validSequence(sequence)) maximum = Math.max(maximum, sequence);
 }
 for (const row of state.financialMovements ?? []) {
  const source = row.desktop ?? row;
  if (movementPrefix(source) === prefix && issuedNumber(source, prefix)) maximum = Math.max(maximum, source.voucherSequence);
 }
 if (maximum >= Number.MAX_SAFE_INTEGER) throw voucherError('تعذر تخصيص رقم سند قصير صالح');
 const voucherSequence = maximum + 1;
 Object.assign(record, { voucherPrefix: prefix, voucherSequence });
 if (counter) counter.value = voucherSequence;
 else (state.counters ??= []).push({ _id, value: voucherSequence });
 return `${prefix}${voucherSequence}`;
}

/** Validate the canonical snapshot without issuing anything during its preview. */
export function validateDesktopVoucherNumbers(documents, movements) {
 const used = new Map(), groups = new Map(), originals = new Set();
 for (const row of documents) {
  if (!hasVoucher(row)) continue;
  const number = issuedNumber(row, row.kind === 'transfer' ? 'TR' : recordPrefix(row));
  if (!number) throw voucherError('ترقيم السند القصير غير صالح');
  if (used.has(number)) throw voucherError(`رقم السند القصير مكرر: ${number}`);
  used.set(number, String(row.id));
 }
 for (const row of movements) {
  if (!hasVoucher(row)) continue;
  const number = financialVoucherDisplayNumber(row), source = movementSource(row);
  if (!number || !source) throw voucherError('ترقيم حركة الحساب القصير غير صالح');
  if (groups.has(source) && groups.get(source) !== number) throw voucherError('ترقيم حركات السند الواحد غير متطابق');
  if (used.has(number) && used.get(number) !== source) throw voucherError(`رقم السند القصير مكرر: ${number}`);
  if (!movementReversal(row)) {
   if (originals.has(source)) throw voucherError('سند الحساب القصير له أكثر من حركة أصلية');
   originals.add(source);
  }
  used.set(number, source);
  groups.set(source, number);
 }
}
