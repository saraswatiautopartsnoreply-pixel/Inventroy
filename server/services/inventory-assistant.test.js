import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantScope, assistantTextRegex, assistantWindow, localAssistantPlan, planAssistantQuestion, validateAssistantPlan } from './inventory-assistant.js';
import { assistantPackerPipeline, assistantSalesPipeline, formatTransactions, registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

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
  assert.equal(validateAssistantPlan({ intent: 'sales', period: '500d', product: '' }, 'sales').period, '500d');
  assert.equal(validateAssistantPlan({ intent: 'sales', period: '3651d', product: '' }, 'sales'), null);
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

test('preserves complete salesperson names before sell and in sales history questions', () => {
  for (const question of ['What did Audit Sales Person sell?', 'What items did Vinod Sir sell?', 'What has Vivek Azad sold?']) {
    const plan = localAssistantPlan(question);
    assert.equal(plan.intent, 'items');
    assert.equal(plan.seller, question.includes('Audit') ? 'Audit Sales Person' : question.includes('Vinod') ? 'Vinod Sir' : 'Vivek Azad');
    assert.equal(plan.period, 'all');
    assert.equal(validateAssistantPlan(plan, question)?.seller, plan.seller);
  }
  assert.equal(localAssistantPlan('Vivek Azad sales history').seller, 'Vivek Azad');
  assert.equal(localAssistantPlan('Sales history for Vinod Sir').seller, 'Vinod Sir');
  assert.equal(localAssistantPlan('What did we sell today?').seller, '');
});

test('named item questions query the matching salesperson in the assistant endpoint', async () => {
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler, pipeline, result;
    registerInventoryAssistantRoutes({ app: { post: (_path, _auth, _limit, fn) => { handler = fn; } },
      requireAuth: () => {}, rateLimit: () => () => {}, dataSource: 'mongodb',
      ActivityEvent: { aggregate(value) {
        pipeline = value;
        return { option: async () => [{ _id: 'SKU-1', name: 'Air filter', units: 2, total: 200 }] };
      } } });
    const response = { set() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { result = value; return value; } };
    await handler({ user: { role: 'Admin', id: 'admin' }, body: { question: 'What did Audit Sales Person sell?' } },
      response, error => { throw error; });
    assert.equal(pipeline[0].$match.actorName.$regex, '^Audit Sales Person$');
    assert.equal(result.rows[0].label, 'Air filter');
  } finally {
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = savedKey;
  }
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

test('recognizes packing history in Hinglish and preserves the requested period', () => {
  assert.deepEqual(localAssistantPlan('mujhe sabhi packers ka data do kisne kiya pack kiya tha last 60 days m'),
    { intent: 'packers', period: '60d', product: '', seller: '' });
  assert.equal(localAssistantPlan('packer ka data dena').intent, 'packers');
  assert.equal(localAssistantPlan('Who packed orders in the last 60 days?').intent, 'packers');
  assert.equal(localAssistantPlan('Which orders are waiting for packing?').intent, 'unpacked');
  assert.equal(localAssistantPlan('who packed 0-N5524').intent, 'last_sale');
  const match = assistantPackerPipeline({ warehouse: 'KG' }, assistantWindow('60d'))[0].$match;
  assert.equal(match.type, 'order_packed');
  assert.equal(match.warehouse, 'KG');
  assert.ok(match.occurredAt.$gte);
});

test('resolves named Hindi questions, pronouns and language follow-ups', () => {
  const profile = localAssistantPlan('Vivek Azad hai kon hindi m baato');
  assert.deepEqual(profile, { intent: 'person', period: 'all', product: '', seller: 'Vivek Azad' });
  const history = localAssistantPlan('Vivek Azad ki histroy do');
  assert.equal(history.intent, 'seller_history');
  assert.equal(history.seller, 'Vivek Azad');
  assert.equal(localAssistantPlan('usne kya sell kiya wo bhi baato', history).seller, 'Vivek Azad');
  assert.equal(localAssistantPlan('Abhishek ka sales recode do').intent, 'seller_history');
  assert.deepEqual(localAssistantPlan('mujhe sara data do hindi m', history), history);
  assert.equal(localAssistantPlan('tum ko hu').intent, 'identity');
  assert.equal(localAssistantPlan('mujhe baato kon kab online tha').period, 'all');
});

test('named history returns matching orders and respects warehouse access', async () => {
  let handler;
  const now = new Date();
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
    demoActivityEvents: [
      { type: 'sale_created', actorName: 'Vivek Azad', warehouse: 'KG', orderNumber: 'SO-1', occurredAt: now, total: 118,
        items: [{ sku: 'ABC', name: 'Filter', quantity: 1 }] },
      { type: 'sale_created', actorName: 'Vivek Azad', warehouse: 'BG', orderNumber: 'SO-2', occurredAt: now, total: 200, items: [] },
    ] });
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  const original = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const result = await handler({ user: { role: 'Store Manager', warehouse: 'KG' }, body: { question: 'Vivek Azad ki histroy do' } }, response(), error => { throw error; });
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].label, 'SO-1');
    assert.match(result.rows[0].detail, /ABC/);
    const denied = response();
    await handler({ user: { role: 'Sales Person', name: 'Other', id: 's2' }, body: { question: 'Vivek Azad ki histroy do' } }, denied, error => { throw error; });
    assert.equal(denied.statusCode, 403);
  } finally {
    if (original === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original;
  }
});

test('packer report uses packing events and respects warehouse permissions', async () => {
  let handler;
  const now = new Date();
  const event = { type: 'order_packed', actorId: 'p1', actorName: 'Amit', warehouse: 'KG', orderNumber: 'SO-1',
    occurredAt: now, items: [{ sku: 'ABC', quantity: 2 }] };
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
    demoUserStore: [{ id: 'p3', name: 'Neha', role: 'Packer', warehouse: 'KG' }],
    demoActivityEvents: [event, { ...event, actorId: 'p2', actorName: 'Other', warehouse: 'BG' },
      { ...event, type: 'sale_created', actorName: 'Seller' }] });
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  const question = 'mujhe sabhi packers ka data do kisne kiya pack kiya tha last 60 days m';
  const result = await handler({ user: { role: 'Store Manager', warehouse: 'KG' }, body: { question } }, response(), error => { throw error; });
  assert.equal(result.plan.period, '60d');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].label, 'Amit');
  assert.match(result.rows[0].detail, /2 units.*SO-1.*ABC/);
  assert.equal(result.rows[1].value, '0 orders');
  const denied = response();
  await handler({ user: { role: 'Sales Person' }, body: { question } }, denied, error => { throw error; });
  assert.equal(denied.statusCode, 403);
});
