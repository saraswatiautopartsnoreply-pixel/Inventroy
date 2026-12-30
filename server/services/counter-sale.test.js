import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSalesRoutes } from '../routes/sales.js';
import { createOrderServices } from './orders.js';
import { canManage, canManageWarehouse, canInquire } from '../middleware/roles.js';
import { productGstRate } from '../../shared/gst.js';

function setup() {
  const handlers = {};
  const app = Object.fromEntries(['get', 'post', 'patch', 'delete', 'put'].map(method => [method, (path, ...chain) => { handlers[`${method} ${path}`] = chain.at(-1); }]));
  const product = { id: 'p1', sku: 'ABC', name: 'Filter', price: 100, gstRate: 18, locations: [{ warehouse: 'KG', rack: 'A', qty: 5, reserved: 0 }] };
  const state = { dataSource: 'demo', demoProductStore: [product], demoOrders: [] };
  const context = { ...state, app, canManage, canManageWarehouse, canInquire,
    requireAuth() {}, requireInquiry() {}, requireManager() {}, requireAdmin() {},
    loadSystemSettings: async () => ({ allowZeroStockSales: false }),
    findProductBySku: async sku => sku === product.sku ? product : null,
    productLabel: item => item.name, money: n => Math.round(n * 100) / 100,
    createOrderNumber: prefix => `${prefix}-1`, normalizeOrder: order => ({ ...order }),
    recordActivityEvent: async () => {}, invalidateSearchCache: async () => {} };
  const orders = createOrderServices({ productGstRate }, state, { recordActivityEvent: context.recordActivityEvent });
  Object.assign(context, { reserveDemoOrder: orders.reserveDemoOrder, consumeDemoStock: orders.consumeDemoStock });
  registerSalesRoutes(context);
  const body = { warehouse: 'KG', customer: { name: 'Buyer' }, items: [{ sku: 'ABC', quantity: 2, unitPrice: 100, noGst: true }] };
  const call = async (user, overrides = {}) => {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await handlers['post /api/orders']({ user, body: { ...body, ...overrides } }, response, error => { throw error; });
    return response;
  };
  return { call, product, state };
}

test('salespeople can request no GST but cannot complete a counter sale', async () => {
  const { call, product } = setup();
  const seller = { id: 's1', name: 'Seller', role: 'Sales Person' };
  assert.equal((await call(seller, { counterSale: true })).statusCode, 403);
  const result = await call(seller);
  assert.equal(result.statusCode, 201);
  assert.equal(result.body.order.status, 'pending_approval');
  assert.equal(result.body.order.taxAmount, 0);
  assert.equal(result.body.order.total, 200);
  assert.equal(result.body.order.items[0].noGst, true);
  assert.equal(product.locations[0].qty, 5);
});

test('counter sales complete without a packer and deduct stock once', async () => {
  const { call, product } = setup();
  const manager = { id: 'm1', name: 'Manager', role: 'Store Manager', warehouse: 'KG' };
  assert.equal((await call({ ...manager, warehouse: 'SPB' }, { counterSale: true })).statusCode, 403);
  const result = await call(manager, { counterSale: true });
  assert.equal(result.statusCode, 201);
  assert.equal(result.body.order.status, 'completed');
  assert.equal(result.body.order.assignedTo, '');
  assert.ok(result.body.order.stockDeductedAt);
  assert.equal(product.locations[0].qty, 3);
  assert.equal(product.locations[0].reserved, 0);
  const admin = { id: 'a1', name: 'Admin', role: 'Admin' };
  assert.equal((await call(admin, { counterSale: true })).body.order.status, 'completed');
  assert.equal(product.locations[0].qty, 1);
});
