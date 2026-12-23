export function splitOeNumbers(values) {
  const entries = Array.isArray(values) ? values : [values];
  const seen = new Set();
  return entries.flatMap(value => String(value || '').split(/[|;,]/))
    .map(value => value.trim())
    .filter(value => {
      const key = value.toUpperCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export async function runWithConcurrency(items, concurrency, worker, isCurrent = () => true) {
  let next = 0;
  async function consume() {
    while (isCurrent() && next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, concurrency)) }, consume));
}
