import test from 'node:test';
import assert from 'node:assert/strict';
import { explicitPartyQuery, verifiedFinanceNarration } from './assistant-party-query.js';
import { localPartyBalancePlan } from './assistant-party-balances.js';
import { localPaymentPlan } from './assistant-payments.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

test('payment due questions preserve party and direction across languages', () => {
  for (const question of ['Hame RK ko kitni payment deni hai total bato', 'RK ko kitni payment deni hai', 'हमें आरके को कितनी पेमेंट देनी है', 'How much do we need to pay RK?', 'How much should we pay RK?', 'Hame RK ko payment karni hai']) {
    assert.equal(localPartyBalancePlan(question).side, 'payable');
    assert.equal(localPartyBalancePlan(question).query, question.includes('आरके') ? 'आरके' : 'RK');
  }
  assert.equal(localPartyBalancePlan('Hame RK se kitni payment leni hai').side, 'receivable');
  assert.deepEqual(localPartyBalancePlan('RK payment pending'), { side: 'all', warehouse: 'ALL', query: 'RK' });
  assert.equal(localPartyBalancePlan('RK ne kitni payment ki'), null);
  assert.equal(localPaymentPlan('RK ne kitni payment ki').query, 'RK');
  assert.equal(explicitPartyQuery('Show payment links for RK today'), 'RK');
});

test('financial narration cannot change the amount or direction', () => {
  const report = { answer: 'Humein RK ko ₹25,300.00 dena hai.' };
  const plan = { side: 'payable' };
  assert.ok(verifiedFinanceNarration(report, { answer: 'We owe RK ₹25,300.' }, plan));
  assert.equal(verifiedFinanceNarration(report, { answer: 'We owe RK ₹35,300.' }, plan), null);
  assert.equal(verifiedFinanceNarration(report, { answer: 'RK owes us ₹25,300.' }, plan), null);
});

test('assistant routes a named payable and correction to the linked ledger only', async () => {
  const query = rows => ({ select() { return this; }, limit() { return this; }, maxTimeMS() { return this; }, async lean() { return rows; } });
  let accountFilter, purchaseFilter, handler;
  const postings = [];
  const context = { dataSource: 'mongodb',
    PartyAccount: { find(filter) { accountFilter = filter; return query([{ _id: 'rk', name: 'RK', code: 'ACC-RK' }]); } },
    Order: { find: () => query([]) },
    PurchaseEntry: { find(filter) { purchaseFilter = filter; return query([{ _id: 'p', supplierAccountId: 'rk', warehouse: 'SPB', status: 'received', createdAt: '2026-12-26T10:00:00Z', quantity: 1, unitCost: 7500,
      supplierPayments: [{ amountPaise: 200000, recordedAt: '2026-12-26T11:00:00Z', method: 'cash' }] }]); } },
    PartyPosting: { find: () => query(postings) }, TransactionNote: { find: () => query([]) },
    app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } }, requireAuth() {}, rateLimit: () => () => {} };
  registerInventoryAssistantRoutes(context);
  const key = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY;
  try {
    async function ask(body) {
      let result;
      const response = { set() {}, status(code) { assert.equal(code, 200); return this; }, json(value) { result = value; } };
      await handler({ body, user: { role: 'Admin' } }, response, error => { throw error; });
      return result;
    }
    const result = await ask({ question: 'Hame RK ko kitni payment deni hai total bato' });
    assert.equal(result.partyBalancePlan.query, 'RK');
    assert.equal(result.partyBalancePlan.side, 'payable');
    assert.match(result.answer, /5,500/);
    assert.equal(accountFilter.$or[0].nameKey.$regex, 'RK');
    assert.deepEqual(purchaseFilter.$or[0].supplierAccountId.$in, ['rk']);
    const corrected = await ask({ question: 'nahi party ki baato', history: [{ role: 'user', text: 'Hame RK ko kitni payment deni hai total bato' }] });
    assert.equal(corrected.partyBalancePlan.query, 'RK');
    const paid = await ask({ question: 'Humne RK ko kitni payment ki' });
    assert.match(paid.answer, /2,000/);
    assert.equal(paid.partyPaymentPlan.query, 'RK');
    const translated = await ask({ question: 'in Hindi', previousPartyPayment: paid.partyPaymentPlan });
    assert.match(translated.answer, /2,000/);
    postings.push({ _id: 'r', accountId: 'rk', warehouse: 'SPB', kind: 'receipt', side: 'credit', amountPaise: 125000, date: '2026-12-26T12:00:00Z' });
    const received = await ask({ question: 'RK ne kitni payment ki' });
    assert.match(received.answer, /1,250/);
    assert.equal(received.partyPaymentPlan.direction, 'in');
    const vague = await ask({ question: 'party payment' });
    assert.equal(vague.rows.length, 0);
  } finally {
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});
