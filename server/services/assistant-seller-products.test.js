import test from 'node:test';
import assert from 'node:assert/strict';
import { localAssistantPlan, validateAssistantPlan } from './inventory-assistant.js';
import { assistantSalesPipeline, registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

test('seller and product questions retain the requested period and follow-ups', () => {
  const sales = localAssistantPlan('mujhe last 60 days ki sell ka data do');
  const week = localAssistantPlan('or 7d ka data dena', sales);
  assert.equal(week.intent, 'sales');
  assert.equal(week.period, '7d');
  const sellers = localAssistantPlan('acha in 7d m kis ne kiya sell kiya wo batao', week);
  assert.equal(sellers.intent, 'sellers');
  const breakdown = localAssistantPlan('product ke naam ke sath bato', sellers);
  assert.equal(breakdown.intent, 'seller_products');
  assert.equal(breakdown.period, '7d');
  const direct = localAssistantPlan('konsa product kisne sell kiya woto baato', breakdown);
  assert.equal(direct.intent, 'seller_products');
  assert.equal(direct.period, '7d');
  assert.ok(validateAssistantPlan({ ...direct, period: 'all' }, 'which products did each user sell?'));
  assert.equal(localAssistantPlan('Who sold the most products this week?').intent, 'sellers');
  assert.equal(localAssistantPlan('who sold product OSK 0-N5524 last time?').intent, 'last_sale');
});

test('understands the reported Hinglish follow-up about products sold by those people', () => {
  const previous = { intent: 'sellers', period: '36d', product: '', seller: '' };
  const plan = localAssistantPlan('product kiya kiya sell kre in logo ne', previous);
  assert.deepEqual(plan, { intent: 'seller_products', period: '36d', product: '', seller: '', sellerCohort: true });
  assert.deepEqual(validateAssistantPlan(plan, 'product kiya kiya sell kre in logo ne', previous), plan);
  assert.equal(localAssistantPlan('acha kisne kitna sell kiya or kiya sell kiya wo batao', previous).intent, 'seller_products');
  assert.deepEqual(localAssistantPlan('what products did Vinod Sir sell?', previous),
    { intent: 'items', period: '36d', product: '', seller: 'Vinod Sir' });
  assert.deepEqual(localAssistantPlan('Vinod Sir ne kya kya product sell kiya', previous),
    { intent: 'items', period: '36d', product: '', seller: 'Vinod Sir' });
});

test('follow-up queries products for the ranked sellers within the authorized scope', async () => {
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler;
    const pipelines = [];
    registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
      requireAuth() {}, rateLimit: () => () => {}, dataSource: 'mongodb',
      ActivityEvent: { aggregate(pipeline) {
        pipelines.push(pipeline);
        return { option: async () => pipelines.length === 1 ? [{ _id: 'a', name: 'Vivek' }]
          : [{ _id: { seller: 'a', sku: 'A-1' }, seller: 'Vivek', name: 'Air filter', units: 2, total: 200 }] };
      } } });
    const response = { set() {}, status() { return this; }, json(value) { return value; } };
    const result = await handler({ user: { role: 'Store Manager', warehouse: 'KG' },
      body: { question: 'product kiya kiya sell kre in logo ne', previous: { intent: 'sellers', period: '36d', product: '', seller: '' } } },
    response, error => { throw error; });
    assert.equal(pipelines.length, 2);
    assert.equal(pipelines[0][0].$match.warehouse, 'KG');
    assert.deepEqual(pipelines[1][0].$match.actorId, { $in: ['a'] });
    assert.equal(pipelines[1][0].$match.warehouse, 'KG');
    assert.equal(pipelines[1][0].$match.actorName, undefined);
    assert.equal(result.rows[0].label, 'Air filter');
    assert.match(result.rows[0].detail, /Vivek/);
  } finally {
    if (key !== undefined) process.env.GEMINI_API_KEY = key;
  }
});

test('seller-product aggregation groups by both actor and SKU after applying scope and date', () => {
  const period = { $gte: new Date(0), $lte: new Date() };
  const pipeline = assistantSalesPipeline({ intent: 'seller_products' }, { warehouse: 'KG' }, period);
  assert.equal(pipeline[0].$match.warehouse, 'KG');
  assert.deepEqual(pipeline[0].$match.occurredAt, period);
  assert.equal(pipeline[1].$unwind, '$items');
  assert.equal(pipeline[2].$group._id.sku, '$items.sku');
  assert.deepEqual(pipeline[2].$group._id.seller.$ifNull, ['$actorId', '$actorName']);
});

test('endpoint pairs sellers and products without Gemini and enforces warehouse and date scope', async () => {
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler;
    const now = Date.now();
    const sale = (actorId, actorName, warehouse, daysAgo, quantity) => ({
      type: 'sale_created', actorId, actorName, warehouse, occurredAt: new Date(now - daysAgo * 86400000),
      items: [{ sku: 'A-1', name: 'Air filter', quantity, lineTotal: quantity * 100 }],
    });
    registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
      requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
      demoActivityEvents: [sale('a', 'Vivek', 'KG', 1, 2), sale('b', 'Vinod', 'KG', 2, 1),
        sale('c', 'Other', 'SPB', 1, 4), sale('d', 'Old', 'KG', 20, 5)] });
    const response = { set() {}, status() { return this; }, json(value) { return value; } };
    const result = await handler({ user: { role: 'Store Manager', warehouse: 'KG' },
      body: { question: 'konsa product kisne sell kiya woto baato', previous: { intent: 'sellers', period: '7d', product: '', seller: '' } } },
    response, error => { throw error; });
    assert.equal(result.plan.intent, 'seller_products');
    assert.equal(result.plan.period, '7d');
    assert.equal(result.rows.length, 2);
    assert.ok(result.rows.some(row => /Vivek.*2 units/.test(row.detail)));
    assert.ok(result.rows.some(row => /Vinod.*1 units/.test(row.detail)));
    assert.doesNotMatch(JSON.stringify(result.rows), /Other|Old/);
    const own = await handler({ user: { role: 'Sales Person', id: 'a' },
      body: { question: 'which products did each salesperson sell in the last 7 days?' } }, response, error => { throw error; });
    assert.equal(own.rows.length, 1);
    assert.match(own.rows[0].detail, /Vivek/);
  } finally {
    if (key !== undefined) process.env.GEMINI_API_KEY = key;
  }
});
