import { hasManagerPermission, normalizeManagerPermissions } from '../../shared/manager-permissions.js';

// Shared endpoints remain available for their other workflows. Account-linked
// invoice and payment requests are checked against the account by their handlers.
export function managerPermissionForRequest(method, path, query = {}, body = {}) {
  const p = path.split('?')[0].toLowerCase().replace(/\/+$/, '');
  if (/^\/api\/return-invoices(?:\/|$)/.test(p)) return 'accounts';
  if (/^\/api\/admin\/(deletion-preview|deletions)\/products\//.test(p)
    || (method === 'DELETE' && /^\/api\/products\/[^/]+$/.test(p))) return 'deleteProducts';
  if (query.accountId && (/^\/api\/invoices\/(sales|purchases)\/[^/]+(?:\/archive)?$/.test(p)
    || /^\/api\/orders\/[^/]+\/print-categories$/.test(p))) return 'accounts';
  if (/^\/api\/accounts(?:\/|$)/.test(p)) return method === 'GET' && p === '/api/accounts' && query.select === '1' ? null : 'accounts';
  if (/^\/api\/credit-buyers(?:\/|$)/.test(p)) return 'creditBuyers';
  if (method === 'POST' && p === '/api/orders') return 'createSales';
  if (/^\/api\/stock-transfers(?:\/|$)/.test(p)) return 'internalTransfers';
  if ((method === 'POST' && (p === '/api/products' || p === '/api/products/import' || /^\/api\/products\/[^/]+\/local-fitments$/.test(p)))
    || (method === 'PUT' && /^\/api\/products\/[^/]+$/.test(p))) return 'manageProducts';
  if (/^\/api\/purchases(?:\/|$)/.test(p)) {
    if (method === 'POST' && /^\/api\/purchases\/[^/]+\/payments$/.test(p) && body.accountId) return 'accounts';
    return 'purchases';
  }
  if (/^\/api\/transactions(?:\/|$)/.test(p)) return 'transactions';
  return null;
}

export function withManagerPermissions(requireAuth, loadSystemSettings) {
  return (request, response, next) => requireAuth(request, response, async () => {
    if (request.user?.role !== 'Store Manager') return next();
    const key = managerPermissionForRequest(request.method, request.path, request.query, request.body);
    const assistant = request.path.toLowerCase().replace(/\/+$/, '') === '/api/inventory-assistant';
    if (!key && !assistant) return next();
    try {
      const permissions = normalizeManagerPermissions((await loadSystemSettings()).managerPermissions);
      request.user.managerPermissions = permissions;
      if (key && !hasManagerPermission(request.user, key, permissions))
        return response.status(403).json({ code: 'PERMISSION_DISABLED', error: 'This permission is disabled by your administrator.' });
      return next();
    } catch (error) { return next(error); }
  });
}
