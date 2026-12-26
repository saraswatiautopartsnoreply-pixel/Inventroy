import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionScope, transactionRange, transactionNoteInput, transactionRows, noteSide, noteNumber } from './transactions.js';

const range = transactionRange({ start: '2026-12-01', end: '2026-12-31' });
const date = '2026-12-24T10:00:00.000Z';

test('date ranges use inclusive India dates and reject invalid or excessive ranges', () => {
  assert.equal(range.from.toISOString(), '2026-11-30T18:30:00.000Z');
  assert.equal(range.until.toISOString(), '2026-12-31T18:30:00.000Z');
  assert.equal(transactionRange({ start: '2026-02-30', end: '2026-03-01' }), null);
  assert.equal(transactionRange({ start: '2025-01-01', end: '2026-12-31' }), null);
  assert.equal(transactionRange({ start: '2026-12-02', end: '2026-12-01' }), null);
});

test('access and note validation enforce warehouse and paise boundaries', () => {
  assert.deepEqual(transactionScope({ role: 'Admin' }), {});
  assert.deepEqual(transactionScope({ role: 'Store Manager', warehouse: 'SPB' }), { warehouse: 'SPB' });
  assert.equal(transactionScope({ role: 'Sales Person', warehouse: 'SPB' }), null);
  assert.equal(transactionScope({ role: 'Store Manager' }), null);
  const input = { type: 'credit', account: 'sales', warehouse: 'SPB', amount: '12.34', reference: 'INV-1', reason: 'Return' };
  assert.equal(transactionNoteInput(input, { warehouse: 'SPB' }).amountPaise, 1234);
  assert.equal(transactionNoteInput({ ...input, warehouse: 'KG' }, { warehouse: 'SPB' }), null);
  for (const amount of [0, -1, 'NaN', 1.001]) assert.equal(transactionNoteInput({ ...input, amount }, {}), null);
  assert.equal(transactionNoteInput({ ...input, reason: '' }, {}), null);
  assert.match(noteNumber('credit'), /^CN-[A-F0-9]{16}$/);
});

test('document and cash views separate postings, payments and note directions', () => {
  const source = {
    orders: [{ _id: '1', createdAt: date, warehouse: 'SPB', orderNumber: 'SO1', total: 118, amountPaid: 68,
      paymentMethod: 'cash', customer: { name: 'Buyer' }, creditPayments: [{ amount: 18, receivedAt: date, method: 'upi' }] }],
    purchases: [{ _id: '2', createdAt: date, reviewedAt: date, warehouse: 'KG', number: 'P1', supplier: 'Vendor',
      items: [{ unitCost: 10.25, quantity: 2 }], customer: 'Other', customerSaleTotal: 30,
      supplierPayments: [{ amountPaise: 1000, recordedAt: date }], customerPayments: [{ amountPaise: 500, recordedAt: date }] }],
    notes: [{ _id: '3', createdAt: date, warehouse: 'SPB', type: 'credit', account: 'sales', amountPaise: 100, number: 'CN1', reference: 'SO1', reason: 'Return' }],
    links: [{ _id: '4', createdAt: date, updatedAt: date, warehouse: 'KG', amountPaidPaise: 200, referenceId: 'PL1' }],
  };
  const docs = transactionRows(source, range);
  assert.equal(docs.length, 4);
  assert.equal(docs.find(r => r.kind === 'Credit note').side, 'debit');
  assert.equal(docs.find(r => r.kind === 'Purchase').amountPaise, 2050);
  assert.equal(docs.find(r => r.kind === 'Purchase customer sale').amountPaise, 3000);
  const cash = transactionRows(source, range, 'cash');
  assert.equal(cash.length, 5);
  assert.equal(cash.find(r => r.kind === 'Initial receipt').amountPaise, 5000);
  assert.equal(cash.find(r => r.kind === 'Supplier payment').side, 'debit');
  assert.equal(noteSide('debit', 'sales'), 'credit');
  assert.equal(noteSide('credit', 'purchases'), 'credit');
  assert.equal(noteSide('debit', 'purchases'), 'debit');
});

test('out-of-range and unpaid links do not appear in cash movements', () => {
  const rows = transactionRows({ links: [
    { id: 'a', updatedAt: date, amountPaidPaise: 0 },
    { id: 'b', updatedAt: '2027-01-01T00:00:00Z', amountPaidPaise: 100 },
  ] }, range, 'cash');
  assert.deepEqual(rows, []);
});
