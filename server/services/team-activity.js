import { assistantWindow, isAssistantPeriod } from './inventory-assistant.js';

const ONLINE_MS = 5 * 60_000;

// Keep account creation separate from session activity and first sign-in.
export function isNewTeamMemberQuestion(question) {
  const q = String(question || '');
  const subject = /\b(?:new|recent(?:ly)?|naya|naye|nayi|nayae|newly)\b.*\b(?:users?|accounts?|staff|employees?|members?|log|team)\b|\b(?:users?|accounts?|staff|employees?|members?)\b.*\b(?:added|created|joined|add hua|join kiya)\b|(?:नए|नया|नई).*?(?:यूज़र|यूजर|कर्मचारी|सदस्य)/i;
  return subject.test(q);
}

export function isNewTeamProductFollowup(question) {
  const q = String(question || '');
  // Remove collective references before looking for an explicit seller name.
  // "in dono ne" refers to the previous users, while "Rahul ne" names a seller.
  const sellerCheck = q.replace(/\b(?:(?:in|un|ye|wo|woh)\s+)?(?:dono|dono ne|logon|logo|sabhi|sab)\s+ne\b|\b(?:inhone|unhone|dono ne)\b|(?:इन|उन|ये|वो)\s+(?:दोनों|लोगों)\s+ने/giu, ' ');
  return /\b(?:products?|items?|parts?|product|samaan|maal)\b|प्रोडक्ट|उत्पाद|सामान/i.test(q)
    && /\b(?:sell|sold|sales?|becha|bechi|wo|woh|usne|uske|they|their|those|that)\b|\b(?:konsa|kaunsa|kaunse|which|what)\s+(?:products?|items?|parts?)\b|बेचा|बेची|उसने|वो/i.test(q)
    && !/\b(?:stock|available|purchase|supplier|inventory|price|cost|top|most|best|overall|everyone)\b|स्टॉक|खरीद/i.test(q)
    && !/\bby\s+(?!(?:them|these|those|the new)\b)\p{L}|\b(?:did|has|have)\s+(?!(?:they|he|she|those|the|we|new)\b)\p{L}|\b\p{L}+\s+ne\b/iu.test(sellerCheck);
}

export function validateNewTeamPlan(value) {
  return value && isAssistantPeriod(value.period) ? { period: value.period } : null;
}

export function formatNewTeamMembers(users, events, label, includeSales, truncated = false) {
  const counts = new Map(events.map(event => [String(event._id), Number(event.sales || 0)]));
  const sales = users.map(user => counts.get(String(user._id || user.id)) || 0);
  const rows = users.map(user => ({
    label: user.name || 'Unknown user',
    detail: [user.role, user.warehouse, user.createdAt ? 'Added ' + time(user.createdAt) : 'Creation date unavailable',
      includeSales ? (counts.get(String(user._id || user.id)) || 0) + ' recorded sale' + (counts.get(String(user._id || user.id)) === 1 ? '' : 's') : ''].filter(Boolean).join(' · '),
    value: user.approved === false ? 'Pending approval' : user.active === false ? 'Inactive' : 'Active',
  }));
  return { answer: rows.length + ' new user' + (rows.length === 1 ? '' : 's') + ' ' + label + '.', rows,
    ...(includeSales ? { salesSummary: { usersWithSales: sales.filter(count => count > 0).length, totalSales: sales.reduce((sum, count) => sum + count, 0) } } : {}),
    note: 'Based on account creation time.' + (includeSales ? ' Sales reflect retained activity records.' : '')
      + (truncated ? ' Showing the latest 100 accounts.' : '') };
}

// Model wording may only be used when it matches a server-generated factual sentence.
export function newTeamAnswerOptions(report, language, label) {
  const count = report.rows.length;
  const sales = report.salesSummary;
  const en = count + ' new user' + (count === 1 ? '' : 's') + ' ' + label + '.';
  const days = label.match(/the last (\d+) days/)?.[1];
  const hindiPeriod = label === 'today' ? 'आज' : label === 'yesterday' ? 'कल' : days ? 'पिछले ' + days + ' दिनों में' : 'उपलब्ध इतिहास में';
  const hinglishPeriod = label === 'today' ? 'Aaj' : label === 'yesterday' ? 'Kal' : days ? 'Pichle ' + days + ' dino mein' : 'Available history mein';
  const hi = hindiPeriod + ' ' + count + (count === 1 ? ' नया उपयोगकर्ता खाता जोड़ा गया है।' : ' नए उपयोगकर्ता खाते जोड़े गए हैं।');
  const hinglish = hinglishPeriod + ' ' + count + (count === 1 ? ' naya user account add hua hai.' : ' naye user accounts add hue hain.');
  const base = language === 'hi' ? hi : language === 'hinglish' ? hinglish : en;
  const alternate = language === 'hi' ? 'इस अवधि में नए खातों की संख्या ' + count + ' है।'
    : language === 'hinglish' ? 'Naye user accounts: ' + count + '. Period: ' + label + '.'
    : 'New accounts ' + label + ': ' + count + '.';
  if (!sales) return [base, alternate];
  const detail = language === 'hi' ? ' इनमें से ' + sales.usersWithSales + ' उपयोगकर्ताओं की कुल ' + sales.totalSales + ' बिक्री दर्ज हैं।'
    : language === 'hinglish' ? ' Inmein se ' + sales.usersWithSales + (sales.usersWithSales === 1 ? ' user ki ' : ' users ki ') + 'total ' + sales.totalSales + (sales.totalSales === 1 ? ' sale recorded hai.' : ' sales recorded hain.')
    : ' Recorded sales total ' + sales.totalSales + ', across ' + sales.usersWithSales + ' new user' + (sales.usersWithSales === 1 ? '' : 's') + '.';
  return [base + detail, alternate + detail];
}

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

export function formatTeamActivity(users, sessions, events, periodLabel, truncated = false, hindi = false) {
  const sessionMap = new Map(sessions.map(row => [String(row._id), row]));
  const eventMap = new Map(events.map(row => [String(row._id), row]));
  const rows = users.map(user => {
    const id = String(user._id || user.id);
    const session = sessionMap.get(id) || {};
    const event = eventMap.get(id) || {};
    const online = user.active !== false && user.approved !== false && Boolean(session.online);
    if (hindi) {
      const roles = { Admin: 'एडमिन', 'Store Manager': 'स्टोर मैनेजर', 'Sales Person': 'सेल्सपर्सन', Packer: 'पैकर' };
      return { label: user.name || 'अज्ञात उपयोगकर्ता',
        value: online ? 'अभी ऑनलाइन' : user.active === false ? 'खाता निष्क्रिय' : user.approved === false ? 'स्वीकृति लंबित' : 'ऑफ़लाइन',
        detail: [roles[user.role] || user.role, user.warehouse,
          session.lastSeen ? 'आखिरी बार ' + time(session.lastSeen) : 'कोई सत्र दर्ज नहीं',
          session.firstLogin ? 'पहला लॉगिन ' + time(session.firstLogin) : '',
          session.lastEnd ? 'आखिरी सत्र समाप्त ' + time(session.lastEnd) : '',
          'लॉगिन अवधि लगभग ' + duration(session.seconds), (session.sessions || 0) + ' सत्र',
          (event.sales || 0) + ' बिक्री', (event.packed || 0) + ' पैकिंग', (event.searches || 0) + ' खोज'].filter(Boolean).join(' · ') };
    }
    return { label: user.name || 'Unknown user', value: online ? 'Online now' : user.active === false ? 'Account inactive' : user.approved === false ? 'Pending approval' : 'Offline',
      detail: [user.role, user.warehouse, session.lastSeen ? 'Last seen ' + time(session.lastSeen) : 'No session recorded',
        session.firstLogin ? 'First sign-in ' + time(session.firstLogin) : '',
        session.lastEnd ? 'Last session ended ' + time(session.lastEnd) : '',
        'Signed in ~' + duration(session.seconds), (session.sessions || 0) + ' sessions',
        (event.sales || 0) + ' sales', (event.packed || 0) + ' packed', (event.searches || 0) + ' searches'].filter(Boolean).join(' · ') };
  });
  if (hindi) {
    const labels = { today: 'आज', yesterday: 'कल', 'all available history': 'उपलब्ध पूरे इतिहास' };
    const when = labels[periodLabel] || periodLabel.replace(/the last (\d+) days/, 'पिछले $1 दिनों');
    return { answer: when + ' की टीम गतिविधि। अभी ' + rows.filter(row => row.value === 'अभी ऑनलाइन').length + ' उपयोगकर्ता ऑनलाइन हैं।',
      rows, note: 'समय भारतीय मानक समय में है। लॉगिन अवधि अनुमानित है और इसमें निष्क्रिय समय भी शामिल है। खोजों की गिनती दिन के अनुसार है।'
        + (truncated ? ' पहले 500 सदस्य दिखाए गए हैं।' : '') };
  }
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
