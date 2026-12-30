import test from 'node:test';
import assert from 'node:assert/strict';
import { isNoGstInvoice } from '../../shared/invoice-tax.js';
import { invoiceSnapshot, renderInvoicePdf } from './invoice-pdf.js';
import { createInvoiceArchive } from './invoice-archive.js';

test('only explicitly No GST bills hide tax details', async () => {
  assert.equal(isNoGstInvoice([]), false);
  assert.equal(isNoGstInvoice([{ noGst: true }, { gstRate: 18 }]), false);
  const snapshot = invoiceSnapshot('sales', { invoiceNumber: 'INV-1', customer: { name: 'Buyer' },
    items: [{ sku: 'A', name: 'Filter', quantity: 1, unitPrice: 100, lineTotal: 100, noGst: true }],
    subtotal: 100, taxAmount: 0, total: 100 });
  assert.equal(isNoGstInvoice(snapshot.items), true);
  const pdf = await renderInvoicePdf(snapshot, 'https://example.com/i/test');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});

test('an existing No GST archive is refreshed once in the same record', async () => {
  let row, uploads = 0;
  const deleted = [];
  const Archive = {
    findOne() { return { lean: async () => row }; },
    async create(value) { row = { ...value, _id: 'id', status: 'building' }; return { ...row, toObject: () => ({ ...row }) }; },
    findOneAndUpdate() { return { lean: async () => { row.status = 'building'; return row; } }; },
    async updateOne(_filter, update) { if (update.$set) Object.assign(row, update.$set); },
  };
  const storage = { configured: () => true, async upload() { return { fileId: 'file-' + ++uploads }; }, async delete(id) { deleted.push(id); } };
  const input = { type: 'sales', id: 'id', snapshot: { reference: 'INV-1', title: 'Sales invoice', items: [{ noGst: true }] },
    origin: 'https://inventory.example', storage, Archive, render: async () => Buffer.from('%PDF-test') };
  const first = await createInvoiceArchive(input);
  row.pdfFormat = 4;
  const refreshed = await createInvoiceArchive(input);
  assert.equal(refreshed.token, first.token);
  assert.equal(refreshed.pdfFormat, 6);
  assert.equal(uploads, 2);
  assert.deepEqual(deleted, ['file-1']);
  await createInvoiceArchive(input);
  assert.equal(uploads, 2);
});
