import test from 'node:test';
import assert from 'node:assert/strict';
import { salesWindow } from './sales-window.js';

test('daily sales reset at 11:59 pm IST', () => {
  const before = salesWindow('24h', Date.parse('2026-12-22T18:28:59Z'));
  assert.equal(before.since.toISOString(), '2026-12-21T18:29:00.000Z');
  assert.equal(before.nextResetAt.toISOString(), '2026-12-22T18:29:00.000Z');
  const at = salesWindow('24h', Date.parse('2026-12-22T18:29:00Z'));
  assert.equal(at.since.toISOString(), '2026-12-22T18:29:00.000Z');
  assert.equal(at.nextResetAt.toISOString(), '2026-12-23T18:29:00.000Z');
});

test('longer filters use rolling periods and invalid ranges are rejected', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  assert.equal(now - salesWindow('30d', now).since.getTime(), 30 * 86400000);
  assert.equal(now - salesWindow('90d', now).since.getTime(), 90 * 86400000);
  assert.equal(salesWindow('invalid', now), null);
});
