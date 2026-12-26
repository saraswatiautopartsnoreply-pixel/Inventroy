import test from 'node:test';
import assert from 'node:assert/strict';
import { createCacheServices } from './cache.js';
import { BoundedCache } from '../search-cache.js';

test('catalog summaries share local loads and invalidate on stock changes without Redis', async () => {
  const cache = new BoundedCache();
  const services = createCacheServices({ cacheTtlSeconds: 15, cacheFlights: new Map(), localSearchCache: cache,
    invalidateFitmentSearchCache() {} }, { redisClient: null }, {});
  let loads = 0;
  const load = async () => { loads++; await new Promise(resolve => setTimeout(resolve, 5)); return { total: loads }; };
  const read = () => services.cachedJson('stockroom:catalog-summary:v1:local', 30, load);
  const results = await Promise.all(Array.from({ length: 50 }, read));
  assert.equal(loads, 1);
  assert.ok(results.every(result => result.value.total === 1));
  await services.invalidateSearchCache();
  assert.equal((await read()).value.total, 2);
});
