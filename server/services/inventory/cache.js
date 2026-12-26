export function createCacheServices(dependencies, state, services) {
  const { Product, cacheTtlSeconds, productCacheVersionKey, cacheFlights, localSearchCache, invalidateFitmentSearchCache } = dependencies;

  async function invalidateSearchCache(options = {}) {
    localSearchCache.clear();
    invalidateFitmentSearchCache(options);
    if (!state.redisClient?.isReady) return;
    try { await state.redisClient.incr(productCacheVersionKey); }
    catch (error) { console.warn('Product cache invalidation failed:', error.message); }
  }
  async function readJsonCache(key) {
    if (!state.redisClient?.isReady) return null;
    try { const value = await state.redisClient.get(key); return value ? JSON.parse(value) : null; }
    catch (error) { console.warn('Redis cache read failed:', error.message); return null; }
  }
  async function writeJsonCache(key, value, ttlSeconds = cacheTtlSeconds) {
    if (!state.redisClient?.isReady) return;
    try { await state.redisClient.set(key, JSON.stringify(value), { EX: ttlSeconds }); }
    catch (error) { console.warn('Redis cache write failed:', error.message); }
  }
  async function getProductCacheVersion() {
    if (!state.redisClient?.isReady) return 'local';
    try { return (await state.redisClient.get(productCacheVersionKey)) || '0'; }
    catch (error) { console.warn('Product cache version read failed:', error.message); return 'uncached'; }
  }
  async function cachedJson(key, ttlSeconds, load) {
    const isSearch = key.startsWith('stockroom:search:');
    const isLocal = isSearch || key.startsWith('stockroom:catalog');
    const generation = localSearchCache.generation;
    const flightKey = isLocal ? generation + ':' + key : key;
    const local = isLocal ? localSearchCache.get(key) : undefined;
    if (local !== undefined) return { value: local, cached: true };
    const cached = await readJsonCache(key);
    if (cached !== null) {
      if (isLocal && generation === localSearchCache.generation) localSearchCache.set(key, cached, Math.min(ttlSeconds, 15) * 1000);
      return { value: cached, cached: true };
    }
    if (cacheFlights.has(flightKey)) return { value: await cacheFlights.get(flightKey), cached: true };
    const request = (async () => {
      const value = await load();
      if (!isLocal || generation === localSearchCache.generation) {
        await writeJsonCache(key, value, ttlSeconds);
        if (isLocal && generation === localSearchCache.generation) localSearchCache.set(key, value, Math.min(ttlSeconds, 15) * 1000);
      }
      return value;
    })();
    cacheFlights.set(flightKey, request);
    try { return { value: await request, cached: false }; }
    finally { if (cacheFlights.get(flightKey) === request) cacheFlights.delete(flightKey); }
  }

  return { invalidateSearchCache, readJsonCache, writeJsonCache, getProductCacheVersion, cachedJson };
}
