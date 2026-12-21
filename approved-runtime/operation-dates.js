// Offline Conta build 916: the selected calendar day and journal clock are distinct.
const invoiceKinds = new Set(['sale', 'purchase']);
const operationKinds = new Set(['payment', 'pay', 'receive', 'party-opening', 'account-transfer',
 'deposit', 'withdraw', 'account-adjustment', 'transfer', 'stocktransfer', 'adjustment',
 'opening-balance', 'opening-balance-correction']);

export function validAccountingDay(value) {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
 const time = new Date(`${value}T00:00:00.000Z`);
 return Number.isFinite(+time) && time.toISOString().slice(0, 10) === value ? value : null;
}

function dateError(message, status = 400) {
 return Object.assign(new Error(message), { status });
}

function clock(value) {
 if (typeof value !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
 const time = new Date(value);
 return Number.isFinite(+time) ? time : null;
}

export function localAccountingDay(now = new Date()) {
 if (!Number.isFinite(+now)) throw dateError('وقت تسجيل الحركة غير صالح', 500);
 const pad = (x, length) => String(x).padStart(length, '0');
 return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)}`;
}

function localTime(now) {
 return [now.getHours(), now.getMinutes(), now.getSeconds()].map(unit => String(unit).padStart(2, '0')).join(':');
}

export function accountingDocumentDay(row) {
 const marked = row.operationDateVersion === 1 || row.invoiceDateVersion === 1 && invoiceKinds.has(row.kind);
 return (marked ? validAccountingDay(row.businessDate) : null) ?? validAccountingDay(row.date)
  ?? validAccountingDay(String(row.occurredAt ?? '').slice(0, 10)) ?? '';
}

export function assertAccountingDateSnapshot(row) {
 if (row.invoiceDateVersion !== undefined) {
  const actual = clock(row.occurredAt);
  if (row.invoiceDateVersion !== 1 || !invoiceKinds.has(row.kind) || !validAccountingDay(row.businessDate)
   || actual?.toISOString() !== row.occurredAt || !actual || row.recordedAt !== row.occurredAt || row.createdAt !== row.occurredAt) {
   throw dateError('بيانات تاريخ الفاتورة ووقت تسجيلها غير صالحة');
  }
 }
 if (row.operationDateVersion !== undefined && (row.operationDateVersion !== 1 || !validAccountingDay(row.businessDate)
  || !clock(row.occurredAt) || (row.recordedAt != null && !clock(row.recordedAt)))) {
  throw dateError('بيانات التاريخ المحتسب أو وقت التسجيل غير صالحة');
 }
}

/** Apply inside the same commit as the document. Undefined means no date edit. */
export function accountingDateFields(row, previous, selectedDay, now = new Date(), reviewed = false) {
 const invoice = invoiceKinds.has(row.kind);
 if (!invoice && !operationKinds.has(row.kind)) return {};
 const selected = selectedDay === undefined ? null : validAccountingDay(selectedDay);
 if (selectedDay !== undefined && !selected) throw dateError(invoice ? 'تاريخ الفاتورة غير صالح' : 'تاريخ الحركة المحتسب غير صالح');
 if (previous && invoice) {
  if (!selected || selected === accountingDocumentDay(previous)) return {};
  if (!reviewed) throw dateError('راجع تغيير تاريخ الفاتورة قبل الحفظ', 409);
  // A correction changes only the accounting label. Never manufacture a legacy timestamp.
  return {businessDate:selected,date:selected,updatedAt:now.toISOString()};
 }
 if (previous && (!selected || selected === accountingDocumentDay(previous))) return {};
 if (!Number.isFinite(+now)) throw dateError('وقت تسجيل الحركة غير صالح', 500);
 if (previous) {
  // Old mobile rows can have only a saved day and clock. Do not invent an instant for those rows.
  const occurredAt = previous.occurredAt ?? previous.desktop?.occurredAt;
  if (!clock(occurredAt)) throw dateError('لا يمكن تعديل التاريخ لأن وقت التسجيل الأصلي غير محفوظ', 409);
  return { operationDateVersion: 1, businessDate: selected, date: selected, occurredAt, updatedAt: now.toISOString() };
 }
 const recordedAt = now.toISOString();
 const businessDate = selected ?? localAccountingDay(now);
 return { [invoice ? 'invoiceDateVersion' : 'operationDateVersion']: 1, businessDate, date: businessDate,
  time: localTime(now).slice(0, 5), occurredAt: recordedAt, recordedAt, createdAt: recordedAt };
}

export function operationDateSortKey(row) {
 const day = accountingDocumentDay(row);
 const marked = row.invoiceDateVersion === 1 || row.operationDateVersion === 1;
 const actual = clock(row.recordedAt) ?? clock(row.occurredAt);
 if (!actual || !marked) return `${day}|${row.time ?? ''}|${row.occurredAt ?? ''}`;
 const time=localTime(actual);
 // 00:30 follows 23:59 for a shop that closes at 04:00.
 const key=/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.dayCutoff)&&time.slice(0,5)<row.dayCutoff?String(actual.getHours()+24)+time.slice(2):time;
 return `${day}|${key}.${String(actual.getMilliseconds()).padStart(3, '0')}|${actual.toISOString()}`;
}

/** Import projects the chosen day, without changing the original timestamp. */
export function accountingDisplayFields(row) {
 assertAccountingDateSnapshot(row);
 if (row.invoiceDateVersion !== 1 && row.operationDateVersion !== 1) return {};
 const actual = clock(row.recordedAt) ?? clock(row.occurredAt);
 return { date: row.businessDate, ...(actual ? { time: localTime(actual).slice(0, 5) } : {}) };
}
