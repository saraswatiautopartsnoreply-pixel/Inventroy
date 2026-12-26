import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionRequestKey, transactionResultFor, validateTransactionResult } from './transaction-view.js';

const request = { warehouse: 'ALL', start: '2026-12-01', end: '2026-12-31', side: 'all', search: '', page: 1, revision: 0 };
const documents = { items: [], pages: 1, totals: { count: 0, credit: 0, debit: 0, notes: { credit: 0, debit: 0 }, warehouses: {} } };
const balances = { items: [], pages: 1, total: 0, totals: { receivable: 0, payable: 0, warehouses: {} } };
const links = { items: [], pages: 1, total: 0, warehouses: {} };

test('switching tabs never renders the previous tab response before effects run', () => {
  const key = view => transactionRequestKey({ ...request, view });
  const previous = { key: key('balances'), payload: balances };
  assert.equal(transactionResultFor(previous, key('balances')), balances);
  assert.equal(transactionResultFor(previous, key('links')), null);
  assert.equal(transactionResultFor(previous, key('documents')), null);
  assert.equal(transactionResultFor({ key: key('links'), payload: links }, key('cash')), null);
  assert.equal(transactionResultFor(previous, transactionRequestKey({ ...request, view: 'balances', warehouse: 'SPB' })), null);
});

test('validates each response shape and rejects incomplete responses safely', () => {
  for (const [view, payload] of [['documents', documents], ['cash', documents], ['balances', balances], ['links', links]]) {
    assert.equal(validateTransactionResult(view, payload), true);
    assert.equal(validateTransactionResult(view, null), false);
  }
  assert.equal(validateTransactionResult('links', balances), false);
  assert.equal(validateTransactionResult('documents', balances), false);
  assert.equal(validateTransactionResult('links', { ...links, warehouses: null }), false);
});
