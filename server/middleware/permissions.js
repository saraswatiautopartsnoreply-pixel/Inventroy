export function createPermissions(dependencies, state, services) {
  const { canManage, canInquire, isAdmin } = dependencies;

  function requireManager(request, response, next) {
    if (!canManage(request.user)) return response.status(403).json({ error: 'Store manager access required.' });
    return next();
  }
  function requireInquiry(request, response, next) {
    if (!canInquire(request.user)) return response.status(403).json({ error: 'Store manager or sales person access required.' });
    return next();
  }
  function requireAdmin(request, response, next) {
    if (!isAdmin(request.user)) return response.status(403).json({ error: 'Admin access required.' });
    return next();
  }

  return { requireManager, requireInquiry, requireAdmin };
}
