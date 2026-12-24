import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutCreditMatches, checkoutCreditQuery, groupCreditOrders } from './checkout-credit.js';
import { registerCreditBuyerRoutes } from '../routes/credit-buyers.js';

const order = (customer, total, amountPaid = 0, extra = {}) => ({ customer, total, amountPaid, paymentMethod: 'credit', status: 'packed', ...extra });

test('checkout groups outstanding credit orders and excludes paid, cancelled and unapproved sales', () => {
  const identity = checkoutCreditQuery({ name: '  A Buyer ', phone: '+91 98765 43210' });
  const matches = checkoutCreditMatches([
    order({ name: 'A Buyer', phone: '98765-43210' }, 118, 18, { id: '1' }),
    order({ name: 'A Buyer', phone: '+91 9876543210' }, 200, 0, { id: '2' }),
    order({ name: 'A Buyer', phone: '9876543210' }, 10, 10),
    order({ name: 'A Buyer', phone: '9876543210' }, 500, 0, { status: 'cancelled' }),
    order({ name: 'A Buyer', phone: '9876543210' }, 500, 0, { status: 'pending_approval' }),
    order({ name: 'A Buyer', phone: '9999999999' }, 500, 0, { id: '3' }),
  ], identity);
  assert.deepEqual(matches, [{ buyerOrderId: '1', name: 'A Buyer', phoneEnding: '3210', due: 300, orders: 2, matchedBy: 'identifier' },
    { buyerOrderId: '3', name: 'A Buyer', phoneEnding: '9999', due: 500, orders: 1, matchedBy: 'name' }]);
});

test('phone matches spelling mistakes and explicitly linked orders share a balance', () => {
  const orders = [order({ name: 'Vivek', phone: '9876543210' }, 100, 20, { id: 'a' }),
    order({ name: 'Vivak', phone: '+91 9876543210' }, 50, 0, { id: 'b' }),
    order({ name: 'Vivek', phone: '' }, 30, 0, { id: 'c', creditBuyerId: 'a' })];
  assert.equal(groupCreditOrders(orders).length, 1);
  const matches = checkoutCreditMatches(orders, checkoutCreditQuery({ name: 'Vivek typo', phone: '9876543210' }));
  assert.equal(matches[0].buyerOrderId, 'a');
  assert.equal(matches[0].due, 160);
});

test('name-only matches keep distinct phone identities separate and escape search patterns', () => {
  const identity = checkoutCreditQuery({ name: 'A. Buyer' });
  assert.equal(new RegExp(identity.alternatives[0]['customer.name'].$regex, 'i').test('A1 Buyer'), false);
  const matches = checkoutCreditMatches([order({ name: 'A. Buyer', phone: '9876543210' }, 10),
    order({ name: 'A. Buyer', phone: '9999999999' }, 20)], identity);
  assert.equal(matches.length, 2);
  assert.ok(matches.every(match => match.matchedBy === 'name'));
});

test('checkout lookup follows credit buyer role scope', async () => {
  const handlers = {};
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...chain) => { handlers[method + ' ' + path] = chain.at(-1); }]));
  const orders = [order({ name: 'Buyer' }, 100, 0, { createdById: 's1', warehouse: 'KG' }),
    order({ name: 'Buyer' }, 200, 0, { createdById: 's2', warehouse: 'BG' })];
  registerCreditBuyerRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo', demoOrders: orders });
  const response = { set() {}, status() { return this; }, json(body) { return body; } };
  const result = await handlers['post /api/credit-buyers/checkout-check']({ user: { role: 'Sales Person', id: 's1' }, body: { name: 'Buyer' } }, response, error => { throw error; });
  assert.equal(result.matches[0].due, 100);
});
