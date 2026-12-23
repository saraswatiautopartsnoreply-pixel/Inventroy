import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerFitmentRoutes } from '../routes/fitment.js';

test('researches each requested OE independently and caches its own report', async t => {
  const keys = ['LANGSEARCH_API_KEY', 'GEMINI_API_KEY'];
  const previous = keys.map(key => process.env[key]);
  keys.forEach(key => { process.env[key] = 'test-key'; });
  t.after(() => keys.forEach((key, index) => {
    if (previous[index] === undefined) delete process.env[key];
    else process.env[key] = previous[index];
  }));
  const calls = [];
  let failModel = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    if (url.includes('langsearch')) return Response.json({ data: { webPages: { value: [
      { url: 'https://example.com/catalog', name: 'Catalog', text: 'Part application evidence' },
    ] } } });
    if (failModel) throw new Error('Upstream timeout');
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      summary: 'Evidence reviewed', fitments: [{ vehicle: 'Test vehicle', status: 'possible', matchBasis: 'exact-oe', sourceIds: [1] }],
    }) }] } }] });
  });
  const routes = new Map();
  const noop = () => {};
  registerFitmentRoutes({
    app: { post: (path, ...handlers) => routes.set(path, handlers.at(-1)) },
    createHash, requireAuth: noop, requireInquiry: noop, rateLimit: () => noop,
    dataSource: 'demo', demoProductStore: [{ id: 'p1', brand: 'MEYLE', sku: '012-321-0000', oe: ['LX752; LX-752; A 611 094 00 04'], category: 'AIR FILTER' }],
    normalizeProduct: product => product, fitmentResearchCache: new Map(), preferredPartSearchDomains: [],
    prioritizePartSearchSources: sources => sources, findWooProductImage: async () => null, findSparetoProductImage: async () => null,
  });
  const handler = routes.get('/api/products/:id/fitment-research');
  const invoke = async (oe, refresh = false) => {
    const response = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ params: { id: 'p1' }, body: { oe, includeImage: false, refresh } }, response, error => { throw error; });
    return response;
  };
  const first = await invoke('LX752');
  const second = await invoke('A 611 094 00 04');
  assert.deepEqual(first.body.product.oe, ['LX752']);
  assert.deepEqual(second.body.product.oe, ['A 611 094 00 04']);
  assert.equal(calls.length, 6);
  assert.ok(calls.slice(0, 3).every(call => !JSON.stringify(call.body).includes('A 611 094 00 04')));
  assert.ok(calls.slice(3).every(call => !JSON.stringify(call.body).includes('LX752')));
  assert.equal((await invoke('LX752')).body.cached, true);
  assert.equal((await invoke('NOT-ON-PRODUCT')).code, 400);
  assert.equal(calls.length, 6);
  failModel = true;
  assert.equal((await invoke('LX-752')).code, 502);
  failModel = false;
  assert.equal((await invoke('LX-752')).code, 200);
  const beforeRefresh = calls.length;
  assert.equal((await invoke('LX752', true)).body.cached, false);
  assert.equal(calls.length, beforeRefresh + 3);
  assert.ok(calls.slice(beforeRefresh).some(call => call.body.query?.includes('manufacturer catalog')));
});
