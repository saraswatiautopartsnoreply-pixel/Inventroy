import test from 'node:test';
import assert from 'node:assert/strict';
import { localPartyBalancePlan, partyBalanceReport, summarizePartyBalances, validatePartyBalancePlan } from './assistant-party-balances.js';

test('recognizes receivables and payables in English and Hinglish', () => {
  assert.deepEqual(localPartyBalancePlan('Who owes us?'), { side: 'receivable', warehouse: 'ALL', query: '' });
  assert.deepEqual(localPartyBalancePlan('How much do we owe RK?'), { side: 'payable', warehouse: 'ALL', query: 'RK' });
  assert.deepEqual(localPartyBalancePlan('RK se kitna lena hai'), { side: 'receivable', warehouse: 'ALL', query: 'RK' });
  assert.equal(localPartyBalancePlan('RK ka due kitna hai').query, 'RK');
  assert.equal(localPartyBalancePlan('What is the balance for RK?').query, 'RK');
  assert.deepEqual(localPartyBalancePlan('Who do we need to pay?'), { side: 'payable', warehouse: 'ALL', query: '' });
  assert.equal(localPartyBalancePlan('hum kis party ko kitna dena hai').query, '');
  assert.deepEqual(localPartyBalancePlan('in Hindi', { side: 'payable', warehouse: 'KG', query: 'RK' }), { side: 'payable', warehouse: 'KG', query: 'RK' });
  assert.equal(localPartyBalancePlan('किस पार्टी से कितना लेना है').query, '');
  assert.equal(localPartyBalancePlan('Which parties owe us and whom do we owe?').side, 'all');
  assert.equal(localPartyBalancePlan('How to record a payment?'), null);
  assert.equal(validatePartyBalancePlan({ side: 'all', warehouse: 'BAD', query: '' }), null);
});

test('balances use the same ledger rules including recorded cash payments', () => {
  const accounts = [{ _id: 'a', name: 'RK', code: 'A' }, { _id: 'b', name: 'Buyer', code: 'B' }];
  const date = '2026-12-26T10:00:00Z';
  const data = { orders: [{ _id: 'o', customerAccountId: 'b', warehouse: 'KG', status: 'completed', createdAt: date, total: 1000, amountPaid: 0 }],
    purchases: [{ _id: 'p', supplierAccountId: 'a', warehouse: 'KG', status: 'received', reviewedAt: date, quantity: 3, unitCost: 2500,
      supplierPayments: [{ amountPaise: 750000, recordedAt: date, method: 'cash' }] }], postings: [], notes: [] };
  assert.deepEqual(summarizePartyBalances(accounts, data, {}, { side: 'all' }).map(b => [b.name, b.net]), [['Buyer', 100000]]);
});

test('denies account reports to unauthorized roles before querying', async () => {
  const result = await partyBalanceReport({}, { role: 'Sales Person' }, { side: 'all', warehouse: 'ALL', query: '' });
  assert.match(result.error, /cannot access/);
});
