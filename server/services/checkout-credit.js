import { creditBalance } from './credit-buyers.js';

const nameKey = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const phoneKey = value => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
};
const gstKey = value => String(value || '').replace(/\s/g, '').toUpperCase();
export const escapeCreditRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function checkoutCreditQuery(customer = {}) {
  const name = nameKey(customer.name).slice(0, 160);
  const phone = phoneKey(customer.phone);
  const gstin = gstKey(customer.gstin).slice(0, 20);
  const alternatives = [];
  if (name) alternatives.push({ 'customer.name': { $regex: '^\\s*' + name.split(' ').map(escapeCreditRegex).join('\\s+') + '\\s*$', $options: 'i' } });
  if (phone) alternatives.push({ 'customer.phone': { $regex: phone.split('').join('\\D*') + '\\D*$', $options: 'i' } });
  if (gstin) alternatives.push({ 'customer.gstin': { $regex: '^\\s*' + gstin.split('').map(escapeCreditRegex).join('\\s*') + '\\s*$', $options: 'i' } });
  return { name, phone, gstin, alternatives };
}

export function isActiveCredit(order) {
  return Boolean(order.creditSale || order.paymentMethod === 'credit') && !['cancelled', 'rejected', 'pending_approval'].includes(order.status) && order.paymentStatus !== 'refunded';
}

export async function loadCreditOrderMetadata(context, scope, includePending = false) {
  if (context.dataSource === 'mongodb') {
    return context.Order.find({ ...scope, $or: [{ creditSale: true }, { paymentMethod: 'credit' }],
      status: { $nin: includePending ? ['cancelled', 'rejected'] : ['cancelled', 'rejected', 'pending_approval'] }, paymentStatus: { $ne: 'refunded' } })
      .select('customer customerAccountId creditBuyerId creditLimitPaise creditSale paymentMethod paymentLinkPreference paymentStatus status total amountPaid createdAt orderNumber invoiceNumber creditDueDate')
      .maxTimeMS(10000).lean();
  }
  return (context.demoOrders || []).filter(order => Object.entries(scope).every(([key, value]) => String(order[key]) === String(value)));
}

// Link orders by saved buyer ID, phone or GSTIN. Name-only records join a
// uniquely identified buyer only when the name has a single candidate.
export function groupCreditOrders(orders, includePending = false) {
  const groups = [];
  const byKey = new Map();
  const ordered = [...orders].filter(order => isActiveCredit(order) || (includePending && order.status === 'pending_approval' && (order.creditSale || order.paymentMethod === 'credit')))
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
  const idOf = order => String(order._id || order.id || '');
  const merge = (group, other) => { other.keys.forEach(key => { group.keys.add(key); byKey.set(key, group); }); other.orders.forEach(order => group.orders.push(order)); groups.splice(groups.indexOf(other), 1); };
  const unnamed = [];
  for (const order of ordered) {
    const customer = order.customer || {};
    const phone = phoneKey(customer.phone), gstin = gstKey(customer.gstin), id = idOf(order);
    if (!phone && !gstin && !order.creditBuyerId && !order.customerAccountId) { unnamed.push(order); continue; }
    const keys = [id && 'id:' + id, order.creditBuyerId && 'id:' + order.creditBuyerId,
      order.customerAccountId && 'a:' + order.customerAccountId, phone && 'p:' + phone, gstin && 'g:' + gstin].filter(Boolean);
    const linked = [...new Set(keys.map(key => byKey.get(key)).filter(Boolean))];
    const group = linked[0] || { keys: new Set(), orders: [] };
    if (!linked.length) groups.push(group);
    keys.forEach(key => { group.keys.add(key); byKey.set(key, group); }); group.orders.push(order);
    linked.slice(1).forEach(other => merge(group, other));
  }
  const byName = new Map();
  const indexName = (name, group) => { if (!byName.has(name)) byName.set(name, new Set()); byName.get(name).add(group); };
  for (const group of groups) for (const order of group.orders) indexName(nameKey(order.customer?.name), group);
  for (const order of unnamed) {
    const name = nameKey(order.customer?.name);
    const candidates = [...(byName.get(name) || [])];
    const group = byKey.get('id:' + idOf(order)) || byKey.get('n:' + name)
      || (candidates.length === 1 ? candidates[0] : { keys: new Set(['n:' + name]), orders: [] });
    if (!groups.includes(group)) { groups.push(group); byKey.set('n:' + name, group); }
    byKey.set('id:' + idOf(order), group); indexName(name, group);
    group.orders.push(order);
  }
  return groups.map(group => {
    group.orders.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
    const rootId = group.orders.find(order => order.creditBuyerId)?.creditBuyerId;
    const root = group.orders.find(order => idOf(order) === rootId) || group.orders[0];
    const phone = group.orders.map(order => phoneKey(order.customer?.phone)).find(Boolean) || '';
    return { id: rootId || idOf(root), name: root.customer?.name || 'Buyer', phone, orders: group.orders };
  });
}

export function checkoutCreditMatches(orders, identity) {
  return groupCreditOrders(orders).flatMap(group => {
    const outstanding = group.orders.filter(order => creditBalance(order) > 0);
    const hasLimit = group.orders.some(order => order.creditLimitPaise != null);
    const matched = (hasLimit ? group.orders : outstanding).filter(order => {
      const customer = order.customer || {};
      return (identity.phone && phoneKey(customer.phone) === identity.phone) || (identity.gstin && gstKey(customer.gstin) === identity.gstin)
        || (identity.name && nameKey(customer.name) === identity.name);
    });
    if (!matched.length) return [];
    const strong = matched.some(order => (identity.phone && phoneKey(order.customer?.phone) === identity.phone) || (identity.gstin && gstKey(order.customer?.gstin) === identity.gstin));
    return [{ buyerOrderId: group.id, name: group.name, phoneEnding: group.phone.slice(-4),
      due: Math.round(outstanding.reduce((sum, order) => sum + creditBalance(order), 0) * 100) / 100,
      orders: outstanding.length, matchedBy: strong ? 'identifier' : 'name' }];
  });
}
