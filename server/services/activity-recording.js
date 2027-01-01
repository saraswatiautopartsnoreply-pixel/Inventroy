import { indiaDay } from '../../shared/sale-dates.js';

export function createActivityServices(dependencies, state, services) {
  const { randomBytes, ActivityEvent, auditRetentionMs, gstRate } = dependencies;

  function activityEvent(type, order, actor) {
    const value = typeof order.toObject === 'function' ? order.toObject() : order;
    const orderId = String(value._id || value.id);
    const now = new Date();
    return {
      eventKey: `${type}:${orderId}`, type, actorId: actor.id, actorName: actor.name, actorRole: actor.role,
      warehouse: value.warehouse, orderId, orderNumber: value.orderNumber, customerName: value.customer?.name || '',
      source: value.source || 'manual', items: (value.items || []).map((item) => ({ sku: item.sku, name: item.name, unit: item.unit || 'PCS', quantity: item.quantity, unitPrice: item.unitPrice, lineTotal: item.lineTotal, gstIncluded: Boolean(item.gstIncluded), noGst: Boolean(item.noGst), complimentarySale: Boolean(item.complimentarySale), gstRate: item.gstRate, gstAmount: Number(item.gstAmount || 0) })),
      saleDate: type === 'sale_created' && value.saleDate && value.saleDate !== indiaDay(now) ? value.saleDate : '',
      total: Number(value.total || 0), occurredAt: now, expiresAt: new Date(Date.now() + auditRetentionMs),
    };
  }
  async function recordActivityEvent(type, order, actor, mongoSession) {
    const record = activityEvent(type, order, actor);
    if (state.dataSource === 'mongodb') {
      if (mongoSession) await ActivityEvent.create([record], { session: mongoSession });
      else await ActivityEvent.updateOne({ eventKey: record.eventKey }, { $setOnInsert: record }, { upsert: true });
      return;
    }
    if (!state.demoActivityEvents.some((event) => event.eventKey === record.eventKey)) state.demoActivityEvents.unshift({ ...record, id: `evt-${randomBytes(8).toString('hex')}` });
  }
  async function recordPartSearchEvent(actor, query, warehouse, resultCount) {
    const now = new Date();
    const eventKey = `part_search:${actor.id}:${now.toISOString().slice(0, 10)}`;
    const record = { eventKey, type: 'part_search', actorId: actor.id, actorName: actor.name, actorRole: actor.role, warehouse: warehouse === 'ALL' ? '' : warehouse, orderId: '', orderNumber: '', searchQuery: String(query).slice(0, 100), resultCount: Number(resultCount || 0), items: [], total: 0, occurredAt: now, expiresAt: new Date(now.getTime() + auditRetentionMs) };
    if (state.dataSource === 'mongodb') await ActivityEvent.updateOne({ eventKey }, { $set: { actorName: record.actorName, actorRole: record.actorRole, warehouse: record.warehouse, searchQuery: record.searchQuery, resultCount: record.resultCount, occurredAt: now, expiresAt: record.expiresAt }, $setOnInsert: { eventKey, type: record.type, actorId: record.actorId, orderId: '', orderNumber: '', items: [], total: 0 }, $inc: { searchCount: 1 } }, { upsert: true });
    else {
      const existing = state.demoActivityEvents.find((event) => event.eventKey === eventKey);
      if (existing) { Object.assign(existing, record); existing.searchCount = Number(existing.searchCount || 0) + 1; }
      else state.demoActivityEvents.unshift({ ...record, searchCount: 1, id: `evt-${randomBytes(8).toString('hex')}` });
    }
  }

  return { activityEvent, recordActivityEvent, recordPartSearchEvent };
}
