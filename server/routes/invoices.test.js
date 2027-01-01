import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInvoiceRoutes } from './invoices.js';

test('invoice lists and details respect role, warehouse and confirmation status', async () => {
  const handlers = {};
  const app = { get(path, ...chain) { handlers[path] = chain.at(-1); }, post() {}, patch() {} };
  registerInvoiceRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo',
    demoOrders: [
      { id: 's1', invoiceNumber: 'INV-1', orderNumber: 'SO-1', customer: { name: 'A' }, warehouse: 'KG', createdById: 'u1', status: 'completed', total: 100 },
      { id: 's2', invoiceNumber: 'INV-2', warehouse: 'BG', createdById: 'u2', status: 'completed', total: 200 },
      { id: 's3', invoiceNumber: 'INV-3', warehouse: 'KG', createdById: 'u1', status: 'pending_approval' },
    ], demoPurchases: [
      { id: 'p1', number: 'PUR-1', supplier: 'Supplier', warehouse: 'KG', createdById: 'u1', status: 'received', quantity: 2, unitCost: 25 },
      { id: 'p2', number: 'PUR-2', warehouse: 'BG', status: 'pending' },
    ] });
  const call = async (route, user, params, query = {}) => {
    const res = { code: 200, status(n) { this.code = n; return this; }, set() {}, json(body) { this.body = body; return this; } };
    await handlers[route]({ user, params, query }, res, error => { throw error; });
    return res;
  };
  const manager = { role: 'Store Manager', warehouse: 'KG' };
  const list = await call('/api/invoices/:type', manager, { type: 'sales' });
  assert.deepEqual(list.body.items.map(i => i.reference), ['INV-1']);
  assert.equal((await call('/api/invoices/:type', manager, { type: 'sales' }, { warehouse: 'BG' })).code, 403);
  const detail = await call('/api/invoices/:type/:id', manager, { type: 'purchases', id: 'p1' });
  assert.equal(detail.body.invoice.settlement.supplier.totalPaise, 5000);
  assert.equal((await call('/api/invoices/:type/:id', manager, { type: 'purchases', id: 'p2' })).code, 404);
  const own = await call('/api/invoices/:type', { role: 'Sales Person', id: 'u1' }, { type: 'sales' });
  assert.equal(own.body.count, 1);
  assert.equal((await call('/api/invoices/:type', { role: 'Packer' }, { type: 'sales' })).code, 403);
  const search = await call('/api/invoices/:type', { role: 'Admin' }, { type: 'sales' }, { search: 'INV-2' });
  assert.equal(search.body.items[0].reference, 'INV-2');
});

test('account invoice access is bound to the linked party', async () => {
  const handlers = {};
  const app = { get(path, ...chain) { handlers[path] = chain.at(-1); }, post() {}, patch() {} };
  const accountId = '0123456789abcdef01234567';
  registerInvoiceRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo',
    demoOrders: [{ id: 's1', customerAccountId: accountId, warehouse: 'BG', status: 'completed' },
      { id: 's2', customerAccountId: 'abcdef0123456789abcdef01', warehouse: 'BG', status: 'completed' }],
    demoPurchases: [{ id: 'p1', supplierAccountId: accountId, warehouse: 'BG', status: 'received', quantity: 1, unitCost: 10 }] });
  const call = async (user, type, id, party = accountId) => {
    const res = { code: 200, status(n) { this.code = n; return this; }, set() {}, json(body) { this.body = body; return this; } };
    await handlers['/api/invoices/:type/:id']({ user, params: { type, id }, query: { accountId: party, warehouse: 'BG' } }, res, error => { throw error; });
    return res;
  };
  const manager = { role: 'Store Manager', warehouse: 'KG' };
  assert.equal((await call(manager, 'sales', 's1')).code, 200);
  assert.equal((await call(manager, 'purchases', 'p1')).code, 200);
  assert.equal((await call(manager, 'sales', 's2')).code, 404);
  assert.equal((await call({ role: 'Sales Person', id: 'u1' }, 'sales', 's1')).code, 403);
});

test('invoice issue date edits are scoped and preserve the sale date and audit trail', async () => {
  const handlers = {};
  const app = { get() {}, post() {}, patch(path, ...chain) { handlers[path] = chain.at(-1); } };
  const order = { id: 's1', warehouse: 'KG', status: 'completed', saleDate: '2020-01-01', invoiceIssueDate: '2020-01-01' };
  registerInvoiceRoutes({ app, requireAuth() {}, requireInquiry() {}, dataSource: 'demo', demoOrders: [order] });
  const call = async (user, invoiceIssueDate) => {
    const res = { code: 200, status(n) { this.code = n; return this; }, set() {}, json(body) { this.body = body; return this; } };
    await handlers['/api/invoices/sales/:id/issue-date']({ user, params: { id: 's1' }, body: { invoiceIssueDate } }, res, error => { throw error; });
    return res;
  };
  assert.equal((await call({ role: 'Sales Person' }, '2020-01-02')).code, 403);
  assert.equal((await call({ role: 'Store Manager', warehouse: 'BG' }, '2020-01-02')).code, 404);
  assert.equal((await call({ role: 'Admin' }, '2020-02-30')).code, 400);
  const result = await call({ role: 'Admin', id: 'a1', name: 'Admin' }, '2020-01-02');
  assert.equal(result.body.invoice.invoiceIssueDate, '2020-01-02');
  assert.equal(order.saleDate, '2020-01-01');
  assert.equal(order.invoiceDateChanges[0].previous, '2020-01-01');
});
