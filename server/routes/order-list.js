import { matchesOrderFilter, orderListFilters, orderReadScope, orderRevision } from '../services/order-list.js';
import { BoundedCache } from '../services/search-cache.js';

export function registerOrderListRoutes(context) {
  const { app, requireAuth, Order, normalizeOrder } = context;
  const reads = new BoundedCache({ maxEntries: 128, maxBytes: 4 * 1024 * 1024 });
  const sharedRead = async (tag, load) => (await reads.getOrLoad(tag, 3000, load)).value;
  app.get('/api/orders/overview', requireAuth, async (req, res, next) => {
    try {
      const scope = orderReadScope(req.user);
      if (!scope || req.user.role === 'Packer') return res.status(403).json({ error: 'Overview access required.' });
      const now = Date.now(), ist = 330 * 60000;
      const today = new Date(Math.floor((now + ist) / 86400000) * 86400000 - ist);
      const since = new Date(now - 86400000);
      const tag = await orderRevision(context, scope, 'overview:' + Math.floor(now / 60000));
      res.set('Cache-Control', 'private, no-cache'); res.set('ETag', tag);
      if (req.get('If-None-Match') === tag) return res.status(304).end();
      const queueFilter = { ...scope, status: { $in: ['ready_to_pack', 'accepted', 'packing'] } };
      const data = await sharedRead(tag, async () => {
        let queue, todayStats, packingCount;
        if (context.dataSource === 'mongodb') {
          const [orders, stats, count] = await Promise.all([
            Order.find(queueFilter).sort({ createdAt: -1, _id: -1 }).limit(4).lean(),
            Order.aggregate([{ $match: { ...scope, createdAt: { $gte: today }, status: { $ne: 'cancelled' } } },
              { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$total' } } }]),
            Order.countDocuments({ ...queueFilter, createdAt: { $gte: since } }),
          ]);
          queue = orders; todayStats = stats[0] || { count: 0, total: 0 }; packingCount = count;
        } else {
          const orders = (context.demoOrders || []).filter(order => matchesOrderFilter(order, scope));
          const queued = orders.filter(order => matchesOrderFilter(order, queueFilter)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
          const sales = orders.filter(order => +new Date(order.createdAt) >= +today && order.status !== 'cancelled');
          queue = queued.slice(0, 4); packingCount = queued.filter(order => +new Date(order.createdAt) >= +since).length;
          todayStats = { count: sales.length, total: sales.reduce((sum, order) => sum + Number(order.total || 0), 0) };
        }
        return { queue: queue.map(normalizeOrder), todayCount: todayStats.count, todayTotal: todayStats.total, packingCount };
      });
      return res.json(data);
    } catch (error) { return next(error); }
  });
  app.get('/api/orders/counts', requireAuth, async (req, res, next) => {
    try {
      const scope = orderReadScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Order access required.' });
      const tag = await orderRevision(context, scope, 'counts:' + Math.floor(Date.now() / 60000));
      res.set('Cache-Control', 'private, no-cache'); res.set('ETag', tag);
      if (req.get('If-None-Match') === tag) return res.status(304).end();
      const data = await sharedRead(tag, async () => {
        const filter = { ...scope, createdAt: { $gte: new Date(Date.now() - 86400000) } };
        const rows = context.dataSource === 'mongodb'
          ? await Order.aggregate([{ $match: filter }, { $group: { _id: { status: '$status', source: '$source', assigned: { $ne: [{ $ifNull: ['$assignedTo', ''] }, ''] } }, count: { $sum: 1 } } }])
          : (context.demoOrders || []).filter(order => matchesOrderFilter(order, filter)).map(order => ({ _id: { status: order.status, source: order.source, assigned: Boolean(order.assignedTo) }, count: 1 }));
        let orders = 0, website = 0;
        for (const row of rows) {
          if (req.user.role !== 'Packer' || ['ready_to_pack', 'accepted', 'packing'].includes(row._id.status)) orders += row.count;
          if (row._id.source === 'woocommerce' && row._id.status === 'ready_to_pack' && !row._id.assigned) website += row.count;
        }
        return { orders, website };
      });
      return res.json(data);
    } catch (error) { return next(error); }
  });
  app.get('/api/orders/paged', requireAuth, async (req, res, next) => {
    try {
      const scope = orderReadScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Order access required.' });
      const filters = orderListFilters(req.query, scope);
      if (!filters) return res.status(400).json({ error: 'Invalid order filters.' });
      const page = Math.min(1000000, Math.max(1, Math.floor(Number(req.query.page) || 1))), size = 30;
      // Minute buckets also refresh rolling date windows as orders age out.
      const variant = JSON.stringify([req.query.warehouse || 'all', req.query.status || 'all', req.query.period || '24h', req.query.packing || '', page, Math.floor(Date.now() / 60000)]);
      const tag = await orderRevision(context, scope, variant);
      res.set('Cache-Control', 'private, no-cache'); res.set('ETag', tag);
      if (req.get('If-None-Match') === tag) return res.status(304).end();
      const data = await sharedRead(tag, async () => {
        let items, groups, count;
        if (context.dataSource === 'mongodb') {
          [items, groups, count] = await Promise.all([
            Order.find(filters.filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(),
            Order.aggregate([{ $match: filters.base }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
            Order.countDocuments(filters.filter),
          ]);
          items = items.map(normalizeOrder);
        } else {
          const base = context.demoOrders.filter(item => matchesOrderFilter(item, filters.base));
          groups = Object.entries(base.reduce((out, item) => ({ ...out, [item.status]: (out[item.status] || 0) + 1 }), {})).map(([ _id, count ]) => ({ _id, count }));
          const all = base.filter(item => matchesOrderFilter(item, filters.filter)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
          count = all.length; items = all.slice((page - 1) * size, page * size).map(normalizeOrder);
        }
        if (req.user.role === 'Packer') items = items.map(order => order.items?.some(item => item.approvalStatus)
          ? { ...order, items: order.items.filter(item => item.approvalStatus === 'approved') } : order);
        const byStatus = Object.fromEntries(groups.map(group => [group._id, group.count]));
        return { items, page, pages: Math.max(1, Math.ceil(count / size)), count,
          summary: { total: Object.values(byStatus).reduce((a, b) => a + b, 0), ready: byStatus.ready_to_pack || 0,
            packing: (byStatus.accepted || 0) + (byStatus.packing || 0), fulfilled: (byStatus.packed || 0) + (byStatus.shipped || 0) + (byStatus.completed || 0) } };
      });
      // Packer responses omit unapproved lines before entering the shared cache.
      return res.json(data);
    } catch (error) { return next(error); }
  });
  app.get('/api/orders/revision', requireAuth, async (req, res, next) => {
    try {
      const scope = orderReadScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Order access required.' });
      const tag = await orderRevision(context, scope);
      res.set('Cache-Control', 'private, no-cache'); res.set('ETag', tag);
      if (req.get('If-None-Match') === tag) return res.status(304).end();
      return res.json({ revision: tag });
    } catch (error) { return next(error); }
  });
}
