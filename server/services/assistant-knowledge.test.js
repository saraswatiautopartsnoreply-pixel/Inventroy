import test from 'node:test';
import assert from 'node:assert/strict';
import { isMultiReportQuestion, localGuideTopic, localStockLookup, extraGuides } from './assistant-knowledge.js';
import { assistantTransactionReport, localTransactionPlan, localizeTransactionReport, validateTransactionPlan } from './assistant-transactions.js';
import { guideReport, localizeBusinessReport } from './assistant-business.js';
import { answerLanguage } from './inventory-gemini-agent.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

test('workflow guides cover new screens in English, Hindi and Hinglish', () => {
  for (const [question, topic] of [
    ['How do I review credit notes?', 'transactions'],
    ['Sticker labels kaise print karein?', 'labels'],
    ['VIN Decoder कैसे इस्तेमाल करें?', 'vin'],
    ['Where is the import page?', 'imports'],
    ['How do I use the cart?', 'cart'],
    ['How can I use the assistant?', 'assistant'],
  ]) {
    assert.equal(localGuideTopic(question), topic);
    assert.ok(extraGuides[topic]);
    assert.notEqual(localizeBusinessReport(guideReport(topic), 'hi', topic).answer, extraGuides[topic]);
    assert.notEqual(localizeBusinessReport(guideReport(topic), 'hinglish', topic).answer, extraGuides[topic]);
  }
  assert.equal(localGuideTopic('Show credit notes in KG'), null);
});

test('stock routing keeps sales and fitment questions separate', () => {
  assert.deepEqual(localStockLookup('How much stock of 0-N5524 in SPB?'), { query: '0-N5524', warehouse: 'SPB' });
  assert.deepEqual(localStockLookup('How many air filters are in stock?'), { query: 'air filters', warehouse: 'ALL' });
  assert.equal(localStockLookup('Who sold 0-N5524 and how much stock?'), null);
  assert.equal(localStockLookup('Fitment for 0-N5524 available?'), null);
  const stock = localStockLookup('Stock of 0-N5524 in SPB');
  assert.deepEqual(localStockLookup('and in KG?', stock), { query: '0-N5524', warehouse: 'KG' });
  assert.deepEqual(localStockLookup('in Hindi', stock), stock);
});

test('combined questions use multiple reports while single sale details remain local', () => {
  assert.equal(isMultiReportQuestion('Show stock and sales for 0-N5524'), true);
  assert.equal(isMultiReportQuestion('Who sold and packed 0-N5524?'), false);
  assert.equal(isMultiReportQuestion('Who sold 0-N5524 and at what price?'), false);
  assert.equal(isMultiReportQuestion('How do I check stock and sales?'), false);
});

test('transaction plans distinguish note type from accounting side and preserve follow-ups', () => {
  const plan = localTransactionPlan('Show credit notes in KG last 30 days');
  assert.equal(plan.noteType, 'credit');
  assert.equal(plan.side, 'all');
  assert.equal(plan.warehouse, 'KG');
  assert.equal(plan.period, '30d');
  assert.equal(localTransactionPlan('and last 90 days', plan).period, '90d');
  assert.equal(localTransactionPlan('in Hindi', plan).noteType, 'credit');
  assert.equal(localTransactionPlan('Who sold this product in the last transaction?'), null);
  assert.equal(localTransactionPlan('Show pending payment links'), null);
  assert.equal(validateTransactionPlan({ ...plan, warehouse: 'OTHER' }), null);
});

test('transaction reports enforce permissions and read notes by type across accounting sides', async () => {
  const now = new Date();
  const model = rows => ({ find: filter => {
    const selected = rows.filter(row => !filter.warehouse || row.warehouse === filter.warehouse);
    const chain = { sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; },
      select() { return this; }, lean: async () => filter.reversesId ? [] : selected };
    return chain;
  } });
  const context = { Order: model([]), PurchaseEntry: model([]), TransactionNote: model([
    { _id: '1', type: 'credit', account: 'sales', amountPaise: 10000, warehouse: 'KG', number: 'CN-1', createdAt: now },
    { _id: '2', type: 'credit', account: 'purchases', amountPaise: 20000, warehouse: 'KG', number: 'CN-2', createdAt: now },
    { _id: '3', type: 'debit', account: 'sales', amountPaise: 30000, warehouse: 'KG', number: 'DN-3', createdAt: now },
    { _id: '4', type: 'credit', account: 'sales', amountPaise: 50000, warehouse: 'SPB', number: 'CN-4', createdAt: now },
  ]) };
  const plan = localTransactionPlan('Show credit notes in KG today');
  assert.ok((await assistantTransactionReport(context, { role: 'Sales Person' }, plan)).error);
  assert.ok((await assistantTransactionReport(context, { role: 'Store Manager', warehouse: 'SPB' }, plan)).error);
  const report = await assistantTransactionReport(context, { role: 'Store Manager', warehouse: 'KG' }, plan);
  assert.equal(report.rows.length, 2);
  assert.deepEqual(report.rows.map(r => r.label).sort(), ['CN-1', 'CN-2']);
  assert.match(localizeTransactionReport(report, answerLanguage('हिंदी में बताओ')).answer, /प्रविष्टियाँ/);
});

test('assistant combines authorized tool results for a multi-topic question', async () => {
  const savedFetch = globalThis.fetch, savedKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async () => {
    const parts = ++calls === 1 ? [
      { functionCall: { name: 'inventory_lookup', args: { query: '0-N5524', warehouse: 'ALL' } } },
      { functionCall: { name: 'business_records', args: { area: 'orders', status: 'all', query: '0-N5524',
        period: 'all', warehouse: 'ALL', side: 'both' } } },
    ] : [{ text: 'Here are the matching stock and order records.' }];
    return { ok: true, json: async () => ({ candidates: [{ content: { role: 'model', parts } }] }) };
  };
  try {
    let handler, result;
    registerInventoryAssistantRoutes({ app: { post: (_p, _a, _l, fn) => { handler = fn; } },
      requireAuth() {}, rateLimit: () => () => {}, canInquire: () => true, dataSource: 'demo',
      demoProductStore: [{ sku: '0-N5524', name: 'Filter', locations: [{ warehouse: 'KG', qty: 5, reserved: 2 }] }],
      demoOrders: [{ orderNumber: 'SO-1', warehouse: 'KG', status: 'packed', items: [{ sku: '0-N5524' }] }] });
    const response = { set() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { result = value; } };
    await handler({ user: { role: 'Admin', id: 'admin' }, body: { question: 'Show stock and orders for 0-N5524' } }, response, error => { throw error; });
    // This question must invoke both tools and retain their separate result rows.
    assert.equal(result.source, 'gemini');
    assert.equal(result.reports.length, 2);
    assert.match(result.reports[0].rows[0].value, /KG 3/);
    assert.equal(result.reports[1].rows[0].label, 'SO-1');
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = savedKey;
  }
});
