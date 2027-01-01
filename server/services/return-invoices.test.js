import test from 'node:test';
import assert from 'node:assert/strict';
import { returnInvoiceNumber, returnInvoiceView, returnKindFor } from './return-invoices.js';
import { partyLedgerRows } from './party-accounts.js';

const posting = { _id: '0123456789abcdef01234567', kind: 'purchase_return', date: '2026-12-31T20:00:00Z',
  accountId: 'party', warehouse: 'KG', reference: 'PUR-123', amountPaise: 250000,
  returnItem: { sourceType: 'purchases', sourceId: 'abcdef0123456789abcdef01', lineIndex: 0, sku: 'A1', quantity: 2 } };

test('return numbers are distinct and stable for new and historical postings', () => {
  assert.equal(returnKindFor('sales'), 'sales_return');
  assert.equal(returnKindFor('invalid'), '');
  assert.equal(returnInvoiceNumber(posting), 'PR-20270101-0123456789ABCDEF01234567');
  assert.equal(returnInvoiceNumber({ ...posting, kind: 'sales_return' }), 'SR-20270101-0123456789ABCDEF01234567');
  assert.equal(returnInvoiceNumber({ ...posting, returnInvoiceNumber: 'PR-EXISTING' }), 'PR-EXISTING');
  assert.notEqual(returnInvoiceNumber(posting), returnInvoiceNumber({ ...posting, _id: '0123456789abcdef01234568' }));
  const row = partyLedgerRows('party', { postings: [posting] })[0];
  assert.equal(row.reference, returnInvoiceNumber(posting));
  assert.deepEqual(row.document, { type: 'posting', id: posting._id });
});

test('return document preserves original reference and recorded amount', () => {
  const view = returnInvoiceView(posting, { name: 'Supplier' }, { items: [{ sku: 'A1', name: 'Oil filter', unit: 'PCS' }] });
  assert.equal(view.sourceReference, 'PUR-123');
  assert.equal(view.sourceId, posting.returnItem.sourceId);
  assert.equal(view.party, 'Supplier');
  assert.equal(view.item.name, 'Oil filter');
  assert.equal(view.item.unitPrice, 1250);
  assert.equal(view.total, 2500);
  assert.equal(returnInvoiceView(posting).item.sku, 'A1');
});
