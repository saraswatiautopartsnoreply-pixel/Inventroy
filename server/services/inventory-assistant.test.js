import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantScope, assistantTextRegex, assistantWindow, localAssistantPlan, planAssistantQuestion, validateAssistantPlan } from './inventory-assistant.js';
import { assistantSalesPipeline, formatTransactions, registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

test('uses India calendar days for today and yesterday', () => {
  const now = Date.parse('2026-12-23T08:00:00Z');
  const yesterday = assistantWindow('yesterday', now);
  assert.equal(yesterday.$gte.toISOString(), '2026-12-21T18:30:00.000Z');
  assert.equal(yesterday.$lt.toISOString(), '2026-12-22T18:30:00.000Z');
  assert.equal(assistantWindow('all', now), null);
});

test('limits information by role and rejects unknown roles', () => {
  assert.deepEqual(assistantScope({ role: 'Admin' }, 'sales'), {});
  assert.deepEqual(assistantScope({ role: 'Store Manager', warehouse: 'KG' }, 'sales'), { warehouse: 'KG' });
  assert.deepEqual(assistantScope({ role: 'Sales Person', id: 's1' }, 'sales'), { actorId: 's1' });
  assert.deepEqual(assistantScope({ role: 'Sales Person', id: 's1' }, 'unpacked'), { createdById: 's1' });
  assert.deepEqual(assistantScope({ role: 'Packer', id: 'p1', warehouse: 'SPB' }, 'unpacked'), { assignedTo: 'p1', warehouse: 'SPB' });
  assert.equal(assistantScope({ role: 'Packer', id: 'p1', warehouse: 'SPB' }, 'sales'), null);
  assert.equal(assistantScope({ role: 'Store Manager' }, 'sales'), null);
});

test('classifies common questions and rejects invented product names', async () => {
  assert.deepEqual(localAssistantPlan('Which orders are waiting for packing?'), { intent: 'unpacked', period: 'all', product: '', seller: '' });
  assert.equal(localAssistantPlan('Which products sold the most?').intent, 'demand');
  assert.equal(localAssistantPlan('Which products are in demand?').intent, 'demand');
  assert.equal(localAssistantPlan('Which salesperson had highest sales this week?').intent, 'sellers');
  const plan = await planAssistantQuestion('sales of 12345 yesterday', { apiKey: '' });
  assert.deepEqual(plan, { intent: 'sales', period: 'yesterday', product: '12345', seller: '' });
  assert.equal(validateAssistantPlan({ intent: 'sales', period: 'today', product: 'invented' }, 'sales today'), null);
  assert.equal(validateAssistantPlan({ intent: 'sales', period: '500d', product: '' }, 'sales'), null);
});

test('uses Gemini only for a bounded plan and falls back on failure', async () => {
  let calls = 0;
  const result = await planAssistantQuestion('How are our sales going?', { apiKey: 'test', fetcher: async (_url, options) => {
    calls++;
    assert.equal(options.headers['x-goog-api-key'], 'test');
    return Response.json({ candidates: [{ content: { parts: [{ text: '{"intent":"sales","period":"today","product":"","seller":""}' }] } }] });
  } });
  assert.equal(calls, 1);
  assert.equal(result.intent, 'sales');
  const fallback = await planAssistantQuestion('How are our sales going?', { apiKey: 'test', fetcher: async () => new Response('', { status: 429 }) });
  assert.equal(fallback.intent, 'sales');
});

test('escapes search text and counts only matching lines', () => {
  assert.ok(new RegExp(assistantTextRegex('A+B[1].').$regex, 'i').test('A+B[1].'));
  const pipeline = assistantSalesPipeline({ intent: 'sales', product: 'A+B' }, { actorId: 's1' }, assistantWindow('today'));
  assert.equal(pipeline[0].$match.actorId, 's1');
  assert.ok(pipeline[0].$match.$or);
  assert.ok(pipeline.some(stage => stage.$unwind === '$items'));
});

test('understands the reported follow-ups, names and longer periods', async () => {
  const ranking = await planAssistantQuestion('Which salesperson had the highest sales this week?', { apiKey: '' });
  const others = await planAssistantQuestion('what about other salespersons', { previous: ranking, apiKey: '' });
  assert.equal(others.intent, 'sellers');
  assert.equal(others.period, '7d');
  const items = await planAssistantQuestion('tell me all item Vinod Sir sold in last 3months', { previous: others, apiKey: '' });
  assert.deepEqual(items, { intent: 'items', period: '90d', product: '', seller: 'Vinod Sir' });
  const sales = await planAssistantQuestion('tell me about our air filters sales histroy last 3 months', { apiKey: '' });
  assert.equal(sales.product, 'air filters');
  assert.equal(sales.period, '90d');
  assert.equal(localAssistantPlan('tell me your name').intent, 'identity');
  assert.equal(localAssistantPlan('tum ho kon').intent, 'identity');
  const follow = localAssistantPlan('what about last month', items);
  assert.equal(follow.seller, 'Vinod Sir');
  assert.equal(follow.period, '30d');
  assert.equal(+assistantWindow('90d', 10000000000).$lte - +assistantWindow('90d', 10000000000).$gte, 90 * 86400000);
});

test('named item reports filter seller and category before grouping', () => {
  const pipeline = assistantSalesPipeline({ intent: 'items', seller: 'Vinod Sir', product: 'air filters' }, { warehouse: 'KG' }, null, ['ABC']);
  assert.equal(pipeline[0].$match.warehouse, 'KG');
  assert.equal(pipeline[0].$match.actorName.$regex, '^Vinod Sir$');
  assert.ok(pipeline[0].$match['items.sku'] === undefined);
  assert.ok(pipeline.some(stage => stage.$group));
  assert.ok(pipeline[0].$match.$or.some(match => match['items.sku']?.$in?.includes('ABC')));
});

test('rejects sales rankings for salespeople before querying the database', async () => {
  let handler;
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'mongodb' });
  const original = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const response = { statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } };
    await handler({ user: { role: 'Sales Person', id: 's1' }, body: { question: 'Which salesperson had highest sales?' } }, response, error => { throw error; });
    assert.equal(response.statusCode, 403);
  } finally {
    if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original;
  }
});

test('recognizes Hinglish price, seller and packer questions for a specific SKU', () => {
  for (const question of [
    'yh product OSK 0-N5524 last time kisne sell kiya tha',
    'es product ki sell price kiya tha or kisne ese sell kiya tha or kisne es pack kiya tha OSK 0-N5524',
  ]) {
    assert.deepEqual(localAssistantPlan(question), { intent: 'last_sale', period: 'all', product: '0-N5524', seller: '' });
  }
  assert.equal(localAssistantPlan('Who sold the most products this week?').intent, 'sellers');
});

test('transaction details use the matching line price and recorded packing identity', () => {
  const event = { orderId: '1', orderNumber: 'SO-1', actorName: 'Vinod', warehouse: 'KG', occurredAt: '2026-12-22T08:00:00Z',
    items: [{ sku: '0-N5524', name: 'OSK 0-N5524', quantity: 2, unitPrice: 100, unit: 'PCS', gstRate: 5 }, { sku: 'OTHER', name: 'Other', quantity: 1, unitPrice: 999 }] };
  const plan = { intent: 'last_sale', product: '0-N5524' };
  const result = formatTransactions([event], [], [{ orderId: '1', actorName: 'Amit' }], plan);
  assert.equal(result.rows.length, 1);
  assert.match(result.rows[0].detail, /Sold by Vinod.*Packed by Amit.*GST 5% added/);
  assert.match(result.rows[0].value, /100/);
  assert.match(formatTransactions([event], [{ orderNumber: 'SO-1', status: 'packing' }], [], plan).rows[0].detail, /Not packed yet/);
  assert.match(formatTransactions([event], [], [], plan).rows[0].detail, /Packed by Not recorded/);
});

test('transaction lookup respects salesperson scope and uses the latest matching sale', async () => {
  let handler;
  const item = { sku: '0-N5524', name: 'OSK 0-N5524', quantity: 1, unitPrice: 100 };
  const event = { type: 'sale_created', orderId: '1', orderNumber: 'SO-1', actorId: 's1', actorName: 'Vinod', occurredAt: '2026-12-22T08:00:00Z', items: [item] };
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
    demoActivityEvents: [event, { ...event, orderId: '2', actorId: 's2', actorName: 'Other', occurredAt: '2026-12-23T08:00:00Z' }],
    demoOrders: [{ orderNumber: 'SO-1', status: 'packed', packedBy: 'Amit' }] });
  const response = { set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } };
  const result = await handler({ user: { role: 'Sales Person', id: 's1' }, body: { question: '0-N5524 last time kisne sell kiya tha' } }, response, error => { throw error; });
  assert.equal(result.source, 'records');
  assert.match(result.rows[0].detail, /Sold by Vinod.*Packed by Amit/);
});
