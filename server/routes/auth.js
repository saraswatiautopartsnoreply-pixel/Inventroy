import { verifyPassword } from '../services/auth/password-verifier.js';

export function registerAuthRoutes(context) {
  const {
    Order,
    PushSubscription,
    User,
    UserSession,
    app,
    auditRetentionMs,
    bcrypt,
    claimUserSession,
    cleanUser,
    consumePasskeyChallenge,
    createHash,
    createUserSession,
    endUserSession,
    findPasskeyByCredentialId,
    generateAuthenticationOptions,
    generateRegistrationOptions,
    ipKeyGenerator,
    listPasskeysForUser,
    mongoose,
    passkeyFlowCookie,
    passkeyFlowId,
    passkeyRelyingParty,
    production,
    randomBytes,
    rateLimit,
    releaseUserSession,
    removePasskeyForUser,
    requireAdmin,
    requireAuth,
    requireInquiry,
    savePasskeyForUser,
    sessionCookie,
    sessionLifetimeMs,
    signSession,
    storePasskeyChallenge,
    updatePasskeyCounter,
    updateUserSessionHeartbeat,
    verifyAuthenticationResponse,
    verifyRegistrationResponse
  } = context;

  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 15,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (request) => `login:${ipKeyGenerator(request.ip)}:${createHash('sha256').update(String(request.body?.email || '').trim().toLowerCase()).digest('hex')}`,
    message: { error: 'Too many sign-in attempts. Try again later.' },
  });
  const passkeyLoginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 15,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (request) => `passkey:${ipKeyGenerator(request.ip)}`,
    message: { error: 'Too many passkey attempts. Try again later.' },
  });
  app.get('/api/auth/passkeys', requireAuth, async (request, response, next) => {
    try {
      const passkeys = await listPasskeysForUser(request.user.id);
      return response.json({ passkeys: passkeys.map((item) => ({ credentialId: item.credentialId, name: item.name, createdAt: item.createdAt, lastUsedAt: item.lastUsedAt || null, backedUp: Boolean(item.backedUp), deviceType: item.deviceType || 'singleDevice' })) });
    } catch (error) { return next(error); }
  });
  app.post('/api/auth/passkeys/register/options', requireAuth, async (request, response, next) => {
    try {
      const existing = await listPasskeysForUser(request.user.id);
      if (existing.length >= 10) return response.status(400).json({ error: 'This account already has the maximum of 10 passkeys.' });
      const { rpID } = passkeyRelyingParty(request);
      const options = await generateRegistrationOptions({
        rpName: process.env.PASSKEY_RP_NAME || 'Saraswati Inventory',
        rpID,
        userID: new TextEncoder().encode(request.user.id),
        userName: request.user.email,
        userDisplayName: request.user.name,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: existing.map((item) => ({ id: item.credentialId, transports: item.transports || [] })),
      });
      const flowId = createHash('sha256').update(request.sessionId).digest('hex');
      await storePasskeyChallenge(flowId, 'registration', options.challenge, request.user.id, options.user.id);
      response.set('Cache-Control', 'no-store');
      return response.json(options);
    } catch (error) { return next(error); }
  });
  app.post('/api/auth/passkeys/register/verify', requireAuth, async (request, response, next) => {
    try {
      const flowId = createHash('sha256').update(request.sessionId).digest('hex');
      const pending = await consumePasskeyChallenge(flowId, 'registration');
      if (!pending || pending.userId !== request.user.id) return response.status(400).json({ error: 'Passkey setup expired. Start again.' });
      const { rpID, origin } = passkeyRelyingParty(request);
      let verification;
      try {
        verification = await verifyRegistrationResponse({ response: request.body?.response, expectedChallenge: pending.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
      } catch (error) { return response.status(400).json({ error: error.message || 'Passkey verification failed.' }); }
      if (!verification.verified || !verification.registrationInfo) return response.status(400).json({ error: 'The authenticator could not be verified.' });
      const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
      const name = String(request.body?.name || '').trim().slice(0, 80) || 'Passkey';
      await savePasskeyForUser(request.user.id, {
        userHandle: pending.userHandle,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: Number(credential.counter || 0),
        transports: Array.isArray(credential.transports) ? credential.transports : [],
        deviceType: credentialDeviceType,
        backedUp: Boolean(credentialBackedUp),
        name,
        lastUsedAt: null,
      });
      return response.status(201).json({ verified: true, message: 'Passkey added to your account.' });
    } catch (error) {
      if (error.code === 11000) return response.status(409).json({ error: 'This passkey is already connected to an account.' });
      return next(error);
    }
  });
  app.delete('/api/auth/passkeys/:credentialId', requireAuth, async (request, response, next) => {
    try {
      const removed = await removePasskeyForUser(request.user.id, String(request.params.credentialId || ''));
      return removed ? response.status(204).end() : response.status(404).json({ error: 'Passkey not found.' });
    } catch (error) { return next(error); }
  });
  app.post('/api/auth/passkeys/authentication/options', passkeyLoginLimiter, async (request, response, next) => {
    try {
      const { rpID } = passkeyRelyingParty(request);
      const options = await generateAuthenticationOptions({ rpID, allowCredentials: [], userVerification: 'required' });
      const flowId = passkeyFlowId(request, response, true);
      await storePasskeyChallenge(flowId, 'authentication', options.challenge);
      response.set('Cache-Control', 'no-store');
      return response.json(options);
    } catch (error) { return next(error); }
  });
  app.post('/api/auth/passkeys/authentication/verify', passkeyLoginLimiter, async (request, response, next) => {
    try {
      const flowId = passkeyFlowId(request, response);
      const pending = await consumePasskeyChallenge(flowId, 'authentication');
      if (!pending) return response.status(400).json({ error: 'Passkey sign-in expired. Try again.' });
      const credentialId = String(request.body?.response?.id || '');
      const passkey = await findPasskeyByCredentialId(credentialId);
      if (!passkey) return response.status(401).json({ error: 'No matching passkey was found. Sign in with your password and add a passkey first.' });
      if (request.body?.response?.response?.userHandle && request.body.response.response.userHandle !== passkey.userHandle) return response.status(401).json({ error: 'This passkey does not match its account.' });
      const user = context.dataSource === 'mongodb'
        ? await User.findById(passkey.userId).select('name phone email role warehouse approved active').lean()
        : context.demoUserStore.find((item) => item.id === passkey.userId);
      if (!user || user.active === false || user.approved === false) return response.status(403).json({ error: 'This account is inactive or awaiting admin approval.' });
      const { rpID, origin } = passkeyRelyingParty(request);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: request.body?.response,
          expectedChallenge: pending.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: { id: passkey.credentialId, publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')), counter: Number(passkey.counter || 0), transports: passkey.transports || [] },
        });
      } catch (error) { return response.status(400).json({ error: error.message || 'Passkey could not be verified.' }); }
      if (!verification.verified) return response.status(401).json({ error: 'Passkey could not be verified.' });
      await updatePasskeyCounter(passkey, verification.authenticationInfo.newCounter);
      const safe = cleanUser(user);
      const sessionId = randomBytes(16).toString('hex');
      const claim = await claimUserSession(safe.id, sessionId, request.body?.forceSession === true);
      if (claim.status === 'in-use') return response.status(409).json({ code: 'SESSION_IN_USE', error: 'This account is already signed in on another device.' });
      if (claim.status !== 'claimed') return response.status(403).json({ error: 'This account is inactive or awaiting approval.' });
      const token = await signSession(user, sessionId, claim.sessionExpiresAt);
      try { await createUserSession(safe, sessionId, claim.sessionExpiresAt); }
      catch (error) { await releaseUserSession(safe.id, sessionId); throw error; }
      response.cookie(sessionCookie, token, { httpOnly: true, secure: production, sameSite: 'lax', path: '/', maxAge: sessionLifetimeMs });
      response.clearCookie(passkeyFlowCookie, { httpOnly: true, secure: production, sameSite: 'strict', path: '/' });
      return response.json({ user: safe });
    } catch (error) { return next(error); }
  });
  app.post('/api/auth/login', loginLimiter, async (request, response, next) => {
    try {
      const email = String(request.body.email || '').trim().toLowerCase(); const password = String(request.body.password || '');
      let user;
      if (context.dataSource === 'mongodb') {
        user = await User.findOne({ email });
        if (!user || !(await verifyPassword(password, user.passwordHash))) return response.status(401).json({ error: 'Email or password is incorrect.' });
      } else {
        user = context.demoUserStore.find((item) => item.email.toLowerCase() === email && item.password === password);
        if (!user) return response.status(401).json({ error: 'Email or password is incorrect.' });
      }
      if (user.active === false || user.approved === false) return response.status(403).json({ error: 'Your account is waiting for admin approval.' });
      const safe = cleanUser(user); const sessionId = randomBytes(16).toString('hex');
      const claim = await claimUserSession(safe.id, sessionId, request.body?.forceSession === true);
      if (claim.status === 'in-use') return response.status(409).json({ code: 'SESSION_IN_USE', error: 'This account is already signed in on another device.' });
      if (claim.status !== 'claimed') return response.status(403).json({ error: 'Your account is inactive or awaiting approval.' });
      const token = await signSession(user, sessionId, claim.sessionExpiresAt);
      try { await createUserSession(safe, sessionId, claim.sessionExpiresAt); }
      catch (error) { await releaseUserSession(safe.id, sessionId); throw error; }
      response.cookie(sessionCookie, token, { httpOnly: true, secure: production, sameSite: 'lax', path: '/', maxAge: sessionLifetimeMs });
      return response.json({ user: safe });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/auth/register', loginLimiter, async (request, response, next) => {
    try {
      const name = String(request.body.name || '').trim();
      const phone = String(request.body.phone || '').trim();
      const email = String(request.body.email || '').trim().toLowerCase();
      const password = String(request.body.password || '');
      const role = request.body.role;
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      if (name.length < 2 || name.length > 120) return response.status(400).json({ error: 'Enter your full name.' });
      if (!/^\+?[0-9 ()-]{7,25}$/.test(phone)) return response.status(400).json({ error: 'Enter a valid phone number.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return response.status(400).json({ error: 'Enter a valid email address.' });
      if (password.length < 12) return response.status(400).json({ error: 'Use a password with at least 12 characters.' });
      if (!['Packer', 'Store Manager', 'Sales Person'].includes(role) || !['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose Packer, Sales Person, or Store Manager and select your warehouse.' });
      if (context.dataSource === 'mongodb') {
        await User.create({ name, phone, email, role, warehouse, approved: false, active: false, passwordHash: await bcrypt.hash(password, 12) });
      } else {
        if (context.demoUserStore.some((user) => user.email.toLowerCase() === email)) return response.status(409).json({ error: 'An account with this email already exists.' });
        context.demoUserStore.push({ id: `u-${Date.now()}`, name, phone, email, role, warehouse, password, approved: false, active: false });
      }
      return response.status(201).json({ message: 'Registration received. An admin must approve your account before you can sign in.' });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/auth/logout', requireAuth, async (request, response, next) => {
    try { await endUserSession(request.sessionId, 'logout'); await releaseUserSession(request.user.id, request.sessionId); response.clearCookie(sessionCookie, { httpOnly: true, secure: production, sameSite: 'lax', path: '/' }); return response.status(204).end(); }
    catch (error) { return next(error); }
  });
  app.get('/api/auth/me', requireAuth, (request, response) => response.json({ user: request.user }));
  app.post('/api/auth/heartbeat', requireAuth, async (request, response, next) => {
    try {
      const renewed = await updateUserSessionHeartbeat(request.sessionId);
      if (!renewed) {
        return response.status(401).json({ code: 'SESSION_REPLACED', error: 'This session is no longer active. Sign in again to continue.' });
      }
      return response.json({ ok: true, resumed: false, at: new Date().toISOString() });
    }
    catch (error) { return next(error); }
  });
  
  app.get('/api/users', requireAuth, requireAdmin, async (_request, response, next) => {
    try {
      const users = context.dataSource === 'mongodb' ? await User.find().select('name phone email role warehouse approved active').sort({ name: 1 }).lean() : context.demoUserStore;
      response.json({ items: users.map(cleanUser) });
    } catch (error) { next(error); }
  });
  
  app.get('/api/users/packers', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const warehouse = String(request.query.warehouse || '').toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose a valid warehouse for the packer list.' });
      const items = context.dataSource === 'mongodb'
        ? await User.find({ active: true, approved: { $ne: false }, role: 'Packer', warehouse }).select('name phone email role warehouse').sort({ name: 1 }).lean()
        : context.demoUserStore.filter((user) => user.role === 'Packer' && user.approved !== false && user.active !== false && user.warehouse === warehouse);
      return response.json({ items: items.map(cleanUser) });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/users', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      const name = String(request.body.name || '').trim(); const email = String(request.body.email || '').trim().toLowerCase();
      const role = request.body.role;
      const phone = String(request.body.phone || '').trim();
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      if (!name || !email || !['Admin', 'Store Manager', 'Sales Person', 'Packer'].includes(role)) return response.status(400).json({ error: 'Name, email and a valid role are required.' });
      if (role !== 'Admin' && !['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose a warehouse for this account.' });
      if (context.dataSource === 'mongodb') {
        const temporaryPassword = String(request.body.password || randomBytes(12).toString('base64url'));
        const user = await User.create({ name, phone, email, role, warehouse: warehouse || undefined, approved: true, active: true, passwordHash: await bcrypt.hash(temporaryPassword, 12) });
        return response.status(201).json({ user: cleanUser(user), temporaryPassword });
      }
      if (context.demoUserStore.some((item) => item.email.toLowerCase() === email)) return response.status(409).json({ error: 'This email already has an account.' });
      const user = { id: `u-${Date.now()}`, name, phone, email, role, warehouse, approved: true, active: true, password: request.body.password || randomBytes(12).toString('base64url') };
      context.demoUserStore.push(user); return response.status(201).json({ user: cleanUser(user), temporaryPassword: user.password });
    } catch (error) { next(error); }
  });
  
  const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: request => `admin-password-reset:${request.user.id}`,
    message: { error: 'Too many password reset attempts. Try again later.' },
  });
  app.patch('/api/users/:id/password', requireAuth, requireAdmin, passwordResetLimiter, async (request, response, next) => {
    try {
      const password = request.body?.password;
      const adminPassword = request.body?.adminPassword;
      if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
        return response.status(400).json({ error: 'Use at least 12 characters and no more than 72 UTF-8 bytes for the new password.' });
      }
      if (typeof adminPassword !== 'string' || !adminPassword || Buffer.byteLength(adminPassword, 'utf8') > 72) {
        return response.status(400).json({ error: 'Enter your current admin password to confirm.' });
      }
      const targetId = String(request.params.id || '');
      if (context.dataSource === 'mongodb' && !mongoose.isValidObjectId(targetId)) return response.status(404).json({ error: 'Team member not found.' });
      const admin = context.dataSource === 'mongodb' ? await User.findById(request.user.id).select('passwordHash role active approved').lean()
        : context.demoUserStore.find(user => user.id === request.user.id);
      const verified = admin && admin.role === 'Admin' && admin.active !== false && admin.approved !== false &&
        (context.dataSource === 'mongodb' ? await verifyPassword(adminPassword, admin.passwordHash) : admin.password === adminPassword);
      if (!verified) return response.status(403).json({ error: 'Your admin password could not be verified.' });
      let target;
      if (context.dataSource === 'mongodb') {
        const passwordHash = await bcrypt.hash(password, 12);
        target = await User.findByIdAndUpdate(targetId, { $set: { passwordHash, activeSessionId: null, sessionExpiresAt: null } }, { returnDocument: 'before' }).select('name activeSessionId').lean();
      } else {
        target = context.demoUserStore.find(user => user.id === targetId);
        if (target) { target.password = password; }
      }
      if (!target) return response.status(404).json({ error: 'Team member not found.' });
      if (context.dataSource !== 'mongodb') { const sessionId = target.activeSessionId; target.activeSessionId = null; target.sessionExpiresAt = null;
        try { await endUserSession(sessionId, 'admin_password_reset'); } catch (error) { console.warn('Could not record password reset session end:', error.message); }
      } else {
        try { await endUserSession(target.activeSessionId, 'admin_password_reset'); } catch (error) { console.warn('Could not record password reset session end:', error.message); }
      }
      if (targetId === request.user.id) response.clearCookie(sessionCookie, { httpOnly: true, secure: production, sameSite: 'lax', path: '/' });
      return response.json({ ok: true });
    } catch (error) { return next(error); }
  });

  app.patch('/api/users/:id/role', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      const role = request.body.role;
      if (!['Admin', 'Store Manager', 'Sales Person', 'Packer'].includes(role)) return response.status(400).json({ error: 'Unknown role.' });
      let user;
      if (context.dataSource === 'mongodb') user = await User.findByIdAndUpdate(request.params.id, { role }, { new: true, runValidators: true }).select('name phone email role warehouse approved active');
      else { user = context.demoUserStore.find((item) => item.id === request.params.id); if (user) user.role = role; }
      if (!user) return response.status(404).json({ error: 'Team member not found.' });
      return response.json({ user: cleanUser(user) });
    } catch (error) { return next(error); }
  });
  
  app.patch('/api/users/:id/approval', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      if (request.body.approved !== true) return response.status(400).json({ error: 'Approval can only be granted by an admin.' });
      let user;
      if (context.dataSource === 'mongodb') user = await User.findOneAndUpdate({ _id: request.params.id, approved: false }, { approved: true, active: true }, { new: true }).select('name phone email role warehouse approved active');
      else { user = context.demoUserStore.find((item) => item.id === request.params.id); if (user?.approved === false) { user.approved = true; user.active = true; } else user = null; }
      if (!user) return response.status(404).json({ error: 'Pending account not found.' });
      return response.json({ user: cleanUser(user) });
    } catch (error) { return next(error); }
  });
  
  app.patch('/api/users/:id/warehouse', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose KG, SPB, BG or PB.' });
      let user;
      if (context.dataSource === 'mongodb') user = await User.findByIdAndUpdate(request.params.id, { warehouse }, { new: true, runValidators: true }).select('name phone email role warehouse approved active');
      else { user = context.demoUserStore.find((item) => item.id === request.params.id); if (user) user.warehouse = warehouse; }
      if (!user) return response.status(404).json({ error: 'Team member not found.' });
      return response.json({ user: cleanUser(user) });
    } catch (error) { return next(error); }
  });
  
  app.delete('/api/users/:id', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      const userId = String(request.params.id);
      if (userId === request.user.id) return response.status(409).json({ error: 'You cannot delete the account you are currently using.' });
      if (context.dataSource !== 'mongodb') {
        const index = context.demoUserStore.findIndex((user) => user.id === userId);
        if (index < 0) return response.status(404).json({ error: 'Team member not found.' });
        if (context.demoUserStore[index].role === 'Admin' && context.demoUserStore.filter((user) => user.role === 'Admin' && user.active !== false).length <= 1) return response.status(409).json({ error: 'Keep at least one active admin account.' });
        const [deleted] = context.demoUserStore.splice(index, 1);
        context.demoPushSubscriptions = context.demoPushSubscriptions.filter((subscription) => subscription.userId !== userId);
        return response.json({ deleted: true, user: cleanUser(deleted) });
      }
      if (!mongoose.isValidObjectId(userId)) return response.status(404).json({ error: 'Team member not found.' });
      const user = await User.findById(userId).select('name email role active').lean();
      if (!user) return response.status(404).json({ error: 'Team member not found.' });
      if (user.role === 'Admin' && user.active !== false && await User.countDocuments({ role: 'Admin', active: { $ne: false }, _id: { $ne: user._id } }) === 0) {
        return response.status(409).json({ error: 'Keep at least one active admin account.' });
      }
      const openAssignedOrder = await Order.exists({ assignedTo: userId, status: { $in: ['ready_to_pack', 'accepted', 'packing'] } });
      if (openAssignedOrder) return response.status(409).json({ error: 'This member still has open packing orders. Complete or cancel those orders before deleting the account.' });
      const now = new Date();
      const sessions = await UserSession.find({ userId, endedAt: null }).select('sessionId loginAt').lean();
      if (sessions.length) await UserSession.bulkWrite(sessions.map((session) => ({ updateOne: {
        filter: { sessionId: session.sessionId, endedAt: null },
        update: { $set: { endedAt: now, durationSeconds: Math.max(0, Math.floor((now.getTime() - new Date(session.loginAt).getTime()) / 1000)), endReason: 'admin_removed', expiresAt: new Date(now.getTime() + auditRetentionMs) } },
      } })));
      await PushSubscription.deleteMany({ userId });
      await User.deleteOne({ _id: user._id });
      return response.json({ deleted: true, user: cleanUser(user) });
    } catch (error) { return next(error); }
  });
  
}
