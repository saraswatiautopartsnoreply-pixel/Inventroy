import test from 'node:test';
import assert from 'node:assert/strict';
import { deletionPreview } from './deletion-preview.js';
import { createAdminDeletionService } from './admin-deletions.js';

test('sale preview includes customer, line count, quantities, balances and changes its token', () => {
  const row = { invoiceNumber: 'INV-1', customer: { name: 'RK' }, total: 300, amountPaid: 100, balanceDue: 200,
    items: [{ sku: 'A', name: 'Filter', quantity: 2, unitPrice: 100, lineTotal: 200 },
      { sku: 'B', quantity: 1, unitPrice: 100, lineTotal: 100 }] };
  const preview = deletionPreview('sales', row);
  assert.equal(preview.productCount, 2);
  assert.equal(preview.totalQuantity, 3);
  assert.equal(preview.facts.find(f => f.label === 'Customer').value, 'RK');
  assert.equal(preview.facts.find(f => f.label === 'Outstanding').value, 200);
  assert.notEqual(preview.token, deletionPreview('sales', { ...row, amountPaid: 200 }).token);
});
test('payment link preview shows requested and received amounts', () => {
  const preview = deletionPreview('links', { referenceId: 'PL-1', customer: { name: 'Jay' }, amountPaise: 250000,
    amountPaidPaise: 50000, status: 'partially_paid' });
  assert.equal(preview.facts.find(f => f.label === 'Requested amount').value, 2500);
  assert.equal(preview.facts.find(f => f.label === 'Paid on link').value, 500);
  assert.equal(preview.facts.find(f => f.label === 'Customer / party').value, 'Jay');
});
test('purchase preview calculates supplier total and lists payments', () => {
  const preview = deletionPreview('purchases', { number: 'P-1', supplier: 'RK',
    items: [{ sku: 'A', quantity: 3, unitCost: 2500 }], supplierPayments: [{ amountPaise: 750000, method: 'cash' }] });
  assert.equal(preview.facts.find(f => f.label === 'Purchase total').value, 7500);
  assert.equal(preview.payments[0].amount, 7500);
});
test('confirmation requires the current preview token', async () => {
  const row = { _id: '111111111111111111111111', referenceId: 'PL-1', amountPaise: 10000, status: 'paid' };
  const service = createAdminDeletionService({ PaymentLink: { findById: () => ({ lean: async () => row }) },
    mongoose: { isValidObjectId: () => true } });
  const preview = await service.preview('links', row._id);
  row.amountPaise = 20000;
  await assert.rejects(service.confirmDeleteRecord('links', row._id, { previewToken: preview.token }, {}), /preview/);
  await assert.rejects(service.confirmDeleteRecord('links', row._id, {}, {}), /preview/);
});
