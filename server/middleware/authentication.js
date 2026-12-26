import { createAuthCache } from './auth-cache.js';

export function createAuthentication(dependencies, state, services) {
  const { jwtVerify, User, sessionKey, sessionCookie, cleanUser } = dependencies;
  const authCache = createAuthCache(jwtVerify, sessionKey);
  const releaseUserSession = (...args) => services.releaseUserSession(...args);
  const ensureUserSessionPresence = (...args) => services.ensureUserSessionPresence(...args);
  const endUserSession = (...args) => services.endUserSession(...args);

  async function requireAuth(request, response, next) {
    try {
      const token = request.cookies[sessionCookie];
      if (!token) return response.status(401).json({ code: 'AUTH_REQUIRED', error: 'Sign in required.' });
      const { payload } = await authCache.verify(token);
      request.sessionId = payload.jti || '';
      if (state.dataSource === 'mongodb') {
        const user = await authCache.readUser(payload.sub, () => User.findById(payload.sub).select('name phone email role warehouse approved active activeSessionId sessionExpiresAt').lean());
        if (!user?.active || user.approved === false) return response.status(401).json({ code: 'ACCOUNT_INACTIVE', error: 'Account is inactive or awaiting approval.' });
        // Adopt still-valid sessions created before server-side session ownership was introduced.
        if (user.activeSessionId === undefined && request.sessionId && Number(payload.exp) * 1000 > Date.now()) {
          const legacyExpiry = new Date(Number(payload.exp) * 1000);
          const adopted = await User.findOneAndUpdate({ _id: user._id, activeSessionId: { $exists: false } }, { $set: { activeSessionId: request.sessionId, sessionExpiresAt: legacyExpiry } }, { returnDocument: 'after' }).select('activeSessionId sessionExpiresAt').lean();
          if (adopted) { user.activeSessionId = adopted.activeSessionId; user.sessionExpiresAt = adopted.sessionExpiresAt; }
          else {
            const latest = await User.findById(user._id).select('activeSessionId sessionExpiresAt').lean();
            user.activeSessionId = latest?.activeSessionId;
            user.sessionExpiresAt = latest?.sessionExpiresAt;
          }
        }
        if (user.activeSessionId !== request.sessionId) return response.status(401).json({ code: 'SESSION_REPLACED', error: 'This account was signed in on another device. Sign in again to continue.' });
        if (!user.sessionExpiresAt || new Date(user.sessionExpiresAt) <= new Date()) {
          await releaseUserSession(String(user._id), request.sessionId);
          await endUserSession(request.sessionId, 'expired');
          return response.status(401).json({ code: 'SESSION_EXPIRED', error: 'Your 12-hour session expired. Sign in again.' });
        }
        request.user = cleanUser(user);
      } else {
        const user = state.demoUserStore.find((item) => item.id === payload.sub);
        if (!user || user.approved === false || user.active === false) return response.status(401).json({ code: 'ACCOUNT_INACTIVE', error: 'Account is inactive or awaiting approval.' });
        if (user.activeSessionId !== request.sessionId) return response.status(401).json({ code: 'SESSION_REPLACED', error: 'This account was signed in on another device. Sign in again to continue.' });
        if (!user.sessionExpiresAt || new Date(user.sessionExpiresAt) <= new Date()) {
          await releaseUserSession(user.id, request.sessionId);
          await endUserSession(request.sessionId, 'expired');
          return response.status(401).json({ code: 'SESSION_EXPIRED', error: 'Your 12-hour session expired. Sign in again.' });
        }
        request.user = cleanUser(user);
      }
      try {
        await authCache.ensurePresence(request.sessionId, () => ensureUserSessionPresence(request.user, request.sessionId, new Date(Number(payload.exp) * 1000), payload.iat));
      } catch (presenceError) {
        // Presence is best-effort and must not turn an otherwise valid request
        // into an authentication failure.
        console.warn('Could not refresh user session presence:', presenceError.message);
      }
      return next();
    } catch (error) {
      return response.status(401).json({ code: error?.code === 'ERR_JWT_EXPIRED' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED', error: error?.code === 'ERR_JWT_EXPIRED' ? 'Your 12-hour session expired. Sign in again.' : 'Your session is invalid. Sign in again.' });
    }
  }

  return { requireAuth };
}
