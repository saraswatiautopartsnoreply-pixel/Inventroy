export function createSessionServices(dependencies, state, services) {
  const { SignJWT, User, UserSession, sessionKey, auditRetentionMs, sessionLostAfterMs, sessionLifetimeMs } = dependencies;

  async function signSession(user, sessionId, sessionExpiresAt = new Date(Date.now() + sessionLifetimeMs)) {
    return new SignJWT({ name: user.name, email: user.email, role: user.role })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(String(user._id || user.id)).setJti(sessionId).setIssuedAt().setExpirationTime(Math.floor(sessionExpiresAt.getTime() / 1000)).sign(sessionKey);
  }
  async function claimUserSession(userId, sessionId, force = false) {
    const now = new Date();
    const sessionExpiresAt = new Date(now.getTime() + sessionLifetimeMs);
    if (state.dataSource !== 'mongodb') {
      const user = state.demoUserStore.find((item) => item.id === String(userId));
      if (!user || user.active === false || user.approved === false) return { status: 'inactive' };
      const active = user.activeSessionId && user.sessionExpiresAt && new Date(user.sessionExpiresAt) > now;
      if (active && !force) return { status: 'in-use' };
      user.activeSessionId = sessionId;
      user.sessionExpiresAt = sessionExpiresAt;
      await endOtherUserSessions(user.id, sessionId, force ? 'replaced' : 'expired');
      return { status: 'claimed', sessionExpiresAt };
    }
    const filter = { _id: userId, active: { $ne: false }, approved: { $ne: false } };
    if (!force) filter.$or = [
      { activeSessionId: { $exists: false } }, { activeSessionId: null }, { activeSessionId: '' },
      { sessionExpiresAt: { $lte: now } }, { sessionExpiresAt: null }, { sessionExpiresAt: { $exists: false } },
    ];
    const claimed = await User.findOneAndUpdate(filter, { $set: { activeSessionId: sessionId, sessionExpiresAt } }, { returnDocument: 'after' }).select('_id').lean();
    if (!claimed) {
      const existing = await User.findById(userId).select('active approved activeSessionId sessionExpiresAt').lean();
      if (!existing || existing.active === false || existing.approved === false) return { status: 'inactive' };
      return { status: existing.activeSessionId && existing.sessionExpiresAt > now ? 'in-use' : 'conflict' };
    }
    await endOtherUserSessions(String(userId), sessionId, force ? 'replaced' : 'expired');
    return { status: 'claimed', sessionExpiresAt };
  }
  async function endOtherUserSessions(userId, newSessionId, reason) {
    const now = new Date();
    if (state.dataSource === 'mongodb') {
      const sessions = await UserSession.find({ userId: String(userId), sessionId: { $ne: newSessionId }, endedAt: null }).select('sessionId loginAt').lean();
      if (sessions.length) await UserSession.bulkWrite(sessions.map((session) => ({ updateOne: {
        filter: { sessionId: session.sessionId, endedAt: null },
        update: { $set: { endedAt: now, durationSeconds: Math.max(0, Math.floor((now.getTime() - new Date(session.loginAt).getTime()) / 1000)), endReason: reason, expiresAt: new Date(now.getTime() + auditRetentionMs) } },
      } })));
      return;
    }
    for (const session of state.demoUserSessions) if (session.userId === String(userId) && session.sessionId !== newSessionId && !session.endedAt) await endUserSession(session.sessionId, reason, now);
  }
  async function releaseUserSession(userId, sessionId) {
    if (!userId || !sessionId) return;
    if (state.dataSource === 'mongodb') await User.updateOne({ _id: userId, activeSessionId: sessionId }, { $set: { activeSessionId: null, sessionExpiresAt: null } });
    else {
      const user = state.demoUserStore.find((item) => item.id === String(userId));
      if (user?.activeSessionId === sessionId) { user.activeSessionId = null; user.sessionExpiresAt = null; }
    }
  }
  async function createUserSession(user, sessionId, sessionExpiresAt) {
    const now = new Date();
    const record = { sessionId, userId: user.id, userName: user.name, userEmail: user.email, userRole: user.role, warehouse: user.warehouse || '', loginAt: now, lastSeenAt: now, sessionExpiresAt, endedAt: null, durationSeconds: 0, endReason: null, expiresAt: null };
    if (state.dataSource === 'mongodb') await UserSession.create(record);
    else state.demoUserSessions.unshift(record);
  }
  async function updateUserSessionHeartbeat(sessionId) {
    if (!sessionId) return false;
    const now = new Date();
    if (state.dataSource === 'mongodb') {
      // Throttle writes while still treating any authenticated API request as
      // proof of life. This avoids relying on one client timer for presence.
      const heartbeatCutoff = new Date(now.getTime() - 30_000);
      const active = await UserSession.updateOne({ sessionId, endedAt: null, lastSeenAt: { $lt: heartbeatCutoff } }, { $set: { lastSeenAt: now } });
      if (active.matchedCount > 0) return true;
      if (await UserSession.exists({ sessionId, endedAt: null })) return true;
      const resumed = await UserSession.updateOne({ sessionId, endReason: 'connection_lost' }, { $set: { lastSeenAt: now, endedAt: null, durationSeconds: 0, endReason: null, expiresAt: null } });
      return resumed.matchedCount > 0;
    }
    const session = state.demoUserSessions.find((item) => item.sessionId === sessionId);
    if (session && (!session.endedAt || session.endReason === 'connection_lost')) { session.lastSeenAt = now; if (session.endReason === 'connection_lost') { session.endedAt = null; session.durationSeconds = 0; session.endReason = null; session.expiresAt = null; } return true; }
    return false;
  }
  async function ensureUserSessionPresence(user, sessionId, sessionExpiresAt, issuedAt) {
    if (await updateUserSessionHeartbeat(sessionId)) return;
    // Older valid sign-ins may predate session audit rows. Recreate only a
    // missing row; never reopen a session explicitly logged out or replaced.
    const existing = state.dataSource === 'mongodb'
      ? await UserSession.findOne({ sessionId }).select('sessionId').lean()
      : state.demoUserSessions.find((item) => item.sessionId === sessionId);
    if (existing) return;
    const now = new Date();
    const issued = Number(issuedAt);
    const loginAt = Number.isFinite(issued) && issued > 0 ? new Date(issued * 1000) : now;
    const record = {
      sessionId,
      userId: String(user.id),
      userName: user.name,
      userEmail: user.email,
      userRole: user.role,
      warehouse: user.warehouse || '',
      loginAt,
      lastSeenAt: now,
      sessionExpiresAt,
      endedAt: null,
      durationSeconds: 0,
      endReason: null,
      expiresAt: null,
    };
    if (state.dataSource === 'mongodb') {
      try { await UserSession.create(record); }
      catch (error) {
        if (error?.code !== 11000) throw error;
      }
    } else state.demoUserSessions.unshift(record);
  }
  async function endUserSession(sessionId, reason, endedAt = new Date()) {
    if (!sessionId) return;
    if (state.dataSource === 'mongodb') {
      const session = await UserSession.findOne({ sessionId, endedAt: null });
      if (!session) return;
      const closedAt = reason === 'connection_lost' ? new Date(session.lastSeenAt) : endedAt;
      session.endedAt = closedAt; session.durationSeconds = Math.max(0, Math.floor((closedAt.getTime() - session.loginAt.getTime()) / 1000));
      session.endReason = reason; session.expiresAt = new Date(endedAt.getTime() + auditRetentionMs); await session.save();
    } else {
      const session = state.demoUserSessions.find((item) => item.sessionId === sessionId && !item.endedAt);
      if (!session) return;
      const closedAt = reason === 'connection_lost' ? new Date(session.lastSeenAt) : endedAt;
      session.endedAt = closedAt; session.durationSeconds = Math.max(0, Math.floor((closedAt.getTime() - new Date(session.loginAt).getTime()) / 1000));
      session.endReason = reason; session.expiresAt = new Date(endedAt.getTime() + auditRetentionMs);
    }
  }
  async function sweepLostSessions() {
    const now = new Date(); const cutoff = new Date(now.getTime() - sessionLostAfterMs);
    if (state.dataSource === 'mongodb') {
      const stale = await UserSession.find({ endedAt: null, lastSeenAt: { $lt: cutoff } }).limit(500).lean();
      if (stale.length) await UserSession.bulkWrite(stale.map((session) => ({ updateOne: { filter: { sessionId: session.sessionId, endedAt: null, lastSeenAt: { $lt: cutoff } }, update: { $set: { endedAt: session.lastSeenAt, durationSeconds: Math.max(0, Math.floor((session.lastSeenAt.getTime() - session.loginAt.getTime()) / 1000)), endReason: 'connection_lost', expiresAt: new Date(now.getTime() + auditRetentionMs) } } } })));
    } else {
      for (const session of state.demoUserSessions) if (!session.endedAt && new Date(session.lastSeenAt) < cutoff) await endUserSession(session.sessionId, 'connection_lost', now);
      state.demoActivityEvents = state.demoActivityEvents.filter((event) => new Date(event.expiresAt) > now);
      state.demoUserSessions = state.demoUserSessions.filter((session) => !session.expiresAt || new Date(session.expiresAt) > now);
    }
  }

  return { signSession, claimUserSession, endOtherUserSessions, releaseUserSession, createUserSession, updateUserSessionHeartbeat, ensureUserSessionPresence, endUserSession, sweepLostSessions };
}
