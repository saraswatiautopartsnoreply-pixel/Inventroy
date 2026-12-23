import { assistantWindow } from './inventory-assistant.js';

const ONLINE_MS = 5 * 60_000;

export function teamActivityWindow(period, now = Date.now(), retentionMs = 210 * 86_400_000) {
  const window = assistantWindow(period, now);
  return {
    start: window?.$gte || new Date(now - retentionMs),
    end: window?.$lt ? new Date(+window.$lt - 1) : window?.$lte || new Date(now),
    now: new Date(now),
  };
}

export function teamSessionPipeline(ids, { start, end, now }) {
  return [
    { $match: { userId: { $in: ids }, loginAt: { $lte: end }, $or: [{ lastSeenAt: { $gte: start } }, { endedAt: { $gte: start } }] } },
    { $group: {
      _id: '$userId', sessions: { $sum: 1 },
      lastSeen: { $max: { $min: ['$lastSeenAt', end] } },
      lastEnd: { $max: { $cond: [{ $and: [{ $ne: [{ $ifNull: ['$endedAt', null] }, null] }, { $lte: ['$endedAt', end] }] }, '$endedAt', null] } },
      firstLogin: { $min: '$loginAt' },
      seconds: { $sum: { $max: [0, { $divide: [{ $subtract: [
        { $min: [end, { $ifNull: ['$endedAt', '$lastSeenAt'] }] }, { $max: ['$loginAt', start] },
      ] }, 1000] }] } },
      online: { $max: { $cond: [{ $and: [
        { $eq: [{ $ifNull: ['$endedAt', null] }, null] },
        { $gte: ['$lastSeenAt', new Date(+now - ONLINE_MS)] },
        { $gt: [{ $ifNull: ['$sessionExpiresAt', new Date(+now + 1)] }, now] },
      ] }, 1, 0] } },
    } },
  ];
}

export function teamEventPipeline(ids, { start, end }) {
  return [
    { $match: { actorId: { $in: ids }, type: { $in: ['sale_created', 'order_packed', 'part_search'] }, occurredAt: { $gte: start, $lte: end } } },
    { $group: {
      _id: '$actorId',
      sales: { $sum: { $cond: [{ $eq: ['$type', 'sale_created'] }, 1, 0] } },
      packed: { $sum: { $cond: [{ $eq: ['$type', 'order_packed'] }, 1, 0] } },
      searches: { $sum: { $cond: [{ $eq: ['$type', 'part_search'] }, { $ifNull: ['$searchCount', 1] }, 0] } },
      lastEvent: { $max: '$occurredAt' },
    } },
  ];
}

function duration(seconds) {
  const minutes = Math.floor(Math.max(0, seconds || 0) / 60);
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}

function time(value) {
  if (!value) return 'No session recorded';
  const date = new Date(value);
  return Number.isNaN(+date) ? 'Time not recorded' : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}

export function formatTeamActivity(users, sessions, events, periodLabel, truncated = false) {
  const sessionMap = new Map(sessions.map(row => [String(row._id), row]));
  const eventMap = new Map(events.map(row => [String(row._id), row]));
  const rows = users.map(user => {
    const id = String(user._id || user.id);
    const session = sessionMap.get(id) || {};
    const event = eventMap.get(id) || {};
    const online = user.active !== false && user.approved !== false && Boolean(session.online);
    return { label: user.name || 'Unknown user', value: online ? 'Online now' : user.active === false ? 'Account inactive' : user.approved === false ? 'Pending approval' : 'Offline',
      detail: [user.role, user.warehouse, session.lastSeen ? 'Last seen ' + time(session.lastSeen) : 'No session recorded',
        session.firstLogin ? 'First sign-in ' + time(session.firstLogin) : '',
        session.lastEnd ? 'Last session ended ' + time(session.lastEnd) : '',
        'Signed in ~' + duration(session.seconds), (session.sessions || 0) + ' sessions',
        (event.sales || 0) + ' sales', (event.packed || 0) + ' packed', (event.searches || 0) + ' searches'].filter(Boolean).join(' · ') };
  });
  return { answer: 'Team activity for ' + periodLabel + '. ' + rows.filter(row => row.value === 'Online now').length + ' online now.',
    rows, note: 'Times are India time. Signed-in duration is estimated from session records and includes idle time. Search counts are grouped by day.'
      + (truncated ? ' Showing the first 500 team members.' : '') };
}

export function summarizeDemoTeam(sessions, events, ids, window) {
  const sessionMap = new Map();
  const eventMap = new Map();
  const allowed = new Set(ids);
  const { start, end, now } = window;
  for (const session of sessions) {
    const id = String(session.userId);
    const login = +new Date(session.loginAt);
    const seen = +new Date(session.lastSeenAt);
    const ended = session.endedAt ? +new Date(session.endedAt) : null;
    if (!allowed.has(id) || login > +end || Math.max(seen, ended || 0) < +start) continue;
    const row = sessionMap.get(id) || { _id: id, sessions: 0, seconds: 0, online: 0 };
    row.sessions++;
    row.seconds += Math.max(0, (Math.min(+end, ended ?? seen) - Math.max(login, +start)) / 1000);
    row.lastSeen = new Date(Math.max(+(row.lastSeen || 0), Math.min(seen, +end)));
    row.firstLogin = new Date(Math.min(+(row.firstLogin || end), login));
    if (ended && ended <= +end) row.lastEnd = new Date(Math.max(+(row.lastEnd || 0), ended));
    if (!ended && seen >= +now - ONLINE_MS && (!session.sessionExpiresAt || +new Date(session.sessionExpiresAt) > +now)) row.online = 1;
    sessionMap.set(id, row);
  }
  for (const event of events) {
    const id = String(event.actorId);
    const at = +new Date(event.occurredAt);
    if (!allowed.has(id) || at < +start || at > +end) continue;
    const row = eventMap.get(id) || { _id: id, sales: 0, packed: 0, searches: 0 };
    if (event.type === 'sale_created') row.sales++;
    if (event.type === 'order_packed') row.packed++;
    if (event.type === 'part_search') row.searches += event.searchCount ?? 1;
    eventMap.set(id, row);
  }
  return [[...sessionMap.values()], [...eventMap.values()]];
}
