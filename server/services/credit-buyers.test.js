import test from 'node:test';
import assert from 'node:assert/strict';
import { creditBalance, creditBuyerView, creditPaymentInput, creditScope, indiaDate, paymentLinkAmount, validCreditDate, verifiedLinkPayment } from './credit-buyers.js';
import { registerCreditBuyerRoutes } from '../routes/credit-buyers.js';
import { registerSalesRoutes } from '../routes/sales.js';
import { whatsappNumber } from '../../shared/whatsapp-number.js';

test('partial Razorpay links apply only verified matching amounts and never twice', () => {
  assert.deepEqual(paymentLinkAmount(2000, 3000), { amountPaise: 200000 });
  assert.ok(paymentLinkAmount(3001, 3000).error);
  assert.ok(paymentLinkAmount(1.001, 3000).error);
  const order = { total: 3000, amountPaid: 0, paymentLink: { id: 'plink_1', amountPaise: 200000, basePaid: 0 } };
  const link = { id: 'plink_1', currency: 'INR', amount: 200000, amount_paid: 200000, status: 'paid' };
  assert.equal(verifiedLinkPayment(order, link, 'payment_link.created'), null);
  assert.equal(verifiedLinkPayment(order, { ...link, currency: 'USD' }, 'payment_link.paid'), null);
  assert.equal(verifiedLinkPayment(order, { ...link, amount_paid: 100 }, 'payment_link.paid'), null);
  const verified = verifiedLinkPayment(order, link, 'payment_link.paid');
  assert.equal(verified.amountPaid, 2000);
  assert.equal(verified.balanceDue, 1000);
  assert.equal(verified.paymentStatus, 'partial');
  order.amountPaid = verified.amountPaid;
  assert.equal(verifiedLinkPayment(order, link, 'payment_link.paid'), null);
});

test('formats WhatsApp numbers and exposes only active payment links', () => {
  assert.equal(whatsappNumber('98765 43210'), '919876543210');
  assert.equal(whatsappNumber('+91 98765-43210'), '919876543210');
  assert.equal(whatsappNumber('0044 2079460958'), '442079460958');
  assert.equal(whatsappNumber('call 9876543210'), '');
  assert.equal(whatsappNumber('123'), '');
  const order = { id: '1', total: 100, paymentLink: { status: 'created', url: 'https://rzp.io/i/test' } };
  assert.equal(creditBuyerView(order).paymentLinkUrl, 'https://rzp.io/i/test');
  order.paymentLink.status = 'paid';
  assert.equal(creditBuyerView(order).paymentLinkUrl, '');
});

test('validates dates, money and role scope', () => {
  assert.equal(indiaDate(Date.parse('2026-01-01T20:00:00Z')), '2026-01-02');
  assert.ok(validCreditDate('2028-02-29'));
  assert.equal(validCreditDate('2027-02-29'), false);
  assert.equal(validCreditDate('2026-13-01'), false);
  assert.equal(creditBalance({ total: 118, amountPaid: 18 }), 100);
  assert.ok(creditPaymentInput({ amount: 101, method: 'cash' }, 100).error);
  assert.ok(creditPaymentInput({ amount: 1.001, method: 'cash' }, 100).error);
  assert.ok(creditPaymentInput({ amount: 1, method: 'credit' }, 100).error);
  assert.deepEqual(creditScope({ role: 'Store Manager', warehouse: 'KG' }), { warehouse: 'KG' });
  assert.equal(creditScope({ role: 'Packer', id: 'p1' }), null);
  assert.equal(creditBuyerView({ id: '1', total: 100, amountPaid: 25, creditDueDate: '2026-01-01' }, '2026-01-02').overdue, true);
});

test('credit list and payments include legacy sales and enforce scope', async () => {
  const handlers = {};
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...chain) => { handlers[method + ' ' + path] = chain.at(-1); }]));
  const orders = [
    { id: '1', orderNumber: 'SO-1', customer: { name: 'Buyer A' }, warehouse: 'KG', createdById: 's1', paymentMethod: 'credit',
      status: 'packed', total: 118, amountPaid: 18, creditDueDate: '2020-01-01', createdAt: new Date() },
    { id: '2', orderNumber: 'SO-2', customer: { name: 'Buyer B' }, warehouse: 'BG', createdById: 's2', creditSale: true,
      paymentMethod: 'razorpay', status: 'pending_approval', total: 200, amountPaid: 0, createdAt: new Date() },
    { id: '3', paymentMethod: 'cash', status: 'packed', total: 50, amountPaid: 50 },
  ];
  registerCreditBuyerRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo', demoOrders: orders, normalizeOrder: order => ({ ...order }) });
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  const call = (key, req, res = response()) => handlers[key](req, res, error => { throw error; });
  const admin = { role: 'Admin', id: 'a1', name: 'Admin' };
  const listed = await call('get /api/credit-buyers', { user: admin, query: { filter: 'outstanding' } });
  assert.equal(listed.items.length, 2);
  assert.equal(listed.summary.due, 300);
  const scoped = await call('get /api/credit-buyers', { user: { role: 'Store Manager', warehouse: 'KG' }, query: {} });
  assert.equal(scoped.items.length, 2);
  const manager = { role: 'Store Manager', warehouse: 'KG', id: 'm1', name: 'Manager' };
  const crossWarehouse = await call('patch /api/credit-buyers/:id/due-date', { user: manager, params: { id: '2' }, body: { dueDate: '2027-04-01' } });
  assert.equal(crossWarehouse.buyer.dueDate, '2027-04-01');
  const denied = response();
  await call('post /api/credit-buyers/:id/payments', { user: { role: 'Sales Person', id: 's2' }, params: { id: '1' }, body: { amount: 10, method: 'cash' } }, denied);
  assert.equal(denied.statusCode, 404);
  const pending = response();
  await call('post /api/credit-buyers/:id/payments', { user: admin, params: { id: '2' }, body: { amount: 10, method: 'cash' } }, pending);
  assert.equal(pending.statusCode, 409);
  const partial = await call('post /api/credit-buyers/:id/payments', { user: admin, params: { id: '1' }, body: { amount: 40, method: 'upi', reference: 'TX1' } });
  assert.equal(partial.buyer.balanceDue, 60);
  assert.equal(orders[0].creditPayments[0].receivedByName, 'Admin');
  const paid = await call('post /api/credit-buyers/:id/payments', { user: admin, params: { id: '1' }, body: { amount: 60, method: 'cash' } });
  assert.equal(paid.buyer.paymentStatus, 'paid');
  const due = await call('patch /api/credit-buyers/:id/due-date', { user: admin, params: { id: '2' }, body: { dueDate: '2027-03-01' } });
  assert.equal(due.buyer.dueDate, '2027-03-01');
  const phone = await call('patch /api/credit-buyers/:id/phone', { user: admin, params: { id: '2' }, body: { phone: '98765 43210' } });
  assert.equal(phone.buyer.customer.phone, '+919876543210');
  const phoneDenied = response();
  await call('patch /api/credit-buyers/:id/phone', { user: { role: 'Sales Person', id: 's2' }, params: { id: '1' }, body: { phone: '9876543210' } }, phoneDenied);
  assert.equal(phoneDenied.statusCode, 404);
});

test('a pay-later sale stores buyer details and appears in the credit list', async () => {
  const handlers = {};
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...chain) => { handlers[method + ' ' + path] = chain.at(-1); }]));
  const context = { app, dataSource: 'demo', demoOrders: [], requireAuth() {}, requireInquiry() {}, requireManager() {},
    canManage: () => false, canManageWarehouse: () => false, loadSystemSettings: async () => ({ allowZeroStockSales: true }),
    findProductBySku: async () => ({ id: 'p1', sku: 'ABC', name: 'Filter', brand: 'Test', locations: [], price: 100, gstRate: 18 }),
    productLabel: product => product.name, money: n => Math.round(n * 100) / 100,
    createOrderNumber: prefix => prefix + '-1', normalizeOrder: order => ({ ...order }) };
  registerSalesRoutes(context);
  registerCreditBuyerRoutes(context);
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  const user = { role: 'Sales Person', id: 's1', name: 'Seller' };
  const body = { warehouse: 'KG', customer: { name: 'Buyer A', phone: '123', address: 'Delhi', gstin: 'GST123' },
    items: [{ sku: 'ABC', quantity: 1, unitPrice: 100 }], paymentMethod: 'credit', creditDueDate: '2027-03-01' };
  const fail = error => { throw error; };
  const created = await handlers['post /api/orders']({ user, body }, response(), fail);
  assert.equal(created.order.creditSale, true);
  assert.equal(created.order.creditDueDate, '2027-03-01');
  assert.equal(created.order.amountPaid, 0);
  const list = await handlers['get /api/credit-buyers']({ user, query: {} }, response(), fail);
  assert.equal(list.items[0].customer.name, 'Buyer A');
  assert.equal(list.items[0].customer.gstin, 'GST123');
  assert.equal(list.items[0].balanceDue, 118);
  const invalid = response();
  await handlers['post /api/orders']({ user, body: { ...body, customer: { name: 'Walk-in customer' } } }, invalid, fail);
  assert.equal(invalid.statusCode, 400);
  context.demoOrders[0].status = 'packed';
  const linked = await handlers['post /api/orders']({ user, body: { ...body, customer: { name: 'Buyer typo', gstin: 'GST123' },
    creditBuyerOrderId: created.order.id } }, response(), fail);
  assert.equal(linked.order.customer.name, 'Buyer A');
  assert.equal(linked.order.creditBuyerId, created.order.id);
  context.demoOrders[0].status = 'packed';
  const grouped = await handlers['get /api/credit-buyers/groups']({ user, query: {} }, response(), fail);
  assert.equal(grouped.items.length, 1);
  assert.equal(grouped.items[0].due, 236);
  assert.equal(grouped.items[0].orders.length, 2);
});
