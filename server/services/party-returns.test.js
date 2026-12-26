import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applySalesReturnStock, removeReturnStock, returnAmount, returnLines } from './party-returns.js';
import { partyLedgerRows, postingInput } from './party-accounts.js';

test('partial returns allocate the invoice total and prevent excess quantities', () => {
  const source = { total: 100, items: [{ sku: 'A', quantity: 3, lineTotal: 60 }, { sku: 'B', quantity: 2, lineTotal: 40 }] };
  const lines = returnLines(source, 'sales', [{ returnItem: { lineIndex: 0, quantity: 1 } }]);
  assert.equal(lines[0].amountPaise, 6000);
  assert.equal(lines[0].available, 2);
  assert.equal(returnAmount(lines[0], 2), 4000);
  assert.equal(returnAmount(lines[0], 3), 0);
  assert.equal(lines.reduce((n, l) => n + l.amountPaise, 0), 10000);
});
test('stock returns preserve reservations and use the selected warehouse', () => {
  const p = { locations: [{ warehouse: 'KG', rack: 'A', qty: 5, reserved: 3 }, { warehouse: 'BG', rack: '', qty: 8, reserved: 0 }] };
  assert.equal(removeReturnStock(p, 'KG', 3), false);
  assert.equal(removeReturnStock(p, 'KG', 2), true);
  assert.equal(p.locations[0].qty, 3);
  applySalesReturnStock(p, 'KG', 1, 'A');
  assert.equal(p.locations[0].qty, 4);
  assert.equal(p.locations[1].qty, 8);
});
test('cash settlement directions and return postings are explicit', () => {
  const base = { date: '2026-01-01', warehouse: 'KG', amount: 10, reference: 'R1', reason: 'Cash', requestId: randomUUID(), method: 'cash' };
  assert.equal(postingInput({ ...base, kind: 'receipt', side: 'credit' }, {}).method, 'cash');
  assert.equal(postingInput({ ...base, kind: 'payment', side: 'credit' }, {}), null);
  const rows = partyLedgerRows('a', { postings: [{ _id: 'r', date: base.date, warehouse: 'KG', side: 'credit', amountPaise: 1000, kind: 'sales_return' }] });
  assert.equal(rows[0].kind, 'Sales return');
  assert.equal(rows[0].reversibleId, undefined);
});
