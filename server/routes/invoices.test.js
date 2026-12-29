import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInvoiceRoutes } from './invoices.js';

test('invoice lists and details respect role, warehouse and confirmation status', async () => {
  const handlers = {};
  const app = { get(path, ...chain) { handlers[path] = chain.at(-1); }, post() {} };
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
