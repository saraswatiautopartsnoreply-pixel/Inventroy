import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accountDate, accountInput, accountScope, exactNamePattern, indiaDate, ledgerRange, partyLedgerRows, postingInput, summarizeLedger, supportsParty } from './party-accounts.js';

test('party validation, exact matching and role scope', () => {
  assert.equal(accountInput({ name: '  A  & B  ', type: 'both', gstin: '07abcde1234f1z5' }).value.nameKey, 'a & b');
  assert.ok(accountInput({ name: 'A', type: 'customer', gstin: 'invalid' }).error);
  assert.ok(exactNamePattern('A (India) + Co').test(' a  (India) + co '));
  assert.ok(!exactNamePattern('A (India) + Co').test('A India Co'));
  assert.ok(supportsParty({ type: 'both', active: true }, 'supplier'));
  assert.ok(!supportsParty({ type: 'customer', active: false }, 'customer'));
  assert.deepEqual(accountScope({ role: 'Store Manager', warehouse: 'KG' }), { warehouse: 'KG' });
  assert.equal(accountScope({ role: 'Sales Person', warehouse: 'KG' }), null);
});

test('India dates and posting validation', () => {
  assert.equal(indiaDate(Date.parse('2026-03-31T20:00:00Z')), '2026-04-01');
  assert.equal(ledgerRange({}, Date.parse('2026-03-31T20:00:00Z')).from, '2026-04-01');
  assert.equal(accountDate('2026-02-30'), null);
  assert.equal(ledgerRange({ from: '2026-05-02', to: '2026-05-01' }), null);
  const body = { date: '2025-04-01', warehouse: 'KG', side: 'debit', kind: 'opening', amount: '12.34', reference: 'OP-1', reason: 'Opening', requestId: randomUUID() };
  assert.equal(postingInput(body, {}).amountPaise, 1234);
  assert.equal(postingInput({ ...body, amount: '12.345' }, {}), null);
  assert.equal(postingInput(body, { warehouse: 'BG' }), null);
});

test('party ledger tracks invoices, partial receipts, supplier payments and notes once', () => {
  const date = '2026-05-01T10:00:00Z';
  const rows = partyLedgerRows('party', {
    orders: [{ _id: 'o', customerAccountId: 'party', warehouse: 'KG', status: 'accepted', createdAt: date, total: 118, amountPaid: 50,
      paymentMethod: 'credit', creditPayments: [{ amount: 30, receivedAt: date }] },
      { _id: 'pending', customerAccountId: 'party', warehouse: 'KG', status: 'pending_approval', createdAt: date, total: 900 }],
    purchases: [{ _id: 'p', supplierAccountId: 'party', warehouse: 'KG', status: 'received', reviewedAt: date, items: [{ unitCost: 10, quantity: 2 }],
      supplierPayments: [{ amountPaise: 500, recordedAt: date }] }],
    notes: [{ _id: 'n', partyAccountId: 'party', type: 'credit', account: 'sales', amountPaise: 100, warehouse: 'KG', createdAt: date }],
    postings: [{ _id: 'op', date: '2026-04-01T00:00:00Z', warehouse: 'KG', side: 'debit', amountPaise: 1000, kind: 'opening' }],
  }, { warehouse: 'KG' });
  const summary = summarizeLedger(rows, ledgerRange({ from: '2026-05-01', to: '2026-05-31' }), 1, 2);
  assert.equal(summary.openingPaise, 1000);
  assert.equal(summary.debitPaise, 12300);
  assert.equal(summary.creditPaise, 7100);
  assert.equal(summary.closingPaise, 6200);
  assert.equal(summary.total, 6);
  assert.equal(summary.pages, 3);
  assert.equal(summary.items.length, 2);
  assert.deepEqual(rows.find(row => row.kind === 'Sales invoice').document, { type: 'sales', id: 'o' });
  assert.deepEqual(rows.find(row => row.kind === 'Receipt').document, { type: 'sales', id: 'o' });
  assert.deepEqual(rows.find(row => row.kind === 'Purchase').document, { type: 'purchases', id: 'p' });
  assert.deepEqual(rows.find(row => row.kind === 'Credit note').document, { type: 'note', id: 'n' });
  assert.deepEqual(rows.find(row => row.kind === 'Opening balance').document, { type: 'posting', id: 'op' });
  assert.equal(partyLedgerRows('party', { orders: [{ customerAccountId: 'party', warehouse: 'BG', status: 'accepted', createdAt: date, total: 5 }] }, { warehouse: 'KG' }).length, 0);
});

test('reversed adjustments cannot be reversed again', () => {
  const postings = [{ _id: 'first', date: '2026-05-01', warehouse: 'KG', side: 'debit', amountPaise: 100, kind: 'adjustment' },
    { _id: 'second', date: '2026-05-02', warehouse: 'KG', side: 'credit', amountPaise: 100, kind: 'reversal', reversesId: 'first' }];
  const rows = partyLedgerRows('party', { postings });
  assert.ok(rows.every(row => !row.reversibleId));
});

test('a recorded cash purchase payment clears its payable in the party ledger', () => {
  const date = '2026-12-26T10:00:00Z';
  const purchase = { _id: 'p', supplierAccountId: 'party', warehouse: 'SPB', status: 'received',
    reviewedAt: date, quantity: 3, unitCost: 2500, supplierMethod: 'cash', supplierPayments: [] };
  const range = ledgerRange({ from: '2026-12-01', to: '2026-12-31' });
  let rows = partyLedgerRows('party', { purchases: [purchase] });
  assert.equal(summarizeLedger(rows, range).closingPaise, -750000);
  assert.equal(rows[0].paymentUnrecorded, 'cash');
  purchase.supplierPayments.push({ amountPaise: 750000, method: 'cash', recordedAt: date });
  rows = partyLedgerRows('party', { purchases: [purchase] });
  assert.equal(summarizeLedger(rows, range).closingPaise, 0);
  assert.equal(rows.find(row => row.kind === 'Payment').side, 'debit');
  assert.equal(rows.find(row => row.kind === 'Purchase').paymentUnrecorded, undefined);
});
