
import test from 'node:test';
import assert from 'node:assert/strict';
import { canDeleteType } from './roles.js';
import { accountScope } from '../services/party-accounts.js';
import { creditBuyerScope, creditScope, canAccessPaymentOrder } from '../services/credit-buyers.js';
import { registerAdminDeletionRoutes } from '../routes/admin-deletions.js';

test('manager access covers accounts and credit buyers, with product-only deletion', () => {
  const manager = { role: 'Store Manager', warehouse: 'KG' };
  assert.deepEqual(accountScope(manager), {});
  assert.deepEqual(creditBuyerScope(manager), {});
  assert.deepEqual(creditScope(manager), { warehouse: 'KG' });
  assert.equal(canAccessPaymentOrder(manager, { warehouse: 'BG', paymentMethod: 'credit' }), true);
  assert.equal(canAccessPaymentOrder(manager, { warehouse: 'BG', paymentMethod: 'cash' }), false);
  assert.equal(canAccessPaymentOrder(manager, { warehouse: 'KG', paymentMethod: 'cash' }), true);
  assert.equal(canDeleteType(manager, 'products'), true);
  for (const type of ['parties', 'sales', 'purchases', 'postings', 'links', 'activity']) assert.equal(canDeleteType(manager, type), false);
  assert.equal(canDeleteType({ role: 'Sales Person' }, 'products'), false);
  assert.equal(canDeleteType({ role: 'Admin' }, 'sales'), true);
});

test('deletion preview and confirmation enforce type permissions before handlers', () => {
  const routes = {};
  const app = Object.fromEntries(['get', 'post', 'delete'].map(method => [method, (path, ...chain) => { routes[method + ' ' + path] = chain; }]));
  registerAdminDeletionRoutes({ app, requireAuth() {}, requireAdmin() {}, dataSource: 'demo' });
  for (const key of ['get /api/admin/deletion-preview/:type/:id', 'delete /api/admin/deletions/:type/:id']) {
    const authorize = routes[key][1];
    let passed = false, status;
    const res = { status(code) { status = code; return this; }, json() {} };
    authorize({ user: { role: 'Store Manager' }, params: { type: 'products' } }, res, () => { passed = true; });
    assert.equal(passed, true);
    passed = false;
    authorize({ user: { role: 'Store Manager' }, params: { type: 'sales' } }, res, () => { passed = true; });
    assert.equal(passed, false);
    assert.equal(status, 403);
  }
});
