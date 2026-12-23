import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { registerSystemRoutes } from '../routes/system.js';

test('partial link creation leaves the balance intact until Razorpay verifies it', async t => {
  const handlers = {};
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...chain) => { handlers[method + ' ' + path] = chain.at(-1); }]));
  const order = { id: '1', orderNumber: 'SO-1', creditSale: true, paymentMethod: 'credit', status: 'accepted',
    total: 3000, amountPaid: 0, balanceDue: 3000, paymentStatus: 'unpaid', customer: { name: 'Buyer' } };
  registerSystemRoutes({ app, dataSource: 'demo', demoOrders: [order], demoPaymentLinks: [], requireAuth() {}, requireInquiry() {},
    requireAdmin() {}, createHmac, getIntegrationConfig: async () => ({ razorpay: { keyId: 'key', keySecret: 'secret', webhookSecret: 'hook' } }),
    normalizeOrder: value => ({ ...value }), timingSafeEqual: (await import('node:crypto')).timingSafeEqual });
  let provider = {};
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      assert.equal(body.amount, 200000);
      provider = { id: 'plink_1', short_url: 'https://rzp.io/i/test', currency: 'INR', amount: body.amount, amount_paid: 0, status: 'created' };
    }
    return { ok: true, json: async () => ({ ...provider }) };
  });
  const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(value) { return value; } });
  const call = (key, req, res = response()) => handlers[key](req, res, error => { throw error; });
  const user = { id: 'a', role: 'Admin' };
  const req = { user, params: { id: '1' }, body: { amount: 2000 } };
  await call('post /api/orders/:id/payment-link', req);
  assert.equal(order.amountPaid, 0);
  assert.equal(order.balanceDue, 3000);
  await call('post /api/orders/:id/payment-link/verify', req);
  assert.equal(order.paymentStatus, 'unpaid');
  provider = { ...provider, status: 'paid', amount_paid: 200000 };
  await call('post /api/orders/:id/payment-link/verify', req);
  assert.equal(order.amountPaid, 2000);
  assert.equal(order.balanceDue, 1000);
  assert.equal(order.paymentStatus, 'partial');
  assert.equal(order.creditPayments.length, 1);
  const body = { event: 'payment_link.paid', payload: { payment_link: { entity: provider } } };
  const rawBody = Buffer.from(JSON.stringify(body));
  const signature = createHmac('sha256', 'hook').update(rawBody).digest('hex');
  await call('post /api/webhooks/razorpay', { body, rawBody, get: () => signature });
  assert.equal(order.creditPayments.length, 1);
  const invalid = response();
  await call('post /api/webhooks/razorpay', { body, rawBody, get: () => 'bad' }, invalid);
  assert.equal(invalid.code, 401);
});
