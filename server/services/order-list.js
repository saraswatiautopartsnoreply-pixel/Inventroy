import { createHash } from 'node:crypto';

const warehouses = ['KG', 'SPB', 'BG', 'PB'];
const statuses = ['pending_approval', 'rejected', 'ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed', 'cancelled'];
const periods = { '24h': 86400000, '30d': 30 * 86400000, '90d': 90 * 86400000 };
export function orderReadScope(user) {
  if (user?.role === 'Admin') return {};
  if (user?.role === 'Sales Person' && user.id) return { createdById: user.id };
  if (user?.role === 'Store Manager' && warehouses.includes(user.warehouse)) return { warehouse: user.warehouse };
  if (user?.role === 'Packer' && user.id && warehouses.includes(user.warehouse)) return { assignedTo: user.id, warehouse: user.warehouse };
  return null;
}

export function orderListFilters(query, scope, now = Date.now()) {
  const warehouse = String(query.warehouse || 'all'), status = String(query.status || 'all'), period = String(query.period || '24h');
  if ((warehouse !== 'all' && (!warehouses.includes(warehouse) || (scope.warehouse && warehouse !== scope.warehouse)))
    || (status !== 'all' && !statuses.includes(status)) || !Object.hasOwn(periods, period)) return null;
  const base = { ...scope, ...(warehouse === 'all' ? {} : { warehouse }),
    ...(query.packing === '1' ? { status: { $in: ['ready_to_pack', 'accepted', 'packing'] }, createdAt: { $gte: new Date(now - periods[period]) } }
      : { $or: [{ status: 'pending_approval' }, { createdAt: { $gte: new Date(now - periods[period]) } }] }) };
  const filter = { ...base };
  if (status !== 'all') {
    if (base.status && !base.status.$in.includes(status)) return { base, filter: { ...base, status: { $in: [] } } };
    filter.status = status;
  }
  return { base, filter };
}

export function matchesOrderFilter(order, filter) {
  return Object.entries(filter).every(([key, value]) => key === '$or'
    ? value.some(part => matchesOrderFilter(order, part))
    : value && typeof value === 'object' && '$in' in value ? value.$in.includes(order[key])
      : value && typeof value === 'object' && '$gte' in value ? +new Date(order[key]) >= +value.$gte
        : String(order[key]) === String(value));
}

export async function orderRevision(context, scope, variant = '') {
  // A global watermark also invalidates the old warehouse/assignee when an
  // order moves out of its scope. The scope remains part of the opaque tag.
  const latest = context.dataSource === 'mongodb'
    ? await context.Order.findOne({}).sort({ updatedAt: -1, _id: -1 }).select('_id updatedAt createdAt').lean()
    : (context.demoOrders || []).toSorted((a, b) =>
      new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
  return '"' + createHash('sha256').update(JSON.stringify([scope, variant, latest?._id || latest?.id || '', latest?.updatedAt || latest?.createdAt || '']))
    .digest('base64url') + '"';
}
