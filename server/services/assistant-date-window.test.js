import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantWindow, detectPeriod, isAssistantPeriod, localAssistantPlan, normalizeHindiQuestion, validateAssistantPlan } from './inventory-assistant.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

test('exact day counts survive planning and produce the requested window', () => {
  for (const question of ['mujhe last 39 days ki sell ka data do', 'Sales in the last 39 days', 'पिछले ३९ दिनों की बिक्री बताओ']) {
    const normalized = normalizeHindiQuestion(question);
    assert.equal(detectPeriod(normalized.toLowerCase()), '39d');
    const plan = localAssistantPlan(normalized);
    assert.equal(plan.intent, 'sales');
    assert.equal(validateAssistantPlan(plan, normalized)?.period, '39d');
  }
  const now = Date.parse('2026-12-30T12:00:00Z');
  const window = assistantWindow('39d', now);
  assert.equal(+window.$lte - +window.$gte, 39 * 86400000);
  assert.equal(isAssistantPeriod('3651d'), false);
  assert.equal(isAssistantPeriod('0d'), false);
});

test('sales endpoint queries the exact period and rejects invented Gemini wording', async () => {
  const key = process.env.GEMINI_API_KEY, originalFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test';
  globalThis.fetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: 'Only all history is available.' }] } }] });
  try {
    let handler, pipeline;
    registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
      requireAuth() {}, rateLimit: () => () => {}, dataSource: 'mongodb',
      ActivityEvent: { aggregate(value) { pipeline = value; return { option: async () => [{ orders: 3, units: 5, total: 900 }] }; } } });
    const response = { set() {}, status() { return this; }, json(value) { return value; } };
    const before = Date.now();
    const result = await handler({ user: { role: 'Admin' }, body: { question: 'mujhe last 39 days ki sell ka data do' } }, response, error => { throw error; });
    const window = pipeline[0].$match.occurredAt;
    assert.ok(+window.$gte >= before - 39 * 86400000);
    assert.equal(+window.$lte - +window.$gte, 39 * 86400000);
    assert.equal(result.plan.period, '39d');
    assert.match(result.answer, /39 din.*3 orders.*5 units/);
    assert.equal(result.source, 'records');
    const invalid = await handler({ user: { role: 'Admin' }, body: { question: 'Sales last 9999 days' } }, response, error => { throw error; });
    assert.match(invalid.answer, /between 1 and 3650/);
  } finally {
    globalThis.fetch = originalFetch;
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});
