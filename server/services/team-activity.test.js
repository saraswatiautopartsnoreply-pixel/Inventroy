import test from 'node:test';
import assert from 'node:assert/strict';
import { localAssistantPlan } from './inventory-assistant.js';
import { formatNewTeamMembers, formatTeamActivity, isNewTeamMemberQuestion, isNewTeamProductFollowup, summarizeDemoTeam, teamActivityWindow, teamEventPipeline, teamSessionPipeline, validateNewTeamPlan } from './team-activity.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';
import { runInventoryAgent } from './inventory-gemini-agent.js';

test('Hinglish plural follow-up uses the new-user sales report and Gemini narration', async () => {
  const question = 'in dono ne jo jo product sell kiye hai mujhe baato';
  assert.equal(isNewTeamProductFollowup(question), true);
  assert.equal(isNewTeamProductFollowup('Rahul ne konsa product sell kiya?'), false);
  const key = process.env.GEMINI_API_KEY, originalFetch = globalThis.fetch;
  let calls = 0, sent;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler;
    const now = Date.now();
    registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
      requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
      demoUserStore: [{ id: 'a', name: 'MANSI 2720', createdAt: new Date(now - 1000) },
        { id: 'b', name: 'Bhavya', createdAt: new Date(now - 86400000) },
        { id: 'c', name: 'Older', createdAt: new Date(now - 20 * 86400000) }],
      demoActivityEvents: ['a', 'b', 'c'].map((actorId, index) => ({ actorId, type: 'sale_created',
        occurredAt: new Date(now - 1000), items: [{ sku: 'SKU' + index, name: 'Product ' + index, quantity: 1, lineTotal: 100 }] })) });
    const ask = body => handler({ user: { role: 'Admin' }, body }, { set() {}, status() { return this; }, json(x) { return x; } }, error => { throw error; });
    const first = await ask({ question: 'mujhe bato kiya koi or new user add hue hai inventory m' });
    process.env.GEMINI_API_KEY = 'test';
    globalThis.fetch = async (_url, options) => {
      calls++;
      sent = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
      return Response.json({ candidates: [{ content: { parts: [{ text: sent.allowedAnswers[0] }] } }] });
    };
    const result = await ask({ question, previousNewTeam: first.newTeamPlan });
    assert.equal(calls, 1);
    assert.equal(result.source, 'gemini');
    assert.deepEqual(result.rows.map(row => row.label).sort(), ['Product 0', 'Product 1']);
    assert.match(sent.report.note, /Selected accounts: 2/);
    assert.doesNotMatch(JSON.stringify(sent), /MANSI|Bhavya|Older/);
  } finally {
    globalThis.fetch = originalFetch;
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});

test('new-user product follow-ups stay within the selected account cohort', async () => {
  for (const question of ['or wo product kiya tha', 'konsa product sell kiya tha', 'What products did they sell?']) {
    assert.equal(isNewTeamProductFollowup(question), true, question);
  }
  assert.equal(isNewTeamProductFollowup('Which products did RK sell?'), false);
  assert.equal(isNewTeamProductFollowup('Top products sold this week'), false);
  assert.equal(validateNewTeamPlan({ period: 'invalid' }), null);
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    let handler;
    const now = Date.now();
    registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
      requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
      demoUserStore: [{ id: 'new', name: 'Bhavya', createdAt: new Date(now - 86400000) },
        { id: 'old', name: 'Other', createdAt: new Date(now - 20 * 86400000) }],
      demoActivityEvents: [
        { actorId: 'new', type: 'sale_created', occurredAt: new Date(now - 1000), items: [{ sku: 'A', name: 'Filter', quantity: 2, lineTotal: 100 }] },
        { actorId: 'old', type: 'sale_created', occurredAt: new Date(now - 1000), items: [{ sku: 'B', name: 'Other product', quantity: 9, lineTotal: 900 }] },
      ] });
    const ask = body => handler({ user: { role: 'Admin' }, body }, { set() {}, status() { return this; }, json(x) { return x; } }, error => { throw error; });
    const first = await ask({ question: 'Any new users and did they make sales?' });
    const next = await ask({ question: 'or wo product kiya tha', previousNewTeam: first.newTeamPlan });
    const again = await ask({ question: 'konsa product sell kiya tha', previousNewTeam: next.newTeamPlan });
    assert.equal(next.rows.length, 1);
    assert.equal(next.rows[0].label, 'Filter');
    assert.match(next.rows[0].detail, /Bhavya/);
    assert.deepEqual(again.rows, next.rows);
    assert.equal((await ask({ question: 'What products did new users sell?' })).rows[0].label, 'Filter');
  } finally {
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});

test('new account questions return recent creations instead of session activity', async () => {
  for (const question of ['mujhe baato kiya koi new user add hua hai kya', 'Which new users joined this week?', 'नए यूज़र कौन हैं?']) {
    assert.equal(isNewTeamMemberQuestion(question), true, question);
  }
  assert.equal(isNewTeamMemberQuestion('Who was active today?'), false);
  let handler;
  const now = Date.now();
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
    demoUserStore: [
      { id: 'new', name: 'Recent', role: 'Sales Person', createdAt: new Date(now - 86400000) },
      { id: 'old', name: 'Older', createdAt: new Date(now - 20 * 86400000) },
    ], demoActivityEvents: [{ actorId: 'new', type: 'sale_created', occurredAt: new Date(now - 1000) }] });
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  const key = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const result = await handler({ user: { role: 'Admin' }, body: { question: 'Any new users and did they make sales?' } }, response(), error => { throw error; });
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].label, 'Recent');
    assert.match(result.rows[0].detail, /1 recorded sale/);
    assert.deepEqual(result.salesSummary, { usersWithSales: 1, totalSales: 1 });
    assert.match(result.answer, /Recorded sales total 1/);
    assert.doesNotMatch(result.rows[0].detail, /session|sign-in/i);
    const denied = response();
    await handler({ user: { role: 'Sales Person' }, body: { question: 'Any new users?' } }, denied, error => { throw error; });
    assert.equal(denied.statusCode, 403);
    assert.equal(formatNewTeamMembers([], [], 'today', false).rows.length, 0);
  } finally {
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});

test('Gemini cannot contradict recorded sales in a new-user summary', async () => {
  const key = process.env.GEMINI_API_KEY, originalFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test';
  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return Response.json({ candidates: [{ content: { parts: [{ text: '1 new user was added, but no sales were recorded.' }] } }] });
  };
  try {
    let handler;
    registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
      requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
      demoUserStore: [{ id: '1', name: 'Private Name', role: 'Admin', createdAt: new Date() }],
      demoActivityEvents: [{ actorId: '1', type: 'sale_created', occurredAt: new Date() }] });
    const response = { set() {}, status() { return this; }, json(body) { return body; } };
    const result = await handler({ user: { role: 'Admin' }, body: { question: 'Any new users and did they make sales?' } }, response, error => { throw error; });
    assert.match(result.answer, /Recorded sales total 1/);
    assert.equal(result.source, 'records');
    assert.doesNotMatch(JSON.stringify(sent), /Private Name/);
    assert.match(JSON.stringify(sent), /Recorded sales total 1/);
  } finally {
    globalThis.fetch = originalFetch;
    if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
  }
});

test('recognizes system activity questions in Hinglish and English', () => {
  for (const question of ['ab yh baato kon kis wakat tak active tha system pe', 'kon kitna active tha system pe sab logo ka data do', 'Who was active today?', 'Show user activity yesterday', 'Who is online?']) {
    assert.equal(localAssistantPlan(question).intent, 'team_activity', question);
  }
  assert.equal(localAssistantPlan('Who was active yesterday?').period, 'yesterday');
  assert.notEqual(localAssistantPlan('Show online sales this week').intent, 'team_activity');
});

test('summarizes sessions and work separately, including users without activity', () => {
  const now = Date.parse('2026-12-23T08:00:00Z');
  const window = teamActivityWindow('today', now);
  const [sessions, events] = summarizeDemoTeam([
    { userId: '1', loginAt: new Date(now - 3600000), lastSeenAt: new Date(now - 30000), sessionExpiresAt: new Date(now + 3600000) },
    { userId: '2', loginAt: new Date(now - 7200000), lastSeenAt: new Date(now - 3600000), endedAt: new Date(now - 3500000) },
  ], [
    { actorId: '1', type: 'sale_created', occurredAt: new Date(now - 60000) },
    { actorId: '1', type: 'part_search', searchCount: 4, occurredAt: new Date(now - 60000) },
    { actorId: '2', type: 'order_packed', occurredAt: new Date(now - 4000000) },
  ], ['1', '2', '3'], window);
  const result = formatTeamActivity([{ id: '1', name: 'A' }, { id: '2', name: 'B' }, { id: '3', name: 'C' }], sessions, events, 'today');
  assert.equal(result.rows[0].value, 'Online now');
  assert.match(result.rows[0].detail, /1 sales.*4 searches/);
  assert.match(result.rows[1].detail, /Last session ended.*1 packed/);
  assert.equal(result.rows[2].value, 'Offline');
  assert.match(result.rows[2].detail, /No session recorded/);
  assert.equal(teamSessionPipeline(['1'], window)[0].$match.userId.$in[0], '1');
  assert.equal(teamEventPipeline(['1'], window)[0].$match.actorId.$in[0], '1');
});

test('team activity is admin only and works without Gemini', async () => {
  let handler;
  registerInventoryAssistantRoutes({ app: { post: (_path, ...handlers) => { handler = handlers.at(-1); } },
    requireAuth() {}, rateLimit: () => () => {}, dataSource: 'demo',
    demoUserStore: [{ id: '1', name: 'Abhishek', role: 'Sales Person', active: true }], demoUserSessions: [], demoActivityEvents: [] });
  const response = () => ({ statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; }, json(body) { return body; } });
  const admin = response();
  const result = await handler({ user: { role: 'Admin' }, body: { question: 'kon kitna active tha system pe sab logo ka data do' } }, admin, error => { throw error; });
  assert.equal(result.rows[0].label, 'Abhishek');
  assert.equal(result.source, 'records');
  const seller = response();
  await handler({ user: { role: 'Sales Person' }, body: { question: 'Who was active today?' } }, seller, error => { throw error; });
  assert.equal(seller.statusCode, 403);
});

test('does not send team activity results back to Gemini', async () => {
  let calls = 0;
  const result = await runInventoryAgent({ question: 'Show session activity', apiKey: 'test',
    fetcher: async () => { calls++; return Response.json({ candidates: [{ content: { role: 'model', parts: [
      { functionCall: { name: 'inventory_report', args: { intent: 'team_activity', period: 'today', product: '', seller: '' } } },
    ] } }] }); },
    executeTool: async () => ({ answer: 'Team activity', rows: [{ label: 'Private' }] }),
  });
  assert.equal(calls, 1);
  assert.equal(result.source, 'records');
});
