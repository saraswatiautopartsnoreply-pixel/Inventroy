import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInventoryRoutes } from './inventory.js';
import { createProductServices } from '../services/inventory/products.js';

test('overview counts and reorder results use the selected warehouse and exclude unassigned locations', async () => {
  const products = [
    { id: '1', sku: 'A', reorderPoint: 5, locations: [{ warehouse: 'KG', qty: 2 }] },
    { id: '2', sku: 'B', reorderPoint: 5, locations: [{ warehouse: 'SPB', qty: 0 }] },
    { id: '3', sku: 'C', reorderPoint: 5, locations: [{ warehouse: 'KG', qty: 20 }] },
    { id: '4', sku: 'D', active: false, locations: [{ warehouse: 'KG', qty: 0 }] },
  ];
  const handlers = new Map();
  const app = { get(path, ...chain) { handlers.set(path, chain.at(-1)); }, post() {} };
  const services = createProductServices({}, {}, {});
  registerInventoryRoutes({ ...services, app, dataSource: 'demo', demoProductStore: products,
    requireAuth() {}, requireInquiry() {}, requireManager() {}, getProductCacheVersion: async () => 'test',
    cachedJson: async (_key, _ttl, load) => ({ value: await load() }) });
  const call = async (path, query = {}) => {
    const response = { json(body) { this.body = body; return this; } };
    await handlers.get(path)({ query }, response, error => { throw error; });
    return response.body;
  };
  const summary = await call('/api/products/summary');
  assert.deepEqual(summary.warehouseLowStock, { KG: 1, SPB: 1, BG: 0, PB: 0 });
  const reorder = await call('/api/products/overview-reorder', { warehouse: 'KG' });
  assert.deepEqual(reorder.items.map(item => item.sku), ['A']);
});
