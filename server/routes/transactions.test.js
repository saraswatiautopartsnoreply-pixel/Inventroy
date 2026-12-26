import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { PurchaseEntry } from '../models/PurchaseEntry.js';
import { PaymentLink } from '../models/PaymentLink.js';
import { TransactionNote } from '../models/TransactionNote.js';
import { registerTransactionRoutes } from './transactions.js';
import { registerSystemRoutes } from './system.js';

test('transaction routes with isolated MongoDB', { skip: !process.env.TRANSACTION_TEST_MONGO_URI }, async () => {
  const dbName = 'transaction_test_' + randomUUID().replaceAll('-', '');
  await mongoose.connect(process.env.TRANSACTION_TEST_MONGO_URI, { dbName });
  const app = express();
  app.use(express.json());
  const requireAuth = (req, _res, next) => {
    req.user = req.headers['x-test-role'] === 'manager'
      ? { id: 'manager', name: 'Manager', role: 'Store Manager', warehouse: 'SPB' }
      : { id: 'admin', name: 'Admin', role: 'Admin' };
    next();
  };
  const requireInquiry = (_req, _res, next) => next();
  const context = { app, requireAuth, requireInquiry, requireAdmin: requireInquiry, Order, PurchaseEntry, PaymentLink, TransactionNote, mongoose,
    dataSource: 'mongodb', getIntegrationConfig: async () => ({ razorpay: { keyId: 'test', keySecret: 'test' } }) };
  registerTransactionRoutes(context);
  registerSystemRoutes(context);
  app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = globalThis.fetch;
  let provider = { id: 'plink_test', currency: 'INR', amount: 10000, amount_paid: 0, status: 'created' };
  globalThis.fetch = (url, options) => String(url).startsWith('https://api.razorpay.com/')
    ? Promise.resolve(new Response(JSON.stringify(provider), { status: 200 })) : originalFetch(url, options);
  const call = async (path, body, manager = false) => {
    const response = await originalFetch(origin + path, { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(manager ? { 'x-test-role': 'manager' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  try {
    await TransactionNote.createIndexes();
    const now = new Date();
    const orderId = new mongoose.Types.ObjectId();
    await Order.collection.insertOne({ _id: orderId, orderNumber: 'SO1', invoiceNumber: 'INV1', warehouse: 'SPB',
      customer: { name: 'Buyer' }, total: 100, amountPaid: 0, balanceDue: 100, paymentMethod: 'credit',
      paymentStatus: 'unpaid', creditSale: true, creditPayments: [], status: 'completed', createdAt: now, updatedAt: now,
      paymentLink: { id: 'plink_test', status: 'created', amountPaise: 10000, basePaid: 0, createdAt: now } });
    await Order.collection.insertOne({ orderNumber: 'SO2', invoiceNumber: 'INV2', warehouse: 'KG',
      customer: { name: 'Other' }, total: 200, status: 'completed', createdAt: now });
    const docs = await call('/api/transactions?warehouse=ALL', null, true);
    assert.equal(docs.status, 200);
    assert.equal(docs.body.totals.credit, 10000);
    assert.equal((await call('/api/transactions?warehouse=KG', null, true)).status, 403);
    await PurchaseEntry.collection.insertOne({ number: 'P1', warehouse: 'SPB', status: 'received',
      quantity: 2, unitCost: 20, supplier: 'Vendor', customer: 'Buyer', customerSaleTotal: 60,
      supplierPayments: [{ amountPaise: 1000 }], customerPayments: [{ amountPaise: 2000 }], createdAt: now });
    const balances = await call('/api/transactions/balances', null, true);
    assert.equal(balances.body.totals.receivable, 14000);
    assert.equal(balances.body.totals.payable, 3000);
    const standalone = await PaymentLink.create({ razorpayId: 'plink_legacy', url: 'https://rzp.io/test',
      referenceId: 'PL1', description: 'Legacy', amountPaise: 1000 });
    const assign = '/api/transactions/links/' + standalone._id + '/warehouse';
    assert.equal((await call(assign, { warehouse: 'KG' }, true)).status, 403);
    assert.equal((await call(assign, { warehouse: 'KG' })).status, 200);
    assert.equal((await call(assign, { warehouse: 'SPB' })).status, 409);
    const input = { type: 'credit', account: 'sales', warehouse: 'SPB', amount: 10, reference: 'INV1', reason: 'Return' };
    assert.equal((await call('/api/transactions/notes', { ...input, warehouse: 'KG' }, true)).status, 400);
    const note = await call('/api/transactions/notes', input, true);
    assert.equal(note.status, 201);
    const id = note.body.note._id;
    assert.equal((await call('/api/transactions/notes/' + id + '/reverse', { reason: 'Correction' }, true)).status, 201);
    assert.equal((await call('/api/transactions/notes/' + id + '/reverse', { reason: 'Again' }, true)).status, 409);
    assert.equal((await call('/api/transactions/links', null, true)).body.total, 1);
    provider = { ...provider, status: 'paid', amount_paid: 9000 };
    const rejected = await call('/api/transactions/refresh', { items: [{ type: 'order', id: String(orderId) }] }, true);
    assert.equal(rejected.body.failed, 1);
    assert.equal((await Order.findById(orderId).lean()).amountPaid, 0);
    provider.amount_paid = 10000;
    const verified = await call('/api/transactions/refresh', { items: [{ type: 'order', id: String(orderId) }] }, true);
    assert.equal(verified.body.updated, 1);
    const order = await Order.findById(orderId).lean();
    assert.equal(order.amountPaid, 100);
    assert.equal(order.creditPayments.length, 1);
    assert.equal((await call('/api/transactions/links', null, true)).body.total, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
  }
});
