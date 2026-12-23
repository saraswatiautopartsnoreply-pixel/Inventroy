import { assistantScope, assistantTextRegex, assistantWindow, localAssistantPlan, validateAssistantPlan } from '../services/inventory-assistant.js';
import { cleanAgentAnswer, runInventoryAgent, validateAgentReport } from '../services/inventory-gemini-agent.js';
import { productSearchQueryTerms } from '../utils/productSearch.js';
import { formatTeamActivity, summarizeDemoTeam, teamActivityWindow, teamEventPipeline, teamSessionPipeline } from '../services/team-activity.js';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const number = value => Number(value || 0).toLocaleString('en-IN');
const periodLabel = { today: 'today', yesterday: 'yesterday', '7d': 'the last 7 days', '30d': 'the last 30 days', '90d': 'the last 90 days', '180d': 'the last 180 days', all: 'all available history' };

function productMatch(product, prefix = '', categorySkus = []) {
  if (!product) return null;
  const match = assistantTextRegex(product);
  return { $or: [{ [prefix + 'sku']: match }, { [prefix + 'name']: match }, ...(categorySkus.length ? [{ [prefix + 'sku']: { $in: categorySkus } }] : [])] };
}

export function formatTransactions(events, orders, packedEvents, plan) {
  const byNumber = new Map(orders.map(order => [order.orderNumber, order]));
  const packedById = new Map(packedEvents.map(event => [event.orderId, event.actorName]));
  const query = String(plan.product || '').toLowerCase();
  const rows = [];
  for (const event of events.slice(0, plan.intent === 'last_sale' ? 1 : 20)) {
    const order = byNumber.get(event.orderNumber);
    const packer = packedById.get(event.orderId) || order?.packedBy
      || order?.statusHistory?.find(entry => entry.status === 'packed')?.userName
      || (order && ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status) ? 'Not packed yet' : 'Not recorded');
    const date = new Date(event.occurredAt);
    const when = Number.isNaN(+date) ? 'Date not recorded' : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
    for (const item of event.items || []) {
      if (query && !(isPartNumber(query) ? String(item.sku || '').toLowerCase() === query
        : [item.sku, item.name].some(value => String(value || '').toLowerCase().includes(query)))) continue;
      const price = item.unitPrice == null ? 'Price not recorded' : money(item.unitPrice) + ' / ' + (item.unit || 'PCS');
      const gst = item.gstRate == null ? '' : ' · GST ' + item.gstRate + '% ' + (item.gstIncluded ? 'included' : 'added');
      rows.push({ label: item.name || item.sku, value: price,
        detail: [item.sku, event.orderNumber, when, event.warehouse, 'Qty ' + item.quantity,
          'Sold by ' + (event.actorName || 'Not recorded'), 'Packed by ' + packer].filter(Boolean).join(' · ') + gst });
    }
  }
  return { answer: rows.length ? (plan.intent === 'last_sale' ? 'Latest recorded sale for ' : 'Recent sale records for ') + plan.product + '.'
    : 'No matching sale records found for ' + plan.product + '.',
    rows: rows.slice(0, 50), note: events.length > 20 || rows.length > 50 ? 'Showing the most recent matching records. Narrow the date range for more detail.' : 'Prices are recorded unit sale prices.' };
}

function isPartNumber(value) {
  return /^[a-z0-9./-]+$/i.test(value) && /\d/.test(value);
}

export function assistantSalesPipeline(plan, scope, period, categorySkus = []) {
  const match = { type: 'sale_created', ...scope, ...(period ? { occurredAt: period } : {}) };
  if (plan.seller) match.actorName = { $regex: `^${assistantTextRegex(plan.seller).$regex}$`, $options: 'i' };
  const itemMatch = productMatch(plan.product, 'items.', categorySkus);
  if (itemMatch) Object.assign(match, itemMatch);
  const pipeline = [{ $match: match }];
  if (plan.intent === 'sellers') return [...pipeline,
    { $group: { _id: '$actorId', name: { $first: '$actorName' }, orders: { $sum: 1 }, total: { $sum: '$total' } } },
    { $sort: { total: -1, orders: -1, _id: 1 } }, { $limit: 50 }];
  if (plan.intent === 'items') {
    pipeline.push({ $unwind: '$items' });
    if (itemMatch) pipeline.push({ $match: itemMatch });
    return [...pipeline, { $group: { _id: '$items.sku', name: { $first: '$items.name' }, units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
      { $sort: { units: -1, _id: 1 } }, { $limit: 51 }];
  }
  if (plan.intent === 'demand') {
    pipeline.push({ $unwind: '$items' });
    if (itemMatch) pipeline.push({ $match: itemMatch });
    return [...pipeline, { $group: { _id: '$items.sku', name: { $first: '$items.name' }, units: { $sum: '$items.quantity' } } },
      { $sort: { units: -1, _id: 1 } }, { $limit: 10 }];
  }
  if (itemMatch) return [...pipeline, { $unwind: '$items' }, { $match: itemMatch },
    { $facet: {
      summary: [
        { $group: { _id: '$_id', units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
        { $group: { _id: null, orders: { $sum: 1 }, units: { $sum: '$units' }, total: { $sum: '$total' } } },
      ],
      products: [
        { $group: { _id: '$items.sku', name: { $first: '$items.name' }, units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
        { $sort: { units: -1, _id: 1 } }, { $limit: 20 },
      ],
    } }];
  return [...pipeline, { $group: { _id: null, orders: { $sum: 1 }, total: { $sum: '$total' }, units: { $sum: { $sum: '$items.quantity' } } } }];
}

export function assistantPackerPipeline(scope, period) {
  return [
    { $match: { type: 'order_packed', ...scope, ...(period ? { occurredAt: period } : {}) } },
    { $sort: { occurredAt: -1 } },
    { $group: {
      _id: '$actorId', name: { $first: '$actorName' }, orders: { $sum: 1 },
      units: { $sum: { $sum: '$items.quantity' } }, lastPacked: { $first: '$occurredAt' },
      lastOrder: { $first: '$orderNumber' }, warehouse: { $first: '$warehouse' },
      items: { $first: { $slice: ['$items', 3] } },
    } },
    { $sort: { orders: -1, _id: 1 } }, { $limit: 51 },
  ];
}

export function formatPackers(rows, plan, user) {
  const when = periodLabel[plan.period] || 'the last ' + Number.parseInt(plan.period, 10) + ' days';
  const scope = user.role === 'Admin' ? 'all warehouses' : user.warehouse;
  return {
    answer: rows.length ? 'Packing activity for ' + when + ' in ' + scope + '.' : 'No recorded packing events for ' + when + ' in ' + scope + '.',
    rows: rows.slice(0, 50).map(row => {
      if (!row.orders) return { label: row.name || 'Unknown packer', value: '0 orders', detail: 'No recorded packing events in this period.' };
      const date = row.lastPacked ? new Date(row.lastPacked) : null;
      const last = date && !Number.isNaN(+date) ? date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Time not recorded';
      const items = (row.items || []).map(item => (item.sku || item.name || 'Item') + ' × ' + item.quantity).join(', ');
      return { label: row.name || 'Unknown packer', value: number(row.orders) + ' orders',
        detail: number(row.units) + ' units · Last packed ' + last + ' · ' + (row.lastOrder || 'Order not recorded')
          + (row.warehouse ? ' · ' + row.warehouse : '') + (items ? ' · ' + items : '') };
    }),
    note: 'Counts use recorded packing events. Each row shows the most recently packed order in the period. Packer accounts with no recorded events are included.'
      + (rows.length > 50 ? ' Showing up to 50 packers, ordered by recorded orders.' : ''),
  };
}

function formatSales(plan, rows, user) {
  const when = periodLabel[plan.period] || `the last ${Number.parseInt(plan.period, 10)} days`;
  const scope = user.role === 'Admin' ? 'all warehouses' : user.role === 'Store Manager' ? user.warehouse : 'your sales';
  if (plan.intent === 'items') {
    return { answer: rows.length ? `Products sold${plan.seller ? ` by ${plan.seller}` : ''} for ${when} in ${scope}.` : `No matching sold products found for ${when} in ${scope}.`,
      rows: rows.slice(0, 50).map(row => ({ label: row.name || row._id, detail: `${row._id} · ${number(row.units)} units`, value: money(row.total) })),
      note: rows.length > 50 ? 'Showing the top 50 products by units sold. Narrow the date range for more detail.' : 'Values are matching line totals.' };
  }
  if (plan.intent === 'demand') {
    const ranked = rows.map(row => ({ label: row.name || row._id, detail: row._id, value: `${number(row.units)} units` }));
    return { answer: ranked.length ? `Top products by units sold in ${scope} for ${when}.` : `No matching sales found for ${when} in ${scope}.`, rows: ranked };
  }
  if (plan.intent === 'sellers') {
    const ranked = rows.map(row => ({ label: row.name || 'Unknown seller', detail: `${number(row.orders)} sales orders`, value: money(row.total) }));
    return { answer: ranked.length ? `Salespeople ranked by sales value in ${scope} for ${when}.` : `No sales found for ${when} in ${scope}.`, rows: ranked };
  }
  const row = (plan.product ? rows[0]?.summary?.[0] : rows[0]) || {};
  return { answer: `Sales${plan.product ? ` for ${plan.product}` : ''}${plan.seller ? ` by ${plan.seller}` : ''} for ${when} in ${scope} — ${number(row.orders)} orders, ${number(row.units)} units, ${money(row.total)}.`,
    rows: (rows[0]?.products || []).map(item => ({ label: item.name || item._id, detail: `${item._id} · ${number(item.units)} units`, value: money(item.total) })),
    note: plan.product ? 'Values are matching line totals. Up to 20 products shown.' : 'Value is the recorded order total.' };
}

export function registerInventoryAssistantRoutes(context) {
  const { app, requireAuth, rateLimit, ActivityEvent, Order } = context;
  const categoryCache = new Map();
  async function categorySkus(product) {
    if (!product || context.dataSource !== 'mongodb' || !context.Product) return [];
    const key = product.toLowerCase().replace(/s$/, '');
    const cached = categoryCache.get(key);
    if (cached && cached.until > Date.now()) return cached.skus;
    const escaped = assistantTextRegex(key).$regex;
    const products = await context.Product.find({ category: { $regex: `^${escaped}s?$`, $options: 'i' } })
      .select('sku -_id').limit(5001).maxTimeMS(5000).lean();
    if (products.length > 5000) throw Object.assign(new Error('This category is too broad. Try a specific SKU or product name.'), { assistantCategoryTooBroad: true });
    const skus = products.map(item => item.sku);
    if (categoryCache.size >= 100) categoryCache.clear();
    categoryCache.set(key, { skus, until: Date.now() + 60_000 });
    return skus;
  }
  const limit = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: request => request.user.id, message: { error: 'Too many assistant questions. Please wait a minute.' } });
  function reportError(message, status) { return Object.assign(new Error(message), { assistantStatus: status }); }
  async function teamActivity(plan, request) {
    if (request.user.role !== 'Admin') throw reportError('Team activity is available to admins only.', 403);
    const window = teamActivityWindow(plan.period, Date.now(), context.auditRetentionMs);
    const users = context.dataSource === 'mongodb'
      ? await context.User.find({}).select('name role warehouse active approved').sort({ name: 1, _id: 1 }).limit(501).maxTimeMS(5000).lean()
      : [...(context.demoUserStore || [])].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 501);
    const ids = users.slice(0, 500).map(user => String(user._id || user.id));
    let sessions = [], events = [];
    if (ids.length && context.dataSource === 'mongodb') {
      [sessions, events] = await Promise.all([
        context.UserSession.aggregate(teamSessionPipeline(ids, window)).option({ maxTimeMS: 5000 }),
        ActivityEvent.aggregate(teamEventPipeline(ids, window)).option({ maxTimeMS: 5000 }),
      ]);
    } else if (ids.length) {
      [sessions, events] = summarizeDemoTeam(context.demoUserSessions || [], context.demoActivityEvents || [], ids, window);
    }
    const label = periodLabel[plan.period] || 'the last ' + Number.parseInt(plan.period, 10) + ' days';
    return { ...formatTeamActivity(users.slice(0, 500), sessions, events, label, users.length > 500), plan };
  }
  async function listSalespeople(request) {
    if (request.user.role !== 'Admin') throw reportError('The team directory is available to admins.', 403);
    const users = context.dataSource === 'mongodb'
      ? await context.User.find({ role: 'Sales Person', active: true, approved: { $ne: false } }).select('name warehouse -_id').sort({ name: 1 }).limit(101).maxTimeMS(5000).lean()
      : (context.demoUserStore || []).filter(user => user.role === 'Sales Person' && user.active !== false && user.approved !== false).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 101);
    return { answer: users.length ? 'Active, approved salespeople in the team directory.' : 'No active, approved salespeople found.',
      rows: users.slice(0, 100).map(user => ({ label: user.name, detail: user.warehouse || '', value: '' })),
      note: users.length > 100 ? 'Showing the first 100 names.' : 'Includes salespeople with no recorded sales.' };
  }
  async function lookupStock(args, request) {
    if (!context.canInquire?.(request.user)) throw reportError('Your role cannot access inventory stock.', 403);
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 80) : '';
    const terms = productSearchQueryTerms(query);
    const warehouse = args.warehouse || 'ALL';
    if (!terms.length || !['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return { error: 'Provide a product search and valid warehouse.' };
    const filter = { active: { $ne: false }, searchTerms: { $all: terms.map(term => new RegExp('^' + term)) } };
    const products = context.dataSource === 'mongodb'
      ? await context.Product.find(filter).select('sku name brand category locations -_id').sort({ sku: 1 }).limit(21).maxTimeMS(5000).lean()
      : [];
    const rows = products.slice(0, 20).map(product => {
      const stock = new Map();
      for (const location of product.locations || []) {
        if (warehouse !== 'ALL' && location.warehouse !== warehouse) continue;
        stock.set(location.warehouse, (stock.get(location.warehouse) || 0) + Number(location.qty || 0) - Number(location.reserved || 0));
      }
      return { label: product.name || [product.brand, product.sku].join(' '), detail: product.sku,
        value: [...stock].map(([code, qty]) => code + ' ' + qty).join(' · ') || '0 available' };
    });
    return { answer: rows.length ? 'Matching products and available stock.' : 'No matching products found.', rows,
      note: products.length > 20 ? 'Showing the first 20 matches. Narrow your search for more.' : 'Available stock excludes reservations.' };
  }
  async function executePlan(plan, request) {
    const reply = body => ({ ...body, plan });
  if (plan.intent === 'team_activity') return await teamActivity(plan, request);
  if (plan.intent === 'packers') {
    if (!['Admin', 'Store Manager'].includes(request.user.role) || (request.user.role === 'Store Manager' && !request.user.warehouse)) {
      throw reportError('Packer reports are available to admins and store managers.', 403);
    }
    const scope = request.user.role === 'Admin' ? {} : { warehouse: request.user.warehouse };
    const period = assistantWindow(plan.period);
    let rows;
    let packerAccounts;
    if (context.dataSource === 'mongodb') {
      [rows, packerAccounts] = await Promise.all([
        ActivityEvent.aggregate(assistantPackerPipeline(scope, period)).option({ maxTimeMS: 5000 }),
        context.User.find({ role: 'Packer', ...(scope.warehouse ? { warehouse: scope.warehouse } : {}) })
          .select('name').sort({ name: 1 }).limit(51).maxTimeMS(5000).lean(),
      ]);
    } else {
      const groups = new Map();
      const events = (context.demoActivityEvents || []).filter(event => event.type === 'order_packed'
        && (!scope.warehouse || event.warehouse === scope.warehouse)
        && (!period || +new Date(event.occurredAt) >= +period.$gte && +new Date(event.occurredAt) <= +(period.$lte || period.$lt)))
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
      for (const event of events) {
        const row = groups.get(event.actorId) || { _id: event.actorId, name: event.actorName, orders: 0, units: 0,
          lastPacked: event.occurredAt, lastOrder: event.orderNumber, warehouse: event.warehouse, items: (event.items || []).slice(0, 3) };
        row.orders++;
        row.units += (event.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        groups.set(event.actorId, row);
      }
      rows = [...groups.values()].sort((a, b) => b.orders - a.orders || String(a._id).localeCompare(String(b._id))).slice(0, 51);
      packerAccounts = (context.demoUserStore || []).filter(user => user.role === 'Packer' && (!scope.warehouse || user.warehouse === scope.warehouse))
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 51);
    }
    // A truncated event ranking cannot establish that an account has zero events.
    if (rows.length < 51) {
      const recordedIds = new Set(rows.map(row => String(row._id)));
      for (const account of packerAccounts) {
        const id = String(account._id || account.id);
        if (!recordedIds.has(id)) rows.push({ _id: id, name: account.name, orders: 0, units: 0 });
      }
    }
    return reply(formatPackers(rows, plan, request.user));
  }
  if (plan.intent === 'identity') return reply({ answer: 'I’m Saraswati AI, your Inventory Assistant. I can report sales, products sold, top salespeople, demand and orders waiting for packing. Ask me a follow-up to refine a report.', rows: [] });
  if (plan.intent === 'unsupported') return reply({ answer: 'I can help with sales, products sold, top salespeople and packing. Try “Show products Vinod Sir sold in the last 3 months.”', rows: [] });
  if (plan.intent === 'sellers' && !['Admin', 'Store Manager'].includes(request.user.role)) {
    throw reportError('Salesperson rankings are available to admins and store managers.', 403);
  }
  if (plan.intent === 'sellers' && plan.product) return reply({ answer: 'Ask for overall salesperson rankings without a product filter.', rows: [] });
  if (plan.seller && request.user.role === 'Sales Person' && plan.seller.toLowerCase() !== String(request.user.name || '').toLowerCase()) {
    throw reportError('You can only view your own sales.', 403);
  }
  if (plan.seller && !['Admin', 'Store Manager', 'Sales Person'].includes(request.user.role)) throw reportError('Your role cannot access this information.', 403);
  const scope = assistantScope(request.user, plan.intent);
  if (!scope) throw reportError('Your role cannot access this information.', 403);
  const period = assistantWindow(plan.period);
  if (['last_sale', 'transactions'].includes(plan.intent)) {
    if (!plan.product) return reply({ answer: 'Please enter the product SKU or name to check its sale price, seller and packer.', rows: [] });
    const partMatch = isPartNumber(plan.product)
      ? { 'items.sku': { $regex: '^' + assistantTextRegex(plan.product).$regex + '$', $options: 'i' } }
      : productMatch(plan.product, 'items.');
    const filter = { type: 'sale_created', ...scope, ...(period ? { occurredAt: period } : {}), ...partMatch };
    if (plan.seller) filter.actorName = { $regex: '^' + assistantTextRegex(plan.seller).$regex + '$', $options: 'i' };
    const limit = plan.intent === 'last_sale' ? 1 : 21;
    let events, orders, packed;
    if (context.dataSource === 'mongodb') {
      events = await ActivityEvent.find(filter).select('orderId orderNumber actorName warehouse occurredAt items')
        .sort({ occurredAt: -1, _id: -1 }).limit(limit).maxTimeMS(5000).lean();
      const ids = events.map(event => event.orderId).filter(Boolean);
      const numbers = events.map(event => event.orderNumber).filter(Boolean);
      [orders, packed] = await Promise.all([
        numbers.length ? Order.find({ orderNumber: { $in: numbers } }).select('orderNumber packedBy status statusHistory').limit(limit).maxTimeMS(5000).lean() : [],
        ids.length ? ActivityEvent.find({ type: 'order_packed', orderId: { $in: ids } }).select('orderId actorName')
          .sort({ occurredAt: -1 }).limit(limit).maxTimeMS(5000).lean() : [],
      ]);
    } else {
      const matches = value => isPartNumber(plan.product) ? String(value || '').toLowerCase() === plan.product.toLowerCase()
        : String(value || '').toLowerCase().includes(plan.product.toLowerCase());
      events = (context.demoActivityEvents || []).filter(event => event.type === 'sale_created'
        && Object.entries(scope).every(([key, value]) => event[key] === value)
        && (!plan.seller || String(event.actorName).toLowerCase() === plan.seller.toLowerCase())
        && (!period || new Date(event.occurredAt) >= period.$gte && new Date(event.occurredAt) <= (period.$lte || period.$lt))
        && (event.items || []).some(item => matches(item.sku) || matches(item.name)))
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt)).slice(0, limit);
      orders = (context.demoOrders || []).filter(order => events.some(event => event.orderNumber === order.orderNumber));
      packed = (context.demoActivityEvents || []).filter(event => event.type === 'order_packed' && events.some(sale => sale.orderId === event.orderId));
    }
    return reply(formatTransactions(events, orders, packed, plan));
  }
  if (plan.intent === 'unpacked') {
    const filter = { ...scope, status: { $in: ['pending_approval', 'ready_to_pack', 'accepted', 'packing'] } };
    if (period) filter.createdAt = period;
    const match = productMatch(plan.product, 'items.');
    if (match) Object.assign(filter, match);
    let orders;
    if (context.dataSource === 'mongodb') {
      orders = await Order.find(filter).select('orderNumber warehouse status assignedName items.sku items.name items.quantity')
        .sort({ createdAt: -1 }).limit(21).maxTimeMS(5000).lean();
    } else {
      orders = context.demoOrders.filter(order => Object.entries(scope).every(([key, value]) => order[key] === value)
        && filter.status.$in.includes(order.status) && (!period || new Date(order.createdAt) >= period.$gte && new Date(order.createdAt) < (period.$lt || new Date(+period.$lte + 1)))
        && (!plan.product || (order.items || []).some(item => [item.sku, item.name].some(value => String(value || '').toLowerCase().includes(plan.product.toLowerCase())))))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 21);
    }
    return reply({ answer: orders.length ? `Orders awaiting packing or approval${period ? ` for ${periodLabel[plan.period]}` : ''}.` : 'No matching orders are waiting for packing.',
      rows: orders.slice(0, 20).map(order => {
        const items = (order.items || []).filter(item => !plan.product || [item.sku, item.name].some(value => String(value || '').toLowerCase().includes(plan.product.toLowerCase())));
        const parts = items.slice(0, 3).map(item => `${item.sku} × ${item.quantity}`).join(', ');
        return { label: order.orderNumber, detail: `${order.warehouse} · ${order.assignedName || 'Unassigned'}${parts ? ` · ${parts}` : ''}${items.length > 3 ? ` +${items.length - 3} more` : ''}`, value: order.status.replaceAll('_', ' ') };
      }),
      note: `Order-level packing status.${orders.length > 20 ? ' Showing the 20 most recent matching orders.' : ''}` });
  }
  let rows;
  if (context.dataSource === 'mongodb') {
    const skus = await categorySkus(plan.product);
    rows = await ActivityEvent.aggregate(assistantSalesPipeline(plan, scope, period, skus)).option({ maxTimeMS: 5000 });
  } else {
    // Demo mode has no sales event database.
    rows = [];
  }
  return reply(formatSales(plan, rows, request.user));
  }
  async function executeTool(name, args, request) {
    try {
      if (name === 'list_salespeople') return await listSalespeople(request);
      if (name === 'inventory_lookup') return await lookupStock(args, request);
      if (name !== 'inventory_report') return { error: 'Unknown report tool.' };
      const plan = validateAgentReport(args);
      if (!plan) return { error: 'Invalid report parameters.' };
      return await executePlan(plan, request);
    } catch (error) {
      if (error.assistantStatus || error.assistantCategoryTooBroad) return { error: error.message };
      if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') return { error: 'Report timed out. Try a shorter date range.' };
      throw error;
    }
  }
  app.post('/api/inventory-assistant', requireAuth, limit, async (request, response, next) => {
    try {
      response.set('Cache-Control', 'private, no-store');
      const question = typeof request.body?.question === 'string' ? request.body.question.trim() : '';
      if (!question || question.length > 300) return response.status(400).json({ error: 'Enter a question of up to 300 characters.' });
      const supplied = request.body?.previous;
      const previous = supplied && typeof supplied === 'object' ? validateAssistantPlan(supplied, [supplied.product || '', supplied.seller || ''].join(' ')) : null;
      // Exact transaction questions can be answered from records without spending Gemini quota.
      const direct = validateAssistantPlan(localAssistantPlan(question, previous), question, previous);
      if (direct?.intent === 'identity' || direct?.intent === 'team_activity' || direct?.intent === 'packers' || (direct && ['last_sale', 'transactions'].includes(direct.intent) && direct.product)) {
        return response.json({ ...await executePlan(direct, request), source: direct.intent === 'identity' ? 'local' : 'records' });
      }
      const agent = await runInventoryAgent({ question, history: request.body?.history, executeTool: (name, args) => executeTool(name, args, request) });
      if (!agent.unavailable) {
        const reports = agent.reports.filter(report => !report.error);
        const denied = agent.reports.find(report => report.error);
        if (denied && !reports.length) return response.status(403).json({ error: denied.error });
        const answer = reports.length === 1 && reports[0].rows?.length ? reports[0].answer : cleanAgentAnswer(agent.answer);
        return response.json({ answer, rows: reports.length === 1 ? reports[0].rows || [] : [],
          ...(reports.length > 1 ? { reports: reports.map(({ answer, rows, note }) => ({ answer, rows, note })) } : {}),
          ...(reports.length === 1 ? { note: reports[0].note } : {}), plan: reports.at(-1)?.plan || previous, source: agent.source || 'gemini' });
      }
      if (agent.reports?.length) {
        const report = agent.reports.find(item => !item.error);
        if (report) return response.json({ ...report, source: 'local' });
        if (agent.reports[0]?.error) return response.status(403).json({ error: agent.reports[0].error });
      }
      const directory = /\b(salespeople|salespersons?|sales persons?|sales reps?|sales representatives?)\b/i.test(question)
        && /\b(names?|list|directory|all|who are)\b/i.test(question) && !/\b(highest|top|most|sales this|sales last|sold)\b/i.test(question);
      if (directory) return response.json({ ...await listSalespeople(request), source: 'local' });
      const plan = validateAssistantPlan(localAssistantPlan(question, previous), question, previous);
      if (!plan || plan.intent === 'unsupported') return response.json({ answer: 'Saraswati AI is temporarily unavailable. Try a sales, demand or packing report again shortly.', rows: [], source: 'local' });
      return response.json({ ...await executePlan(plan, request), source: 'local' });
    } catch (error) {
      if (error.assistantStatus) return response.status(error.assistantStatus).json({ error: error.message });
      if (error.assistantCategoryTooBroad) return response.status(400).json({ error: error.message });
      if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') return response.status(503).json({ error: 'This report took too long. Try a shorter date range.' });
      return next(error);
    }
  });
}
