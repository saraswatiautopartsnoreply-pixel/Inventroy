import test from 'node:test';
import assert from 'node:assert/strict';
import { BoundedCache, createSearchLimiter } from './search-cache.js';

test('cache expires entries and evicts least recently used values', () => {
  let time = 0;
  const cache = new BoundedCache({ maxEntries: 2, maxBytes: 100, now: () => time });
  cache.set('a', 1, 10); cache.set('b', 2, 10);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3, 10);
  assert.equal(cache.get('b'), undefined);
  time = 11;
  assert.equal(cache.get('a'), undefined);
  cache.set('large', 'x'.repeat(101), 10);
  assert.equal(cache.get('large'), undefined);
});

test('concurrent loads share work and invalidation prevents stale writes', async () => {
  const cache = new BoundedCache();
  let resolve, calls = 0;
  const load = () => { calls++; return new Promise((done) => { resolve = done; }); };
  const first = cache.getOrLoad('a', 1000, load);
  const second = cache.getOrLoad('a', 1000, load);
  await Promise.resolve();
  assert.equal(calls, 1);
  cache.clear(); resolve('old');
  assert.equal((await first).value, 'old');
  assert.equal((await second).cached, true);
  assert.equal(cache.get('a'), undefined);
  assert.equal((await cache.getOrLoad('a', 1000, async () => 'new')).value, 'new');
  assert.equal((await cache.getOrLoad('a', 1000, async () => 'wrong')).value, 'new');
});

test('failed loads can retry and expensive searches are bounded', async () => {
  const cache = new BoundedCache();
  await assert.rejects(cache.getOrLoad('a', 1000, async () => { throw new Error('failed'); }));
  assert.equal((await cache.getOrLoad('a', 1000, async () => 1)).value, 1);
  const limit = createSearchLimiter(1, 1);
  let release;
  const first = limit(() => new Promise((done) => { release = done; }));
  const second = limit(async () => 2);
  await assert.rejects(limit(async () => 3), { status: 429 });
  release(1);
  assert.equal(await first, 1);
  assert.equal(await second, 2);
});
