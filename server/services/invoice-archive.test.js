import test from 'node:test';
import assert from 'node:assert/strict';
import { createInvoiceArchive, invoiceExpiry, invoicePublicOrigin, publicBackblazeInvoiceUrl, readVerifiedInvoice, sweepExpiredInvoiceArchives } from './invoice-archive.js';
import { invoiceSnapshot, renderInvoicePdf } from './invoice-pdf.js';
import { invoiceArchiveFileName } from '../storage/backblaze.js';

test('invoice archive paths respect restricted Backblaze keys', () => {
  assert.equal(invoiceArchiveFileName('abc'), 'invoice-archives/abc/invoice.pdf');
  assert.equal(invoiceArchiveFileName('abc', 'packing-media/', 'INV-123'), 'packing-media/invoice-archives/abc/INV-123.pdf');
  assert.equal(invoiceArchiveFileName('abc', 'invoice-archives/', 'INV/123'), 'invoice-archives/abc/INV_123.pdf');
});

test('public B2 links use the native file URL and reject other hosts', () => {
  assert.equal(publicBackblazeInvoiceUrl('invoice-archives/abc/INV 123.pdf', 'https://f001.backblazeb2.com/file/invoices'),
    'https://f001.backblazeb2.com/file/invoices/invoice-archives/abc/INV%20123.pdf');
  assert.equal(publicBackblazeInvoiceUrl('file.pdf', ''), null);
  assert.throws(() => publicBackblazeInvoiceUrl('file.pdf', 'https://example.com/file/invoices'));
});

test('public invoice QR points directly to the B2 PDF and checks public access', async () => {
  const oldBase = process.env.PUBLIC_INVOICE_B2_BASE_URL;
  const oldFetch = globalThis.fetch;
  process.env.PUBLIC_INVOICE_B2_BASE_URL = 'https://f001.backblazeb2.com/file/invoices';
  let row, target, checked;
  globalThis.fetch = async url => { checked = url; return new Response('%PDF-', { status: 206 }); };
  const Archive = {
    findOne: () => ({ lean: async () => null }),
    async create(value) { row = value; return { _id: 'id', toObject: () => row }; },
    async updateOne() {}, async deleteOne() {},
  };
  try {
    await createInvoiceArchive({ type: 'sales', id: 'id', snapshot: { reference: 'INV-42' }, origin: null, Archive,
      storage: { location: 'invoice-public', configured: () => true, upload: async () => ({ fileId: 'file' }), delete: async () => {} },
      render: async (_snapshot, url) => { target = url; return Buffer.from('%PDF-test'); } });
    assert.equal(target, checked);
    assert.match(target, /^https:\/\/f001\.backblazeb2\.com\/file\/invoices\/invoice-archives\/[A-Za-z0-9_-]+\/INV-42\.pdf$/);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldBase === undefined) delete process.env.PUBLIC_INVOICE_B2_BASE_URL;
    else process.env.PUBLIC_INVOICE_B2_BASE_URL = oldBase;
  }
});

test('PDF embeds fonts for invoice descriptions containing middle dots', async () => {
  const snapshot = invoiceSnapshot('sales', { invoiceNumber: 'INV-TEST', customer: { name: 'Test customer' },
    items: [{ sku: 'TEST', name: 'Filter', brand: 'Brand', category: 'Parts', quantity: 1, unitPrice: 10, lineTotal: 10 }], total: 10 });
  assert.match(snapshot.items[0].detail, /·/);
  const pdf = await renderInvoicePdf(snapshot, 'https://example.com/i/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.includes(Buffer.from('%%EOF')));
});

test('six calendar months clamp to the last day of the destination month', () => {
  assert.equal(invoiceExpiry(new Date('2026-08-31T12:00:00Z')).toISOString(), '2027-02-28T12:00:00.000Z');
});

test('archive uses a trusted public origin and rejects non-HTTPS production origins', () => {
  const req = (origin, host) => ({ get: key => key === 'origin' ? origin : host });
  assert.equal(invoicePublicOrigin(req('https://inventory.example', 'inventory.example'), true, {}), 'https://inventory.example');
  assert.equal(invoicePublicOrigin(req('https://evil.example', 'inventory.example'), true, { RENDER_EXTERNAL_URL: 'https://inventory.example' }), 'https://inventory.example');
  assert.equal(invoicePublicOrigin(req('http://localhost:5173', 'localhost:5173'), true, {}), null);
});

test('stored PDF contains a QR and is reused and integrity checked', async () => {
  const snapshot = invoiceSnapshot('sales', { invoiceNumber: 'INV-1', customer: { name: 'Customer' }, createdAt: new Date(),
    items: [{ sku: 'A', name: 'Filter', quantity: 2, unitPrice: 50, lineTotal: 100 }], subtotal: 100, total: 100 });
  let row, bytes, qrUrl, fileName, uploads = 0;
  const Archive = {
    findOne() { return { lean: async () => row }; },
    async create(value) { row = { ...value, _id: 'id', status: 'building' }; return { ...row, toObject: () => ({ ...row }) }; },
    async updateOne(_filter, update) { Object.assign(row, update.$set); },
    async deleteOne() { row = null; },
  };
  const storage = { configured: () => true, async upload(file) { uploads++; bytes = file.body; fileName = file.fileName; return { fileId: 'b2-id' }; }, async delete() {} };
  const input = { type: 'sales', id: 'id', snapshot, origin: 'https://inventory.example', storage, Archive,
    render: async (document, url) => { qrUrl = url; return renderInvoicePdf(document, url); } };
  const first = await createInvoiceArchive(input);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.equal(first.token.length, 32);
  assert.equal(qrUrl, 'https://inventory.example/i/' + first.token + '/bill.pdf');
  assert.ok(fileName.endsWith('/INV-1.pdf'));
  assert.equal((await createInvoiceArchive(input)).token, first.token);
  assert.equal(uploads, 1);
  assert.deepEqual(await readVerifiedInvoice(first, async () => new Response(bytes)), bytes);
  await assert.rejects(readVerifiedInvoice(first, async () => new Response('corrupt')), /integrity/);
  const direct = await renderInvoicePdf(snapshot, 'https://inventory.example/i/' + first.token);
  assert.ok(direct.length > 1000);
  assert.equal((direct.toString('latin1').match(/\/Type \/Page\b/g) || []).length, 1);
});

test('a changed QR address replaces the stored version without changing the token or expiry', async () => {
  let row, uploads = 0;
  const deleted = [];
  const Archive = {
    findOne() { return { lean: async () => row }; },
    async create(value) { row = { ...value, _id: 'id', status: 'building' }; return { ...row, toObject: () => ({ ...row }) }; },
    findOneAndUpdate() { return { lean: async () => { row.status = 'building'; return row; } }; },
    async updateOne(_filter, update) {
      if (update.$set) Object.assign(row, update.$set);
      if (update.$push) (row.pendingDeletes ||= []).push(update.$push.pendingDeletes);
      if (update.$pull) row.pendingDeletes = row.pendingDeletes.filter(f => f.fileId !== update.$pull.pendingDeletes.fileId);
    },
    async deleteOne() { row = null; },
  };
  const storage = { configured: () => true, async upload() { return { fileId: 'file-' + ++uploads }; },
    async delete(id) { deleted.push(id); } };
  const input = { type: 'sales', id: 'id', snapshot: { reference: 'INV-1' }, storage, Archive,
    render: async (_snapshot, url) => Buffer.from('%PDF-' + url) };
  const first = await createInvoiceArchive({ ...input, origin: 'https://old.example' });
  const second = await createInvoiceArchive({ ...input, origin: 'https://new.example' });
  assert.equal(second.token, first.token);
  assert.equal(+second.expiresAt, +first.expiresAt);
  assert.equal(second.storageFileId, 'file-2');
  assert.deepEqual(deleted, ['file-1']);
  assert.deepEqual(row.pendingDeletes, []);
  assert.equal((await createInvoiceArchive({ ...input, origin: 'https://new.example' })).token, first.token);
  assert.equal(uploads, 2);
});

test('expired archive metadata is removed only after B2 deletion succeeds', async () => {
  const deleted = [];
  const Archive = {
    find() { return { limit() { return { lean: async () => [
      { _id: 'ok', storageFileId: '1', storageFileName: 'a' },
      { _id: 'retry', storageFileId: '2', storageFileName: 'b' },
    ] }; } }; },
    async deleteOne({ _id }) { deleted.push(_id); },
  };
  await sweepExpiredInvoiceArchives({ Archive, deleteFile: async id => { if (id === '2') throw new Error('offline'); } });
  assert.deepEqual(deleted, ['ok']);
});
