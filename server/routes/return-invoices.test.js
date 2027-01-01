import test from 'node:test';
import assert from 'node:assert/strict';
import { registerReturnInvoiceRoutes } from './return-invoices.js';
import { PartyAccount, PartyPosting } from '../models/PartyAccount.js';

test('return invoice access is restricted and detail is bound to its account', async t => {
  const handlers = {};
  const app = { get(path, ...chain) { handlers[path] = chain.at(-1); } };
  let filter, sourceFilter;
  const posting = { _id: '0123456789abcdef01234567', accountId: 'abcdef0123456789abcdef01', kind: 'sales_return',
    warehouse: 'KG', date: '2026-12-01', reference: 'INV-1', amountPaise: 10000,
    returnItem: { sourceType: 'sales', sourceId: 'abcdef0123456789abcdef02', lineIndex: 0, sku: 'A', quantity: 1 } };
  t.mock.method(PartyPosting, 'findOne', f => { filter = f; return { lean: async () => posting }; });
  t.mock.method(PartyAccount, 'findById', () => ({ lean: async () => ({ name: 'Customer' }) }));
  const Order = { findOne(f) { sourceFilter = f; return { lean: async () => ({ items: [{ sku: 'A', name: 'Part' }] }) }; } };
  registerReturnInvoiceRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'mongodb', Order });
  const call = async (user, query = {}, type = 'sales') => {
    const res = { code: 200, status(n) { this.code = n; return this; }, set() {}, json(body) { this.body = body; return this; } };
    await handlers['/api/return-invoices/:type/:id']({ user, query, params: { type, id: posting._id } }, res, e => { throw e; });
    return res;
  };
  assert.equal((await call({ role: 'Sales Person' })).code, 403);
  assert.equal((await call({ role: 'Store Manager', warehouse: 'KG', managerPermissions: { accounts: false } })).code, 403);
  assert.equal((await call({ role: 'Store Manager', warehouse: 'KG' }, { warehouse: 'BG' })).code, 403);
  assert.equal((await call({ role: 'Admin' }, {}, 'invalid')).code, 404);
  const result = await call({ role: 'Store Manager', warehouse: 'KG' }, { accountId: posting.accountId });
  assert.equal(result.body.invoice.sourceAvailable, true);
  assert.equal(result.body.invoice.sourceReference, 'INV-1');
  assert.equal(filter.accountId, posting.accountId);
  assert.equal(sourceFilter.customerAccountId, posting.accountId);
});
