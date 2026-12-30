import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAuthRoutes } from './auth.js';
import { createPermissions } from '../middleware/permissions.js';
import { isAdmin } from '../middleware/roles.js';

function setup() {
  const routes = {};
  const app = Object.fromEntries(['get', 'post', 'patch', 'delete'].map(method => [method, (path, ...handlers) => { routes[method + ' ' + path] = handlers; }]));
  const users = [
    { id: 'admin', name: 'Admin', role: 'Admin', password: 'admin-password', active: true },
    { id: 'seller', name: 'Seller', role: 'Sales Person', password: 'old-password', activeSessionId: 'session-1' },
  ];
  const ended = [];
  registerAuthRoutes({ app, dataSource: 'demo', demoUserStore: users, isAdmin, ...createPermissions({ isAdmin }),
    requireAuth: (req, res, next) => req.user ? next() : res.status(401).json({}),
    rateLimit: () => (_req, _res, next) => next(),
    endUserSession: async (...args) => ended.push(args), sessionCookie: 'session', production: false });
  const call = async (user, id, body) => {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; }, clearCookie() { this.cleared = true; } };
    const handlers = routes['patch /api/users/:id/password'];
    const dispatch = async index => handlers[index]({ user, params: { id }, body }, res, error => {
      if (error) throw error;
      return dispatch(index + 1);
    });
    await dispatch(0);
    return res;
  };
  return { call, users, ended };
}

test('password reset requires an admin, reauthentication and a valid password', async () => {
  const { call, users } = setup();
  const body = { password: 'new-password-123', adminPassword: 'admin-password' };
  assert.equal((await call(users[1], 'seller', body)).code, 403);
  assert.equal((await call(users[0], 'seller', { ...body, adminPassword: 'wrong' })).code, 403);
  assert.equal((await call(users[0], 'seller', { ...body, password: 'short' })).code, 400);
  assert.equal((await call(users[0], 'seller', { ...body, password: 'é'.repeat(40) })).code, 400);
  assert.equal(users[1].password, 'old-password');
});

test('reset revokes the target session and never returns the password', async () => {
  const { call, users, ended } = setup();
  const res = await call(users[0], 'seller', { password: 'new-password-123', adminPassword: 'admin-password' });
  assert.deepEqual(res.body, { ok: true });
  assert.equal(users[1].password, 'new-password-123');
  assert.equal(users[1].activeSessionId, null);
  assert.deepEqual(ended, [['session-1', 'admin_password_reset']]);
  const self = await call(users[0], 'admin', { password: 'new-admin-password', adminPassword: 'admin-password' });
  assert.equal(self.cleared, true);
});
