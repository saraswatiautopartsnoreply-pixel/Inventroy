import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouteContext } from './context.js';
import { registerIntegrationRoutes } from './integrations.js';

test('Car Check routes receive the WooCommerce fitment service through the application context', async () => {
  const handlers = new Map();
  const app = {
    get(path, ...chain) { handlers.set(path, chain.at(-1)); },
    post() {},
  };
  const requests = [];
  const services = {
    wooYmmRequest: async (path) => {
      requests.push(path);
      return path.startsWith('options') ? { makes: ['Toyota'] } : { items: [{ product_id: 42 }], total: 1 };
    },
    wooRequest: async () => [{ id: 42 }],
    normalizeWooCatalogProduct: (product) => product,
    requireAuth() {}, requireInquiry() {}, requireAdmin() {},
  };
  registerIntegrationRoutes(createRouteContext({ app, production: false }, services, {}));
  const call = async (path, query) => {
    const response = { json(body) { this.body = body; return this; } };
    await handlers.get(path)({ query }, response, (error) => { throw error; });
    return response.body;
  };
  assert.deepEqual(await call('/api/integrations/woocommerce/fitments/options', {}), { makes: ['Toyota'] });
  const result = await call('/api/integrations/woocommerce/fitments/products', { make: 'Toyota', model: 'Corolla', year: '2020' });
  assert.deepEqual(result.items, [{ id: 42 }]);
  assert.match(requests[0], /^options/);
  assert.match(requests[1], /^products\?/);
});
