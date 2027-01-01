import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTransferPlan, canActAt, planTransfer, receiptInput, transferableQuantity, transferInput } from './stock-transfers.js';
import { registerStockTransferRoutes } from '../routes/stock-transfers.js';

const manager = warehouse => ({ id: warehouse, name: warehouse + ' manager', role: 'Store Manager', warehouse });
const admin = { id: 'admin', name: 'Admin', role: 'Admin' };
const product = (id = 'p1') => ({ id, sku: id.toUpperCase(), brand: 'Test', active: true, unit: 'PCS', locations: [
  { warehouse: 'KG', rack: 'A', qty: 5, reserved: 2 },
  { warehouse: 'KG', rack: 'B', qty: 4, reserved: 0 },
  { warehouse: 'KG', rack: 'BACKORDER', qty: -1, reserved: 0 },
  { warehouse: 'SPB', rack: 'C', qty: 2, reserved: 0 },
] });

test('source is bound to manager and invalid transfers are rejected', () => {
  const body = { source: 'BG', destination: 'SPB', items: [{ productId: 'p1', quantity: 2 }] };
  assert.equal(transferInput(body, manager('KG')).source, 'KG');
  assert.equal(transferInput(body, admin).source, 'BG');
  assert.throws(() => transferInput(body, { role: 'Sales Person' }), { status: 403 });
  assert.throws(() => transferInput({ ...body, destination: 'KG' }, manager('KG')), { status: 400 });
  assert.throws(() => transferInput({ ...body, items: [...body.items, ...body.items] }, admin), { status: 400 });
  assert.throws(() => transferInput({ ...body, items: [{ productId: 'p1', quantity: 0.5 }] }, admin), { status: 400 });
  assert.equal(canActAt(manager('KG'), 'SPB'), false);
});

test('moves only unreserved physical stock, preserving quantities and rack allocations', () => {
  const p = product();
  assert.equal(transferableQuantity(p, 'KG'), 6);
  assert.throws(() => planTransfer(p, 'KG', 'SPB', 7), { status: 409 });
  const plan = planTransfer(p, 'KG', 'SPB', 5, 'c');
  assert.deepEqual(plan.allocations.map(({ rack, quantity }) => ({ rack, quantity })), [{ rack: 'A', quantity: 3 }, { rack: 'B', quantity: 2 }]);
  applyTransferPlan(p, plan, 5);
  assert.equal(p.locations[0].qty, 2);
  assert.equal(p.locations[0].reserved, 2);
  assert.equal(p.locations[1].qty, 2);
  assert.equal(p.locations[3].qty, 7);
  assert.throws(() => receiptInput({ items: [{ productId: 'p1' }] }, { verifiedProductIds: [] }), { status: 400 });
  assert.deepEqual(receiptInput({ items: [{ productId: 'p1' }] }, { verifiedProductIds: ['p1'], racks: { p1: 'a-1' } }), ['A-1']);
  assert.throws(() => receiptInput({ items: [{ productId: 'p1' }] }, { verifiedProductIds: ['p1'], racks: { p1: 'BACKORDER' } }), { status: 400 });
});

function harness() {
  const handlers = new Map(), products = [product(), product('p2')];
  let invalidations = 0;
  const app = Object.fromEntries(['get', 'post'].map(method => [method, (path, ...middleware) => handlers.set(method + path, middleware.at(-1))]));
  registerStockTransferRoutes({ app, requireAuth() {}, requireManager() {}, dataSource: 'demo',
    demoProductStore: products, invalidateSearchCache: async () => { invalidations++; } });
  async function request(method, path, user, body = {}, params = {}, query = {}) {
    const result = { status: 200 };
    const response = { status(code) { result.status = code; return this; }, set() { return this; }, json(data) { result.data = data; return this; } };
    await handlers.get(method + path)({ user, body, params, query }, response, error => { result.status = error.status || 500; result.error = error.message; });
    return result;
  }
  return { request, products, invalidations: () => invalidations };
}

test('destination verifies all lines before stock moves and cannot receive twice', async () => {
  const h = harness();
  const created = await h.request('post', '/api/stock-transfers', manager('KG'), {
    source: 'BG', destination: 'SPB', items: [{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 3 }],
  });
  assert.equal(created.status, 201);
  const id = created.data.transfer.id, path = '/api/stock-transfers/:id/review';
  assert.equal(created.data.transfer.source, 'KG');
  assert.equal(h.products[0].locations[0].qty, 5);
  const review = (user, body) => h.request('post', path, user, body, { id });
  assert.equal((await review(manager('KG'), { action: 'receive', verifiedProductIds: ['p1', 'p2'] })).status, 403);
  assert.equal((await review(manager('SPB'), { action: 'receive', verifiedProductIds: ['p1'] })).status, 400);
  const received = await review(manager('SPB'), { action: 'receive', verifiedProductIds: ['p1', 'p2'], racks: { p1: 'D' } });
  assert.equal(received.data.transfer.status, 'received');
  assert.equal(h.products[0].locations[0].qty, 3);
  assert.equal(h.products[0].locations.find(l => l.warehouse === 'SPB' && l.rack === 'D').qty, 2);
  assert.equal(h.products[1].locations.find(l => l.warehouse === 'SPB' && l.rack === '').qty, 3);
  assert.equal((await review(manager('SPB'), { action: 'receive', verifiedProductIds: ['p1', 'p2'] })).status, 409);
  assert.equal(h.invalidations(), 1);
  const list = await h.request('get', '/api/stock-transfers', manager('BG'));
  assert.equal(list.data.total, 0);
});

test('changed availability leaves all lines untouched and rejection does not move stock', async () => {
  const h = harness();
  const created = await h.request('post', '/api/stock-transfers', manager('KG'), {
    destination: 'SPB', items: [{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 3 }],
  });
  const id = created.data.transfer.id, path = '/api/stock-transfers/:id/review';
  h.products[1].locations[0].qty = 2;
  h.products[1].locations[1].qty = 0;
  const result = await h.request('post', path, manager('SPB'), { action: 'receive', verifiedProductIds: ['p1', 'p2'] }, { id });
  assert.equal(result.status, 409);
  assert.equal(h.products[0].locations[0].qty, 5);
  const rejected = await h.request('post', path, manager('SPB'), { action: 'reject', note: 'Quantity mismatch' }, { id });
  assert.equal(rejected.data.transfer.status, 'rejected');
  assert.equal(h.invalidations(), 0);
});
