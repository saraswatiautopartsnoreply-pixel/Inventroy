import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { managerPermissionForRequest, withManagerPermissions } from './manager-permissions.js';
import { defaultManagerPermissions, normalizeManagerPermissions, validManagerPermissions } from '../../shared/manager-permissions.js';

test('manager permission defaults preserve existing access and reject invalid settings', () => {
  const defaults = defaultManagerPermissions();
  assert.ok(Object.values(defaults).every(Boolean));
  assert.equal(normalizeManagerPermissions({ accounts: false }).accounts, false);
  assert.equal(normalizeManagerPermissions({ accounts: false }).creditBuyers, true);
  assert.equal(validManagerPermissions(defaults), true);
  assert.equal(validManagerPermissions({ ...defaults, accounts: 'false' }), false);
  assert.equal(validManagerPermissions({ ...defaults, unknown: true }), false);
  assert.equal(validManagerPermissions({ accounts: false }), false);
});

test('permission mapping covers shared workflows and destructive routes', () => {
  assert.equal(managerPermissionForRequest('DELETE', '/API/Products/abc/'), 'deleteProducts');
  assert.equal(managerPermissionForRequest('GET', '/api/admin/deletion-preview/products/abc'), 'deleteProducts');
  assert.equal(managerPermissionForRequest('POST', '/api/orders'), 'createSales');
  assert.equal(managerPermissionForRequest('POST', '/api/products/import'), 'manageProducts');
  assert.equal(managerPermissionForRequest('GET', '/api/accounts', { select: '1' }), null);
  assert.equal(managerPermissionForRequest('GET', '/api/invoices/purchases/p1', { accountId: 'a1' }), 'accounts');
  assert.equal(managerPermissionForRequest('POST', '/api/purchases/p1/payments', {}, { accountId: 'a1' }), 'accounts');
  assert.equal(managerPermissionForRequest('POST', '/api/stock-transfers/t1/review'), 'internalTransfers');
  assert.equal(managerPermissionForRequest('GET', '/api/credit-buyers/groups'), 'creditBuyers');
});

test('server checks current permissions on every protected request', async () => {
  let permissions = { ...defaultManagerPermissions(), accounts: false };
  let role = 'Store Manager';
  const app = express();
  const auth = (req, res, next) => { req.user = { role }; return next(); };
  const guarded = withManagerPermissions(auth, async () => ({ managerPermissions: permissions }));
  app.get('/api/accounts', guarded, (_req, res) => res.json({ ok: true }));
  app.delete('/api/products/:id', guarded, (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  try {
    assert.equal((await fetch(url + '/api/accounts')).status, 403);
    assert.equal((await fetch(url + '/API/products/p1/', { method: 'DELETE' })).status, 200);
    permissions = { ...permissions, accounts: true, deleteProducts: false };
    assert.equal((await fetch(url + '/api/accounts')).status, 200);
    assert.equal((await fetch(url + '/api/products/p1', { method: 'DELETE' })).status, 403);
    role = 'Admin';
    assert.equal((await fetch(url + '/api/products/p1', { method: 'DELETE' })).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
