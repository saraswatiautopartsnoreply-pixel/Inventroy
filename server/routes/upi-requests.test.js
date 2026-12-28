import test from 'node:test';
import assert from 'node:assert/strict';
import { registerUpiRequestRoutes } from './upi-requests.js';
import { demoUpiRequests } from '../services/upi-request-store.js';
import { upiSettingsInput, validUpiId } from '../../shared/upi-payment.js';

test('UPI settings validate receiving details', () => {
  assert.equal(validUpiId('business@bank'), true);
  assert.ok(upiSettingsInput({ upiId: 'invalid', payeeName: 'Shop' }).error);
  assert.ok(upiSettingsInput({ upiId: 'shop@bank' }).error);
  assert.equal(upiSettingsInput({ upiId: ' Shop@Bank ', payeeName: ' Shop ' }).value.upiId, 'shop@bank');
});

test('linked UPI requests keep balances unchanged until bank verification', async () => {
  demoUpiRequests.length = 0;
  const routes = new Map();
  const app = { get: (path, ...handlers) => routes.set('GET ' + path, handlers.at(-1)),
    post: (path, ...handlers) => routes.set('POST ' + path, handlers.at(-1)) };
  const order = { id: 'order1', orderNumber: 'SO-1', warehouse: 'SPB', creditSale: true, status: 'completed',
    total: 3000, amountPaid: 0, customer: { name: 'Buyer' } };
  registerUpiRequestRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo', demoOrders: [order],
    loadSystemSettings: async () => ({ upiPayment: { upiId: 'shop@bank', payeeName: 'Shop' } }) });
  const user = { id: 'admin', role: 'Admin', name: 'Admin' };
  const call = async (route, body = {}, id = '', actor = user, query = {}) => {
    let status = 200, data, failure;
    const res = { status(n) { status = n; return this; }, json(value) { data = value; return this; }, set() {} };
    await routes.get(route)({ body, params: { id }, query, user: actor }, res, error => { failure = error; });
    return { status: failure?.status || status, data, failure };
  };
  const created = await call('POST /api/upi-requests', { orderId: 'order1', amount: 2000, description: 'Invoice payment' });
  assert.equal(created.status, 201);
  assert.equal(order.amountPaid, 0);
  assert.match(created.data.request.url, /am=2000.00/);
  assert.match(created.data.request.sharePath, /^\/p\/[A-Za-z0-9_-]{22}$/);
  assert.equal(created.data.request.shareToken, undefined);
  const id = created.data.request.id;
  const originalPath = created.data.request.sharePath;
  delete demoUpiRequests[0].shareToken;
  const shared = await call('POST /api/upi-requests/:id/share', {}, id);
  assert.match(shared.data.request.sharePath, /^\/p\/[A-Za-z0-9_-]{22}$/);
  assert.notEqual(shared.data.request.sharePath, originalPath);
  assert.equal((await call('POST /api/upi-requests/:id/share', {}, id)).data.request.sharePath, shared.data.request.sharePath);
  assert.equal((await call('POST /api/upi-requests/:id/share', {}, id, { id: 'other', role: 'Sales Person' })).status, 404);
  const pending = await call('GET /api/upi-requests', {}, '', user, { orderId: 'order1' });
  assert.equal(pending.data.items[0].id, id);
  assert.equal((await call('GET /api/upi-requests', {}, '', { id: 'other', role: 'Sales Person' }, { orderId: 'order1' })).status, 404);
  assert.equal((await call('POST /api/upi-requests', { orderId: 'order1', amount: 100, description: 'Duplicate' })).status, 409);
  assert.equal((await call('POST /api/upi-requests/:id/verify', { bankReference: 'UTR123456' }, id)).status, 400);
  assert.equal(order.amountPaid, 0);
  assert.equal((await call('POST /api/upi-requests/:id/verify', { bankReference: 'UTR123456', confirmed: true }, id)).status, 200);
  assert.equal(order.amountPaid, 2000);
  assert.equal(order.balanceDue, 1000);
  assert.equal(order.creditPayments[0].method, 'upi');
  assert.equal((await call('POST /api/upi-requests/:id/verify', { bankReference: 'UTR123456', confirmed: true }, id)).status, 409);
  assert.equal(order.amountPaid, 2000);
  assert.equal((await call('POST /api/upi-requests', { orderId: 'order1', amount: 1001, description: 'Too much' })).status, 400);
  const second = await call('POST /api/upi-requests', { orderId: 'order1', amount: 1000, description: 'Remaining balance' });
  assert.equal(second.status, 201);
  assert.equal((await call('POST /api/upi-requests/:id/cancel', {}, second.data.request.id)).status, 200);
  assert.equal(order.amountPaid, 2000);
  assert.equal(order.pendingUpiRequest, '');
  assert.equal((await call('GET /api/upi-requests', {}, '', { id: 'other', role: 'Sales Person' })).data.items.length, 0);
});
