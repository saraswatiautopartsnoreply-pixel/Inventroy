import test from 'node:test';
import assert from 'node:assert/strict';
import { localPaymentPlan, localizePaymentReport, paymentReport } from './assistant-payments.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

const admin = { id: 'admin', role: 'Admin' };
const now = new Date().toISOString();
const context = {
  dataSource: 'demo',
  demoOrders: [
    { orderNumber: 'SO-1', warehouse: 'SPB', createdById: 'seller', status: 'packed', customer: { name: 'Vivek' },
      total: 2000, amountPaid: 500, creditPayments: [{ amount: 500, method: 'razorpay', reference: 'plink_1', receivedAt: now, receivedByName: 'Razorpay' }],
      paymentLink: { id: 'plink_1', status: 'partially_paid', amountPaise: 200000, basePaid: 0, createdAt: now } },
    { orderNumber: 'SO-2', warehouse: 'KG', createdById: 'other', status: 'packed', customer: { name: 'Asha' },
      total: 1000, amountPaid: 0, paymentLink: { id: 'plink_2', status: 'created', amountPaise: 100000, createdAt: now } },
    { orderNumber: 'SO-3', warehouse: 'SPB', createdById: 'seller', status: 'cancelled', customer: { name: 'Cancelled' }, amountPaid: 900 },
  ],
  demoPaymentLinks: [
    { razorpayId: 'plink_1', referenceId: 'duplicate', amountPaise: 200000, amountPaidPaise: 50000, status: 'partially_paid', createdById: 'seller' },
    { razorpayId: 'plink_3', referenceId: 'PL-3', customer: { name: 'Meena' }, amountPaise: 30000, amountPaidPaise: 30000, status: 'paid', createdAt: now, createdById: 'other' },
  ],
};

test('payment questions select receipt and link reports in Hinglish and Hindi', () => {
  for (const question of ['kisne kitni payment ki', 'kis ki koi payment aai hai', 'किसने कितनी पेमेंट की']) {
    assert.equal(localPaymentPlan(question).mode, 'received');
  }
  assert.equal(localPaymentPlan('kiya koi payment link gen hui hai kiya').mode, 'links');
  assert.equal(localPaymentPlan('kiya koi payment link ki payment still pending hai or kis ki').mode, 'pending');
  assert.equal(localPaymentPlan('How do I create a payment link?'), null);
  assert.equal(localPaymentPlan('Show payment links for Vivek today').query, 'Vivek');
  assert.equal(localPaymentPlan('how much did Vivek pay').query, 'Vivek');
  assert.equal(localPaymentPlan('विवेक ने कितनी पेमेंट की').query, 'विवेक');
});

test('reports distinguish receipts from links, deduplicate and enforce scope', async () => {
  const plan = mode => ({ mode, period: 'all', warehouse: 'ALL', query: '' });
  const received = await paymentReport(context, admin, plan('received'));
  assert.equal(received.summary.total, 800);
  assert.equal(received.rows.length, 2);
  const pending = await paymentReport(context, admin, plan('pending'));
  assert.equal(pending.rows.length, 2);
  assert.ok(pending.rows.some(row => row.label === 'Vivek' && row.detail.includes('Received')));
  const links = await paymentReport(context, admin, plan('links'));
  assert.equal(links.rows.length, 3);
  const own = await paymentReport(context, { id: 'seller', role: 'Sales Person' }, plan('received'));
  assert.equal(own.summary.total, 500);
  assert.ok((await paymentReport(context, { role: 'Packer' }, plan('received'))).error);
  assert.ok((await paymentReport(context, { role: 'Store Manager', warehouse: 'SPB' }, { ...plan('links'), warehouse: 'KG' })).error);
  assert.match(localizePaymentReport(received, plan('received'), 'hi').answer, /भुगतान/);
  const grouped = await paymentReport({ ...context, demoOrders: [
    ...context.demoOrders,
    { orderNumber: 'SO-4', status: 'packed', customer: { name: 'Vivek' }, amountPaid: 200,
      creditPayments: [{ amount: 200, method: 'cash', receivedAt: now }] },
  ] }, admin, plan('received'));
  assert.equal(grouped.rows.find(row => row.label === 'Vivek').value, '₹700');
  const today = await paymentReport(context, admin, { ...plan('received'), period: 'today' });
  assert.equal(today.summary.total, 500);
});

test('assistant answers payment questions and follow-ups from records without Gemini', async () => {
  let handler;
  registerInventoryAssistantRoutes({ ...context, app: { post: (_path, _auth, _limit, fn) => { handler = fn; } },
    requireAuth() {}, rateLimit: () => () => {} });
  async function ask(body) {
    let result;
    const response = { set() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { result = value; } };
    await handler({ body, user: admin }, response, error => { throw error; });
    return result;
  }
  const first = await ask({ question: 'kisne kitni payment ki' });
  assert.match(first.answer, /800/);
  assert.equal(first.paymentPlan.mode, 'received');
  const follow = await ask({ question: 'in Hindi', previousPayment: first.paymentPlan });
  assert.match(follow.answer, /भुगतान/);
  const pending = await ask({ question: 'kiya koi payment link ki payment still pending hai or kis ki' });
  assert.equal(pending.rows.length, 2);
});
