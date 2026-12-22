const DAY = 24 * 60 * 60 * 1000;
const IST_OFFSET = 330 * 60 * 1000;
const RESET_MINUTE = 23 * 60 + 59;
const ROLLING_DAYS = { '1d': 1, '7d': 7, '30d': 30, '90d': 90, '180d': 180 };

function istDateStart(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const utc = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== value) return null;
  return utc - IST_OFFSET;
}

export function salesWindow(range = '24h', now = Date.now(), dates = {}) {
  const localDay = Math.floor((now + IST_OFFSET) / DAY) * DAY;
  const todayReset = localDay + RESET_MINUTE * 60000 - IST_OFFSET;
  const lastReset = now >= todayReset ? todayReset : todayReset - DAY;
  let since, until = now;
  if (range === '24h') since = lastReset;
  else if (Object.hasOwn(ROLLING_DAYS, range)) since = now - ROLLING_DAYS[range] * DAY;
  else if (range === 'custom') {
    const from = istDateStart(dates.from);
    const to = istDateStart(dates.to);
    if (from === null || to === null || from > to || from > now || to > localDay - IST_OFFSET) return null;
    since = from;
    until = Math.min(to + DAY - 1, now);
  } else return null;
  return { range, since: new Date(since), until: new Date(until), nextResetAt: new Date(lastReset + DAY), serverNow: new Date(now) };
}
