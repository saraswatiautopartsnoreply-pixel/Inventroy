import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthCache } from './auth-cache.js';

test('verified claims and presence are bounded while concurrent user reads coalesce', async () => {
  let verifications = 0, reads = 0, presence = 0;
  const cache = createAuthCache(async token => {
    verifications++;
    if (token === 'bad') throw Error('invalid');
    return { payload: { sub: 'u1', exp: Math.floor(Date.now() / 1000) + 60 } };
  }, 'key');
  await cache.verify('good'); await cache.verify('good');
  assert.equal(verifications, 1);
  await assert.rejects(cache.verify('bad'));
  const load = async () => { reads++; await new Promise(resolve => setTimeout(resolve, 5)); return { role: 'Admin' }; };
  await Promise.all(Array.from({ length: 50 }, () => cache.readUser('u1', load)));
  assert.equal(reads, 1);
  await cache.readUser('u1', load);
  assert.equal(reads, 2, 'account status is not cached between requests');
  await Promise.all(Array.from({ length: 50 }, () => cache.ensurePresence('s1', async () => { presence++; })));
  assert.equal(presence, 1);
});
