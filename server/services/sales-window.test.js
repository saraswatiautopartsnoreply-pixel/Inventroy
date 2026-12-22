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

test('historical presets use rolling 1, 7 and 180 day periods', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  for (const days of [1, 7, 180]) {
    const window = salesWindow(`${days}d`, now);
    assert.equal(now - window.since.getTime(), days * 86400000);
    assert.equal(window.until.getTime(), now);
  }
});

test('custom dates include the full last day in India time', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const window = salesWindow('custom', now, { from: '2026-06-01', to: '2026-06-30' });
  assert.equal(window.since.toISOString(), '2026-05-31T18:30:00.000Z');
  assert.equal(window.until.toISOString(), '2026-06-30T18:29:59.999Z');
  assert.equal(salesWindow('custom', now, { from: '2026-02-30', to: '2026-06-30' }), null);
  assert.equal(salesWindow('custom', now, { from: '2026-07-01', to: '2026-06-30' }), null);
  assert.equal(salesWindow('custom', now, { from: '2026-12-22', to: '2026-12-23' }), null);
  assert.equal(salesWindow('custom', now, { from: '2026-12-22', to: '2026-12-22' }).until.getTime(), now);
});
