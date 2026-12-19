import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { cleanOeNumbers, registerOeLookupRoutes } from '../routes/oe-lookup.js';

test('OE values retain formatting while deduplicating equivalent numbers', () => {
  assert.deepEqual(cleanOeNumbers(['003 094 58 04', '0030945804', '', 'MAHLE', 'A-123']), ['003 094 58 04', 'A-123']);
});

test('production uses the browser workflow without starting a server browser', async () => {
  const previous = process.env.NODE_ENV;
  const previousLookup = process.env.SPARETO_SERVER_LOOKUP;
  process.env.NODE_ENV = 'production';
  delete process.env.SPARETO_SERVER_LOOKUP;
  const app = express();
  const middleware = (req, _res, next) => { req.user = { id: 'manager' }; next(); };
  registerOeLookupRoutes({
    app, Product: { findById: () => ({ lean: async () => ({ _id: 'product1', sku: 'LX-61', brand: 'MAHLE' }) }) },
    mongoose: { isValidObjectId: () => true }, dataSource: 'mongodb', requireAuth: middleware, requireManager: middleware,
  }, { lookup: async () => { throw new Error('Server browser should not start'); } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/products/product1/oe-lookup`, { method: 'POST' });
    assert.equal((await response.json()).mode, 'browser');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    if (previousLookup === undefined) delete process.env.SPARETO_SERVER_LOOKUP; else process.env.SPARETO_SERVER_LOOKUP = previousLookup;
  }
});

test('lookup approval adds only previewed numbers to the selected product', async () => {
  const product = { _id: 'product1', sku: 'LX-61', brand: 'MAHLE', oe: ['OLD-123'] };
  let invalidated = false;
  const Product = {
    findById: (id) => ({ lean: async () => id === product._id ? { ...product } : null }),
    findOneAndUpdate: async (filter, update) => {
      assert.equal(filter._id, product._id);
      product.oe.push(...update.$addToSet.oe.$each);
      product.oeSources = update.$push?.oeSources;
      return product;
    },
  };
  const app = express();
  app.use(express.json());
  const middleware = (req, _res, next) => { req.user = { id: 'manager' }; next(); };
  registerOeLookupRoutes({
    app, Product, mongoose: { isValidObjectId: () => true }, dataSource: 'mongodb',
    requireAuth: middleware, requireManager: middleware, normalizeProduct: (value) => value,
    productSearchTerms: () => [], invalidateSearchCache: async () => { invalidated = true; },
  }, { lookup: async () => ({ status: 'matched', title: 'MAHLE LX-61', url: 'https://spareto.com/products/mahle/lx-61', oe: ['OLD-123', 'NEW 456'] }) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/products/product1`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const preview = await (await post('/oe-lookup', {})).json();
    assert.equal(preview.numbers[0].exists, true);
    assert.deepEqual(product.oe, ['OLD-123']);
    const response = await post('/oe-lookup/approve', { token: preview.token, numbers: ['NEW 456', 'INJECT-999'] });
    assert.equal(response.status, 200);
    assert.deepEqual(product.oe, ['OLD-123', 'NEW 456']);
    assert.deepEqual(product.oeSources.numbers, ['NEW 456']);
    assert.equal(invalidated, true);
    assert.equal((await post('/oe-lookup/approve', { token: preview.token, numbers: ['NEW 456'] })).status, 409);
    assert.equal((await post('/oe-lookup/manual-preview', { url: 'https://example.com/products/lx-61', numbers: ['MANUAL 789'], confirmed: true })).status, 400);
    assert.equal((await post('/oe-lookup/manual-preview', { url: 'https://spareto.com/products/mahle/lx-61', numbers: ['MANUAL 789'], confirmed: false })).status, 400);
    const manual = await (await post('/oe-lookup/manual-preview', { url: 'https://spareto.com/products/mahle/lx-61', numbers: ['MANUAL 789'], confirmed: true })).json();
    assert.equal((await post('/oe-lookup/approve', { token: manual.token, numbers: ['MANUAL 789'] })).status, 200);
    assert.equal(product.oeSources.method, 'manual');
    assert.equal((await post('/oe-lookup/browser-preview', { url: 'https://spareto.com/products/other/lx-61', title: 'OTHER LX-61', numbers: ['BROWSER 123'] })).status, 400);
    const browser = await (await post('/oe-lookup/browser-preview', { url: 'https://spareto.com/products/mahle/lx-61', title: 'MAHLE LX-61', numbers: ['BROWSER 123'] })).json();
    assert.equal((await post('/oe-lookup/approve', { token: browser.token, numbers: ['BROWSER 123'] })).status, 200);
    assert.equal(product.oeSources.method, 'browser');
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
