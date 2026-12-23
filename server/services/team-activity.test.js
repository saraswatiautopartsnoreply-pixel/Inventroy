import test from 'node:test';
import assert from 'node:assert/strict';
import { localAssistantPlan } from './inventory-assistant.js';
import { formatTeamActivity, summarizeDemoTeam, teamActivityWindow, teamEventPipeline, teamSessionPipeline } from './team-activity.js';
import { registerInventoryAssistantRoutes } from '../routes/inventory-assistant.js';
import { runInventoryAgent } from './inventory-gemini-agent.js';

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
