export function createPasskeyServices(dependencies, state, services) {
  const { createHash, randomBytes, path, PasskeyCredential, PasskeyChallenge, app, production, host, passkeyFlowCookie, passkeyChallengeTtlMs, demoPasskeyChallenges } = dependencies;

  function passkeyRelyingParty(request) {
    const requestOrigin = String(request.get('origin') || '').trim();
    const configuredOrigin = String(process.env.PASSKEY_ORIGIN || '').trim().replace(/\/$/, '');
    const origin = configuredOrigin || requestOrigin || `${request.protocol}://${request.get('host')}`;
    const parsedOrigin = new URL(origin);
    const rpID = String(process.env.PASSKEY_RP_ID || parsedOrigin.hostname).trim().toLowerCase();
    if (parsedOrigin.protocol !== 'https:' && parsedOrigin.hostname !== 'localhost' && parsedOrigin.hostname !== '127.0.0.1') {
      throw Object.assign(new Error('Passkeys require HTTPS. Open the secure app URL and try again.'), { status: 400 });
    }
    if (requestOrigin && configuredOrigin && requestOrigin.replace(/\/$/, '') !== configuredOrigin) {
      throw Object.assign(new Error('This app address does not match the configured passkey domain.'), { status: 400 });
    }
    if (parsedOrigin.hostname !== rpID && !parsedOrigin.hostname.endsWith(`.${rpID}`)) {
      throw Object.assign(new Error('The configured passkey domain does not match this app address.'), { status: 500 });
    }
    return { rpID, origin };
  }
  function passkeyFlowId(request, response, create = false) {
    let value = request.cookies?.[passkeyFlowCookie];
    if (!value && create) {
      value = randomBytes(32).toString('base64url');
      response.cookie(passkeyFlowCookie, value, { httpOnly: true, secure: production, sameSite: 'strict', path: '/', maxAge: passkeyChallengeTtlMs });
    }
    return value ? createHash('sha256').update(value).digest('hex') : '';
  }
  async function storePasskeyChallenge(flowId, type, challenge, userId = '', userHandle = '') {
    const expiresAt = new Date(Date.now() + passkeyChallengeTtlMs);
    if (state.dataSource === 'mongodb') {
      await PasskeyChallenge.deleteOne({ flowId, type });
      await PasskeyChallenge.create({ flowId, type, challenge, userId, userHandle, expiresAt });
    } else demoPasskeyChallenges.set(`${flowId}:${type}`, { challenge, userId, userHandle, expiresAt });
  }
  async function consumePasskeyChallenge(flowId, type) {
    if (!flowId) return null;
    if (state.dataSource === 'mongodb') return PasskeyChallenge.findOneAndDelete({ flowId, type, expiresAt: { $gt: new Date() } }).lean();
    const key = `${flowId}:${type}`;
    const stored = demoPasskeyChallenges.get(key);
    demoPasskeyChallenges.delete(key);
    return stored && stored.expiresAt > new Date() ? stored : null;
  }
  async function listPasskeysForUser(userId) {
    if (state.dataSource === 'mongodb') return PasskeyCredential.find({ userId }).sort({ createdAt: -1 }).lean();
    return state.demoUserStore.find((user) => user.id === userId)?.passkeys || [];
  }
  async function findPasskeyByCredentialId(credentialId) {
    if (state.dataSource === 'mongodb') return PasskeyCredential.findOne({ credentialId }).lean();
    for (const user of state.demoUserStore) {
      const credential = (user.passkeys || []).find((item) => item.credentialId === credentialId);
      if (credential) return { ...credential, userId: user.id };
    }
    return null;
  }
  async function savePasskeyForUser(userId, passkey) {
    if (state.dataSource === 'mongodb') return PasskeyCredential.create({ userId, ...passkey });
    const user = state.demoUserStore.find((item) => item.id === userId);
    if (!user) throw Object.assign(new Error('Account was not found.'), { status: 404 });
    user.passkeys ||= [];
    if (user.passkeys.some((item) => item.credentialId === passkey.credentialId)) throw Object.assign(new Error('This passkey is already connected.'), { status: 409 });
    user.passkeys.push({ ...passkey, id: `passkey-${randomBytes(8).toString('hex')}`, createdAt: new Date() });
    return user.passkeys.at(-1);
  }
  async function removePasskeyForUser(userId, credentialId) {
    if (state.dataSource === 'mongodb') {
      const result = await PasskeyCredential.deleteOne({ userId, credentialId });
      return result.deletedCount > 0;
    }
    const user = state.demoUserStore.find((item) => item.id === userId);
    if (!user) return false;
    const before = (user.passkeys || []).length;
    user.passkeys = (user.passkeys || []).filter((item) => item.credentialId !== credentialId);
    return user.passkeys.length < before;
  }
  async function updatePasskeyCounter(passkey, counter) {
    const lastUsedAt = new Date();
    if (state.dataSource === 'mongodb') await PasskeyCredential.updateOne({ credentialId: passkey.credentialId }, { $set: { counter, lastUsedAt } });
    else {
      const user = state.demoUserStore.find((item) => item.id === passkey.userId);
      const credential = user?.passkeys?.find((item) => item.credentialId === passkey.credentialId);
      if (credential) { credential.counter = counter; credential.lastUsedAt = lastUsedAt; }
    }
  }

  return { passkeyRelyingParty, passkeyFlowId, storePasskeyChallenge, consumePasskeyChallenge, listPasskeysForUser, findPasskeyByCredentialId, savePasskeyForUser, removePasskeyForUser, updatePasskeyCounter };
}
