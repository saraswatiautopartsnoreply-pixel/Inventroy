import test from 'node:test';
import assert from 'node:assert/strict';
import { registerFitmentRoutes } from '../routes/fitment.js';

test('photo lookup is independent of AI and shares cached requests', async () => {
  const routes = new Map();
  let calls = 0;
  const noop = () => {};
  const image = { src: 'https://cdn.spareto.com/part.webp' };
  registerFitmentRoutes({
    app: { post: (path, ...handlers) => routes.set(path, handlers.at(-1)) },
    requireAuth: noop, requireInquiry: noop, rateLimit: () => noop,
    dataSource: 'demo', demoProductStore: [{ id: 'p1', brand: 'MEYLE', sku: '012-094-0040/S', category: 'AIR FILTER' }],
    normalizeProduct: value => value, findWooProductImage: async () => null,
    findSparetoProductImage: async () => { calls++; await Promise.resolve(); return image; },
  });
  const handler = routes.get('/api/products/:id/research-image');
  const invoke = async (refresh = false) => {
    const response = { status() { return this; }, json(body) { return body; } };
    return handler({ params: { id: 'p1' }, body: { refresh } }, response, error => { throw error; });
  };
  const [first, second] = await Promise.all([invoke(), invoke()]);
  assert.deepEqual(first.image, image);
  assert.deepEqual(second.image, image);
  assert.equal(calls, 1);
  await invoke(true);
  assert.equal(calls, 2);
});
