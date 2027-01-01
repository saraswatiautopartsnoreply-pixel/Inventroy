import test from 'node:test';
import assert from 'node:assert/strict';
import { PartyAccount } from '../models/PartyAccount.js';
import { accountInput } from './party-accounts.js';
import { checkoutCreditMatches, checkoutCreditQuery } from './checkout-credit.js';
import { registerCreditBuyerRoutes } from '../routes/credit-buyers.js';
import { assertCreditCapacity, assertDemoCreditCapacity, checkCreditCapacity, creditExposurePaise, parseCreditLimit } from './credit-limits.js';

const sale = (total, extra = {}) => ({ id: 'root', customer: { name: 'Buyer' }, paymentMethod: 'credit',
  status: 'completed', total, amountPaid: 0, ...extra });

test('credit limits use paise, preserve zero and distinguish an unlimited account', () => {
  assert.deepEqual(parseCreditLimit(''), { paise: null });
  assert.deepEqual(parseCreditLimit('0'), { paise: 0 });
  assert.deepEqual(parseCreditLimit('123.45'), { paise: 12345 });
  for (const value of ['-1', '1.234', 'abc', true, '10000000001']) assert.ok(parseCreditLimit(value).error);
  assert.equal(accountInput({ name: 'Buyer', type: 'customer', creditLimit: '120.50' }).value.creditLimitPaise, 12050);
  assert.ok(!Object.hasOwn(accountInput({ name: 'Buyer', type: 'customer' }).value, 'creditLimitPaise'));
});

test('exposure includes pending credit requests and excludes cancelled and payment links', () => {
  const orders = [sale(60, { amountPaid: 10 }), sale(20, { status: 'pending_approval' }),
    sale(80, { status: 'cancelled' }), sale(30, { paymentLinkPreference: 'upi' })];
  assert.equal(creditExposurePaise(orders), 7000);
  assert.equal(checkCreditCapacity(10000, orders, 3000), null);
  assert.deepEqual(checkCreditCapacity(10000, orders, 3001), { limitPaise: 10000, usedPaise: 7000, availablePaise: 3000 });
  assert.ok(checkCreditCapacity(0, [], 1));
  assert.equal(checkCreditCapacity(null, orders, 999999), null);
});

test('linked credit sales lock the account before checking combined exposure', async t => {
  const accountId = 'abcdef0123456789abcdef01', session = {};
  let locked = false, queried = false;
  t.mock.method(PartyAccount, 'findOneAndUpdate', (filter, update, options) => {
    assert.equal(filter._id, accountId); assert.equal(options.session, session);
    assert.equal(update.$inc.creditVersion, 1); locked = true;
    return { lean: async () => ({ creditLimitPaise: 10000 }) };
  });
  const query = { select() { return this; }, maxTimeMS() { return this; }, session(s) { assert.equal(s, session); return this; },
    async lean() { queried = true; assert.ok(locked); return [sale(60, { customerAccountId: accountId }),
      sale(20, { id: 'second', customerAccountId: accountId, status: 'pending_approval' })]; } };
  const Order = { find() { return query; } };
  await assert.rejects(assertCreditCapacity(sale(30, { customerAccountId: accountId }), { Order, session }), /Credit limit exceeded/);
  assert.ok(queried);
  await assertCreditCapacity(sale(20, { customerAccountId: accountId }), { Order, session });
});

test('legacy buyer limits apply after payment and cannot be bypassed by unlinking', () => {
  const orders = [sale(100, { amountPaid: 100, creditLimitPaise: 5000 })];
  assert.doesNotThrow(() => assertDemoCreditCapacity(sale(50, { creditBuyerId: 'root' }), orders));
  assert.throws(() => assertDemoCreditCapacity(sale(51, { creditBuyerId: 'root' }), orders), /Credit limit exceeded/);
  assert.throws(() => assertDemoCreditCapacity(sale(1), orders), /Select the existing credit buyer/);
  const matches = checkoutCreditMatches(orders, checkoutCreditQuery({ name: 'Buyer' }));
  assert.equal(matches[0].buyerOrderId, 'root');
  assert.equal(matches[0].due, 0);
});

test('only managers can change a legacy buyer limit', async () => {
  const handlers = {};
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...chain) => { handlers[method + path] = chain.at(-1); }]));
  const orders = [sale(100)];
  registerCreditBuyerRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo', demoOrders: orders });
  const call = async role => {
    const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
    await handlers['patch/api/credit-buyers/groups/:id/limit']({ user: { role, id: 's' }, params: { id: 'root' }, body: { creditLimit: '25' } },
      res, error => { throw error; });
    return res;
  };
  assert.equal((await call('Sales Person')).code, 403);
  assert.equal((await call('Store Manager')).body.creditLimitPaise, 2500);
  assert.equal(orders[0].creditLimitPaise, 2500);
});
