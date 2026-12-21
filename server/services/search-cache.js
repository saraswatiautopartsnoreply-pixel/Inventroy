/** Bounded, process-local cache. Entries expire and least recently used entries are evicted. */
export class BoundedCache {
  constructor({ maxEntries = 128, maxBytes = 8 * 1024 * 1024, now = Date.now } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.now = now;
    this.entries = new Map();
    this.bytes = 0;
    this.generation = 0;
    this.flights = new Map();
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expires <= this.now()) { this.bytes -= entry.bytes; return undefined; }
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs) {
    const bytes = Buffer.byteLength(JSON.stringify(value)) + Buffer.byteLength(key);
    const previous = this.entries.get(key);
    if (previous) { this.bytes -= previous.bytes; this.entries.delete(key); }
    if (bytes > this.maxBytes || ttlMs <= 0) return;
    while (this.entries.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      this.bytes -= this.entries.get(oldest).bytes;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { value, bytes, expires: this.now() + ttlMs });
    this.bytes += bytes;
  }

  clear() {
    this.entries.clear();
    this.flights.clear();
    this.bytes = 0;
    this.generation++;
  }

  async getOrLoad(key, ttlMs, load) {
    const cached = this.get(key);
    if (cached !== undefined) return { value: cached, cached: true };
    const existing = this.flights.get(key);
    if (existing) return { value: await existing, cached: true };
    const generation = this.generation;
    const flight = Promise.resolve().then(load).then((value) => {
      if (this.generation === generation) this.set(key, value, ttlMs);
      return value;
    });
    this.flights.set(key, flight);
    try { return { value: await flight, cached: false }; }
    finally { if (this.flights.get(key) === flight) this.flights.delete(key); }
  }
}

/** Limit simultaneous expensive searches and bound the waiting queue. */
export function createSearchLimiter(maxActive = 2, maxQueued = 24) {
  let active = 0;
  const waiting = [];
  return async (task) => {
    if (active < maxActive) active++;
    else {
      if (waiting.length >= maxQueued) throw Object.assign(new Error('Search is busy. Please try again shortly.'), { status: 429 });
      await new Promise((resolve) => waiting.push(resolve));
    }
    try { return await task(); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
