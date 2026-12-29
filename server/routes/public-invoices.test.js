import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import { registerPublicInvoiceRoutes } from './public-invoices.js';

test('public invoice verifies the stored PDF, downloads it and rejects expired or corrupt files', async () => {
  const bytes = Buffer.from('%PDF-test invoice');
  const token = 'A'.repeat(32);
  const row = { token, reference: '<INV-1>', status: 'ready', expiresAt: new Date(Date.now() + 60000),
    storageFileId: 'file', sha256: createHash('sha256').update(bytes).digest('hex') };
  const Archive = { findOne: () => ({ lean: async () => row }) };
  const app = express();
  app.use(helmet());
  registerPublicInvoiceRoutes({ app, rateLimit: () => (_req, _res, next) => next(),
    downloadInvoiceFile: async () => new Response(bytes) }, Archive);
  app.use((error, _req, res, _next) => res.status(error.status || 500).send(error.message));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/i/' + token;
  try {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Invoice verified/);
    assert.match(html, /&lt;INV-1&gt;/);
    const pdf = await fetch(base + '/bill.pdf');
    assert.match(pdf.headers.get('content-disposition'), /attachment/);
    assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), bytes);
    row.sha256 = 'wrong';
    assert.equal((await fetch(base)).status, 503);
    row.expiresAt = new Date(0);
    assert.equal((await fetch(base + '/bill.pdf')).status, 410);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('an older printed QR resolves to the shared PDF until its own expiry', async () => {
  const bytes = Buffer.from('%PDF-shared');
  const token = 'B'.repeat(32);
  const alias = { canonicalArchiveId: 'canonical', expiresAt: new Date(Date.now() + 60000) };
  const canonical = { status: 'ready', expiresAt: new Date(Date.now() + 120000), storageFileId: 'file',
    reference: 'INV-1', sha256: createHash('sha256').update(bytes).digest('hex') };
  const Archive = { findOne: () => ({ lean: async () => alias }), findById: () => ({ lean: async () => canonical }) };
  const app = express();
  registerPublicInvoiceRoutes({ app, rateLimit: () => (_req, _res, next) => next(), downloadInvoiceFile: async () => new Response(bytes) }, Archive);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/i/' + token + '/bill.pdf';
    assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
    alias.expiresAt = new Date(0);
    assert.equal((await fetch(url)).status, 410);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
