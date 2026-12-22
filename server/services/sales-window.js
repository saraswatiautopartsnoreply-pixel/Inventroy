const DAY = 24 * 60 * 60 * 1000;
const IST_OFFSET = 330 * 60 * 1000;
const RESET_MINUTE = 23 * 60 + 59;

export function salesWindow(range = '24h', now = Date.now()) {
  if (!['24h', '30d', '90d'].includes(range)) return null;
  const localDay = Math.floor((now + IST_OFFSET) / DAY) * DAY;
  const todayReset = localDay + RESET_MINUTE * 60000 - IST_OFFSET;
  const lastReset = now >= todayReset ? todayReset : todayReset - DAY;
  const nextReset = lastReset + DAY;
  const since = range === '24h' ? lastReset : now - (range === '30d' ? 30 : 90) * DAY;
  return { range, since: new Date(since), until: new Date(now), nextResetAt: new Date(nextReset), serverNow: new Date(now) };
}
