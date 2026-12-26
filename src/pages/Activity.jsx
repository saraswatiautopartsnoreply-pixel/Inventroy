import { useMemo, useState } from 'react';
import { ChevronRight, Clock3, LogOut, Search, Users, PackageCheck, ShoppingCart } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';

export function formatDuration(seconds) {
  const totalMinutes = Math.max(0, Math.floor(Number(seconds || 0) / 60));
  const days = Math.floor(totalMinutes / 1440); const hours = Math.floor((totalMinutes % 1440) / 60); const minutes = totalMinutes % 60;
  return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}m`].filter(Boolean).join(' ');
}

export function dateTime(value) { return value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }

export function ActivityPage({ events, sessions, users, retentionDays, loading }) {
  const [selectedUserId, setSelectedUserId] = useState('');
  const userSummaries = useMemo(() => {
    const byId = new Map();
    for (const user of users) byId.set(String(user.id), { id: String(user.id), name: user.name, email: user.email, role: user.role, warehouse: user.warehouse, accountActive: user.active !== false });
    return [...byId.values()].map((user) => {
      const userSessions = sessions.filter((session) => String(session.userId) === user.id).sort((a, b) => new Date(b.loginAt) - new Date(a.loginAt));
      const activeSession = user.accountActive ? userSessions.find((session) => session.active && Date.now() - new Date(session.lastSeenAt).getTime() < 5 * 60 * 1000) || null : null;
      const userEvents = events.filter((event) => String(event.actorId) === user.id).sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
      return { ...user, activeSession, latestSession: userSessions[0] || null, latestEvent: userEvents[0] || null };
    }).sort((a, b) => Number(Boolean(b.activeSession)) - Number(Boolean(a.activeSession)) || a.name.localeCompare(b.name));
  }, [users, sessions, events]);
  const selectedUser = userSummaries.find((user) => user.id === selectedUserId);
  const selectedEvents = selectedUser ? events.filter((event) => String(event.actorId) === selectedUser.id) : [];
  const selectedSessions = selectedUser ? sessions.filter((session) => String(session.userId) === selectedUser.id) : [];
  const timeline = selectedUser ? [
    ...selectedEvents.map((event) => ({ kind: 'activity', at: event.occurredAt, event })),
    ...selectedSessions.flatMap((session) => [
      { kind: 'login', at: session.loginAt, session },
      ...(session.endedAt ? [{ kind: 'logout', at: session.endedAt, session }] : []),
    ]),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)) : [];
  const sessionEndLabel = (session) => ({ logout: 'Logged out', admin_removed: 'Account removed', connection_lost: 'Connection lost', replaced: 'Replaced by another sign-in', expired: '12-hour session expired' }[session.endReason] || 'Connection lost');
  const eventTitle = (event) => event.type === 'part_search' ? `Searched inventory${Number(event.searchCount) > 1 ? ` · ${event.searchCount} searches today` : ''}` : ({ sale_created: 'Created a sale', order_packed: 'Packed an order' }[event.type] || 'Activity');
  const eventDetail = (event) => {
    if (event.type === 'part_search') return `Search: “${event.searchQuery || ''}” · ${event.resultCount ?? 0} matches${event.warehouse ? ` · ${event.warehouse}` : ''}`;
    const parts = (event.items || []).map((item) => `${item.name || item.sku} (${item.sku}) × ${item.quantity} · ${fmt(item.unitPrice)} each${item.complimentarySale ? ' · Complimentary' : item.gstIncluded ? ' incl. GST' : ' + GST'}`).join(' · ');
    return `${event.orderNumber ? `${event.orderNumber} · ` : ''}${parts}${event.type === 'sale_created' ? ` · Total ${fmt(event.total)}` : ''}`;
  };
  const onlineCount = userSummaries.filter((user) => user.activeSession).length;
  return <div className="activity-admin-page">
    <section className="page-heading"><div><h1>Team activity</h1><p>See who is online, then open a team member to review searches, sales, packing, and sign-in history.</p></div><span className="audit-retention">{retentionDays} day retention</span></section>
    <div className="activity-live-summary"><span className="activity-live-pulse" /><strong>{onlineCount} online</strong><span>Live status updates every 15 seconds</span><span className="activity-summary-total">{userSummaries.length} team members</span></div>
    {loading && !userSummaries.length && <p className="photo-feedback">Loading team activity…</p>}
    <section className="activity-user-grid" aria-label="Team member activity">{userSummaries.map((user) => {
      const latest = user.latestEvent;
      const active = Boolean(user.activeSession);
      const status = !user.accountActive ? 'Account inactive' : active ? 'Active now' : 'Offline';
      return <button type="button" className={`activity-user-card ${selectedUserId === user.id ? 'activity-user-selected' : ''}`} key={user.id} onClick={() => setSelectedUserId((old) => old === user.id ? '' : user.id)} aria-expanded={selectedUserId === user.id}>
        <span className={`activity-user-indicator ${active ? 'online' : ''}`} />
        <span className="activity-user-main"><strong>{user.name}</strong><small>{user.role}{user.warehouse ? ` · ${user.warehouse}` : ' · All warehouses'}</small><span className={`activity-user-status ${active ? 'online' : ''}`}>{status}</span></span>
        <span className="activity-user-last"><small>{active ? `Last seen ${dateTime(user.activeSession.lastSeenAt)}` : user.latestSession ? `Last login ${dateTime(user.latestSession.loginAt)}` : 'No sessions yet'}</small><span>{latest ? `${eventTitle(latest)} · ${dateTime(latest.occurredAt)}` : active ? 'Signed in' : 'No recent activity'}</span></span>
        <ChevronRight size={17} />
      </button>;
    })}{!userSummaries.length && <div className="empty-state"><Users size={22} /><strong>No team activity yet</strong><span>Team member sessions and work events will appear here.</span></div>}</section>
    {selectedUser && <section className="activity-user-detail"><header><div><span className={`activity-user-indicator ${selectedUser.activeSession ? 'online' : ''}`} /><div><h2>{selectedUser.name}</h2><p>{selectedUser.role}{selectedUser.warehouse ? ` · ${selectedUser.warehouse}` : ''} · {selectedUser.activeSession ? 'Active now' : selectedUser.accountActive ? 'Offline' : 'Account inactive'}</p></div></div><button type="button" className="button button-quiet" onClick={() => setSelectedUserId('')}>Close history</button></header>
      <div className="activity-timeline">{timeline.map((entry, index) => {
        const isSession = entry.kind !== 'activity';
        const title = isSession ? entry.kind === 'login' ? 'Signed in' : sessionEndLabel(entry.session) : eventTitle(entry.event);
        const detail = isSession ? entry.kind === 'login' ? `Session started · ${entry.session.warehouse || 'All warehouses'} · last seen ${dateTime(entry.session.lastSeenAt)}` : `Session ended · duration ${formatDuration(entry.session.durationSeconds)}` : eventDetail(entry.event);
        const glyph = isSession ? entry.kind === 'login' ? <LogOut size={15} /> : <Clock3 size={15} /> : entry.event.type === 'part_search' ? <Search size={15} /> : entry.event.type === 'sale_created' ? <ShoppingCart size={15} /> : <PackageCheck size={15} />;
        return <article className="activity-timeline-item" key={`${entry.kind}-${entry.at}-${entry.event?.eventKey || entry.session?.id || index}`}><span className={`activity-timeline-icon ${entry.kind === 'logout' ? 'ended' : ''}`}>{glyph}</span><div><strong>{title}</strong><p>{detail}</p></div><time>{dateTime(entry.at)}</time></article>;
      })}{!timeline.length && <div className="activity-timeline-empty">No searches, sales, packing events, or sign-ins have been recorded for this member yet.</div>}</div>
    </section>}
  </div>;
}
