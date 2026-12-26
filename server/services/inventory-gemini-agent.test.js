import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFinanceQuestion, cleanAgentAnswer, runInventoryAgent, summarizeInventoryReport, validateAgentReport } from './inventory-gemini-agent.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';

test('finance interpretation uses the question only and rejects invented names', async () => {
  const classify = query => classifyFinanceQuestion({ question: 'Hame RK ko kitni payment deni hai', apiKey: 'test',
    fetcher: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.generationConfig.responseMimeType, 'application/json');
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ kind: 'balance', side: 'payable', query }) }] } }] });
    } });
  assert.deepEqual(await classify('RK'), { kind: 'balance', side: 'payable', query: 'RK' });
  assert.equal(await classify('Invented party'), null);
});

test('Gemini calls a read-only tool and receives its result before answering', async () => {
  let requests = 0;
  const result = await runInventoryAgent({ question: 'Give all salesperson names', apiKey: 'test',
    executeTool: async name => {
      assert.equal(name, 'list_salespeople');
      return { answer: 'Team directory', rows: [{ label: 'Test', detail: '', value: '' }] };
    },
    fetcher: async (_url, options) => {
      requests++;
      const body = JSON.parse(options.body);
      assert.ok(body.tools[0].functionDeclarations.some(tool => tool.name === 'inventory_lookup'));
      if (requests === 1) return Response.json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'list_salespeople', args: {} } }] } }] });
      assert.equal(body.contents.at(-1).parts[0].functionResponse.response.rows[0].label, 'Test');
      return Response.json({ candidates: [{ content: { parts: [{ text: 'Here is the team directory.' }] } }] });
    } });
  assert.equal(result.source, 'gemini');
  assert.equal(result.reports.length, 1);
  assert.equal(requests, 2);
});

test('rejects unsupported tool parameters and handles API failure', async () => {
  assert.equal(validateAgentReport({ intent: 'delete', period: 'today', product: '', seller: '' }), null);
  const result = await runInventoryAgent({ question: 'sales today', apiKey: 'test', fetcher: async () => new Response('', { status: 429 }) });
  assert.equal(result.unavailable, true);
});

test('cleans Markdown markers in plain-text chat answers', () => {
  assert.equal(cleanAgentAnswer('* **SO-123** — `KG`\n- [Order](https://example.com)'), 'SO-123 — KG\nOrder');
  assert.equal(cleanAgentAnswer('Gemini is unavailable.'), 'Saraswati AI is unavailable.');
});

test('narrates authorized records with Gemini and handles provider failure', async () => {
  const report = { answer: 'Team profile', rows: [{ label: 'Vivek Azad', detail: 'Sales Person · KG', value: 'Active account' }] };
  const result = await summarizeInventoryReport({ question: 'Vivek Azad hai kon hindi m baato', report, apiKey: 'test',
    fetcher: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.match(body.systemInstruction.parts[0].text, /Devanagari/);
      assert.match(body.contents[0].parts[0].text, /Vivek Azad/);
      return Response.json({ candidates: [{ content: { parts: [{ text: 'विवेक आज़ाद एक सेल्सपर्सन हैं।' }] } }] });
    } });
  assert.equal(result.source, 'gemini');
  assert.match(result.answer, /सेल्सपर्सन/);
  assert.equal((await summarizeInventoryReport({ question: 'test', report, apiKey: 'test', fetcher: async () => new Response('', { status: 429 }) })).unavailable, true);
});

test('local directory fallback respects admin access and includes people with no sales', async () => {
  let handler;
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
    demoUserStore: [{ name: 'Test Seller', role: 'Sales Person', active: true }] });
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  try {
    const admin = response();
    const result = await handler({ user: { role: 'Admin' }, body: { question: 'give all salesperson name' } }, admin, error => { throw error; });
    assert.equal(result.rows[0].label, 'Test Seller');
    const sales = response();
    await handler({ user: { role: 'Sales Person' }, body: { question: 'give all salesperson name' } }, sales, error => { throw error; });
    assert.equal(sales.statusCode, 403);
  } finally {
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});
