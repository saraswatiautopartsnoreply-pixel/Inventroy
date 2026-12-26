import { BoundedCache } from '../services/search-cache.js';
import { createHash } from 'node:crypto';

// Cache only verified JWT claims. Account status and session ownership are
// checked against MongoDB on every request so revocation remains immediate.
export function createAuthCache(jwtVerify, key) {
  const claims = new BoundedCache({ maxEntries: 256, maxBytes: 1024 * 1024 });
  const presence = new BoundedCache({ maxEntries: 512, maxBytes: 256 * 1024 });
  const userReads = new Map();
  async function verify(token) {
    const digest = createHash('sha256').update(token).digest('hex');
    const cached = claims.get(digest);
    if (cached && Number(cached.payload.exp) * 1000 > Date.now()) return cached;
    const result = await jwtVerify(token, key);
    const remaining = Number(result.payload.exp) * 1000 - Date.now();
    if (Number.isFinite(remaining) && remaining > 0) claims.set(digest, result, Math.min(remaining, 15_000));
    return result;
  }
  async function readUser(id, load) {
    const key = String(id);
    if (userReads.has(key)) return userReads.get(key);
    if (userReads.size >= 256) return load();
    const pending = Promise.resolve().then(load);
    userReads.set(key, pending);
    try { return await pending; } finally { if (userReads.get(key) === pending) userReads.delete(key); }
  }
  async function ensurePresence(sessionId, update) {
    if (!sessionId) return update();
    await presence.getOrLoad(String(sessionId), 15000, async () => { await update(); return true; });
  }
  return { verify, readUser, ensurePresence };
}
