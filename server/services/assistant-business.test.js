import test from 'node:test';
import assert from 'node:assert/strict';
import { businessReport, guideReport, localBusinessPlan, localStockPlan, localizeBusinessReport, stockReport, validateBusinessArgs } from './assistant-business.js';
import { answerLanguage, runInventoryAgent } from './inventory-gemini-agent.js';
import { localAssistantPlan, normalizeHindiQuestion } from './inventory-assistant.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

const admin = { role: 'Admin', id: 'admin' };
const seller = { role: 'Sales Person', id: 'seller' };
const args = (area, status = 'all', extra = {}) => ({ area, status, query: '', period: 'all', warehouse: 'ALL', side: 'both', ...extra });
const now = new Date().toISOString();

test('credit reports group linked buyers, respect scope and exclude cancelled sales', async () => {
  const context = { dataSource: 'demo', demoOrders: [
    { id: '1', createdAt: now, createdById: 'seller', status: 'packed', paymentMethod: 'credit', customer: { name: 'A', phone: '9999999999' }, total: 3000, amountPaid: 1000 },
    { id: '2', createdAt: now, createdById: 'seller', status: 'packed', paymentMethod: 'credit', customer: { name: 'A typo', phone: '9999999999' }, total: 500, amountPaid: 0 },
    { id: '3', createdAt: now, createdById: 'other', status: 'packed', paymentMethod: 'credit', customer: { name: 'B' }, total: 900 },
    { id: '4', createdAt: now, createdById: 'seller', status: 'cancelled', paymentMethod: 'credit', customer: { name: 'C' }, total: 10000 },
  ] };
  const report = await businessReport(context, seller, args('credit', 'outstanding'));
  assert.equal(report.rows.length, 1);
  assert.match(report.answer, /2,500/);
  assert.match((await businessReport(context, { role: 'Packer' }, args('credit'))).error, /cannot access/);
  assert.ok((await businessReport(context, { role: 'Store Manager', warehouse: 'SPB' }, args('credit', 'all', { warehouse: 'KG' }))).error);
});

test('purchase reports separate confirmed supplier and customer balances', async () => {
  const context = { dataSource: 'demo', demoPurchases: [
    { number: 'P1', createdAt: now, status: 'received', warehouse: 'SPB', createdById: 'seller', supplier: 'Vendor', customer: 'Buyer', quantity: 2, unitCost: 100, customerSaleTotal: 300, supplierPayments: [{ amountPaise: 5000 }], customerPayments: [{ amountPaise: 10000 }] },
    { number: 'P2', createdAt: now, status: 'pending', warehouse: 'SPB', createdById: 'seller', supplier: 'Vendor', quantity: 1, unitCost: 1000 },
  ] };
  const report = await businessReport(context, admin, args('purchases'));
  assert.match(report.answer, /150/);
  assert.match(report.answer, /200/);
  const outstanding = await businessReport(context, seller, args('purchases', 'outstanding'));
  assert.equal(outstanding.rows.length, 1);
  assert.equal(outstanding.rows[0].label, 'P1');
});

test('stock and workflow planning support English, Hindi and Hinglish', async () => {
  assert.equal(localBusinessPlan('credit buyer due for Vivek last 3 months').period, '90d');
  assert.equal(localBusinessPlan('credit buyer due for Vivek last 3 months').query, 'Vivek');
  assert.equal(localBusinessPlan('How do I record a purchase?').guide, 'purchases');
  assert.equal(localBusinessPlan('hindi', args('credit', 'outstanding')).area, 'credit');
  assert.equal(answerLanguage('mujhe credit buyer ka due batao'), 'hinglish');
  assert.equal(answerLanguage('आज की बिक्री कितनी है'), 'hi');
  assert.equal(answerLanguage('show in English'), 'en');
  assert.equal(localAssistantPlan(normalizeHindiQuestion('आज की बिक्री कितनी है')).period, 'today');
  assert.equal(localAssistantPlan(normalizeHindiQuestion('आज की बिक्री कितनी है')).intent, 'sales');
  assert.deepEqual(localStockPlan('SPB mein kam stock'), { status: 'low', warehouse: 'SPB' });
  assert.match(localizeBusinessReport(guideReport('credit'), 'hi', 'credit').answer, /बकाया/);
  const report = await stockReport({ dataSource: 'demo', demoProductStore: [{ sku: 'A', name: 'Filter', locations: [{ warehouse: 'SPB', qty: 4, reserved: 2 }] }] }, admin, { status: 'low', warehouse: 'SPB' });
  assert.match(report.answer, /1 low-stock/);
  assert.equal(report.rows[0].value, '2 available');
  assert.ok((await stockReport({}, { role: 'Packer' }, { status: 'low', warehouse: 'ALL' })).error);
  assert.equal(validateBusinessArgs(args('credit', 'invented')), null);
});

test('named buyer balances resolve in English and Hinglish', () => {
  for (const question of [
    'How much does Audit Buyer owe?',
    'What is the outstanding balance for Audit Buyer?',
    'Audit Buyer ka due kitna hai',
  ]) {
    const plan = localBusinessPlan(question);
    assert.equal(plan.area, 'credit');
    assert.equal(plan.status, 'outstanding');
    assert.equal(plan.query, 'Audit Buyer');
  }
  assert.equal(localBusinessPlan('Mujhe sabhi buyers ka due batao').query, '');
  assert.equal(localBusinessPlan('Vivek ka due kitna hai').query, 'Vivek');
  assert.equal(localBusinessPlan('विवेक का बकाया कितना है').query, 'विवेक');
  assert.equal(localBusinessPlan('supplier outstanding balance for Vendor').area, 'purchases');
});

test('assistant returns the named buyer balance from authorized records', async () => {
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler;
    registerInventoryAssistantRoutes({ app: { post: (_path, _auth, _limit, fn) => { handler = fn; } },
      requireAuth: () => {}, rateLimit: () => () => {}, dataSource: 'demo', demoOrders: [
        { id: '1', createdAt: now, status: 'packed', paymentMethod: 'credit',
          customer: { name: 'Audit Buyer' }, total: 3000, amountPaid: 500 },
      ] });
    let result;
    const response = { set() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { result = value; return value; } };
    await handler({ user: admin, body: { question: 'How much does Audit Buyer owe?' } }, response, error => { throw error; });
    assert.equal(result.businessPlan.query, 'Audit Buyer');
    assert.equal(result.rows[0].label, 'Audit Buyer');
    assert.match(result.answer, /2,500/);
  } finally {
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = savedKey;
  }
});

test('Gemini uses business tools before answering and receives authorized results', async () => {
  let count = 0;
  const result = await runInventoryAgent({ question: 'Show credit dues', apiKey: 'test', executeTool: async (name, input) => {
    assert.equal(name, 'business_records');
    return { answer: '₹2,500 outstanding', rows: [], businessPlan: input };
  }, fetcher: async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.systemInstruction.parts[0].text, /Hinglish/);
    if (++count === 1) return { ok: true, json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'business_records', args: args('credit', 'outstanding') } }] } }] }) };
    assert.equal(body.contents.at(-1).parts[0].functionResponse.name, 'business_records');
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '₹2,500 remains due.' }] } }] }) };
  } });
  assert.equal(result.source, 'gemini');
  assert.equal(result.reports.length, 1);
});

test('assistant endpoint answers credit follow-ups in Hindi with the AI service disabled', async () => {
  const savedKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler;
    registerInventoryAssistantRoutes({ app: { post: (_path, _auth, _limit, fn) => { handler = fn; } }, requireAuth: () => {},
      rateLimit: () => () => {}, dataSource: 'demo', demoOrders: [{ id: '1', createdAt: now, status: 'packed', paymentMethod: 'credit',
        customer: { name: 'Vivek' }, total: 3000, amountPaid: 500 }] });
    async function ask(body) {
      let result;
      const response = { set() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { result = value; return value; } };
      await handler({ body, user: admin }, response, error => { throw error; });
      return result;
    }
    const first = await ask({ question: 'mujhe credit buyers ka due batao' });
    assert.match(first.answer, /2,500/);
    const followup = await ask({ question: 'in Hindi', previousBusiness: first.businessPlan });
    assert.match(followup.answer, /बकाया/);
    assert.match(followup.answer, /2,500/);
  } finally {
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
  }
});
