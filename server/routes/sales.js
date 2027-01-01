import { resolvePartyAccount } from '../services/party-account-store.js';
import { accountCustomer } from '../services/party-accounts.js';
import { calculateGstTotals, isGstRate, lineGstAmounts, productGstRate } from '../../shared/gst.js';
import { salesWindow } from '../services/sales-window.js';
import { indiaDay, parseSaleDates } from '../../shared/sale-dates.js';
import { creditScope, validCreditDate } from '../services/credit-buyers.js';
import { checkoutCreditMatches, checkoutCreditQuery, groupCreditOrders, loadCreditOrderMetadata } from '../services/checkout-credit.js';
import { saveWithOrderReferences } from '../services/order-references.js';
import { assertCreditCapacity, assertDemoCreditCapacity } from '../services/credit-limits.js';
export function registerSalesRoutes(context) {
  const {
    ActivityEvent,
    Order,
    Product,
    User,
    UserSession,
    app,
    applyOrderReservation,
    auditRetentionDays,
    auditRetentionMs,
    canManage,
    canInquire,
    canManageWarehouse,
    cancelDemoReservation,
    cleanUser,
    consumeDemoStock,
    createAssignedOrder,
    createOrderNumber,
    findProductBySku,
    gstRate,
    invalidateSearchCache,
    isAdmin,
    loadSystemSettings,
    money,
    mongoose,
    normalizeOrder,
    notifyPacker,
    productLabel,
    recordActivityEvent,
    requireAdmin,
    requireAuth,
    requireInquiry,
    requireManager,
    reserveDemoOrder,
    reserveOrder,
    sweepLostSessions,
    updateOrderStatus
  } = context;

  const updateOrderTotalsForApprovedItems = (order, items) => {
    items.forEach((item) => { if (item.gstRate == null) item.gstRate = order.taxRate ?? gstRate; });
    const originalSubtotal = Number(order.subtotal || 0);
    const approvedSubtotal = money(items.reduce((sum, item) => sum + Number(item.taxableAmount || 0), 0));
    const requestedDiscount = Number(order.discountAmount || 0);
    const discountAmount = money(Math.min(approvedSubtotal, originalSubtotal > 0 ? requestedDiscount * approvedSubtotal / originalSubtotal : 0));
    const taxable = Math.max(0, approvedSubtotal - discountAmount);
    const totals = calculateGstTotals(items, discountAmount, order.shippingAmount);
    const taxAmount = totals.taxAmount;
    order.taxRate = totals.taxRate;
    items.forEach((item, index) => { item.gstAmount = totals.lineTaxAmounts[index]; });
    const shippingAmount = Number(order.shippingAmount || 0);
    order.subtotal = approvedSubtotal;
    order.discountAmount = discountAmount;
    order.taxAmount = taxAmount;
    order.total = money(taxable + taxAmount + shippingAmount);
    order.amountPaid = Math.min(Number(order.amountPaid || 0), order.total);
    order.balanceDue = Math.max(0, money(order.total - order.amountPaid));
    order.paymentStatus = order.amountPaid >= order.total ? 'paid' : order.amountPaid > 0 ? 'partial' : 'unpaid';
  };

  app.get('/api/orders', requireAuth, async (request, response, next) => {
    try {
      const filter = request.query.status && request.query.status !== 'all' ? { status: request.query.status } : {};
      if (request.query.source === 'woocommerce') filter.source = 'woocommerce';
      if (request.query.legacy === '1') filter.createdById = { $in: ['', null] };
      if (request.user.role === 'Sales Person') filter.createdById = request.user.id;
      else if (request.user.role === 'Store Manager') filter.warehouse = request.user.warehouse;
      else if (request.user.role === 'Packer') { filter.assignedTo = request.user.id; filter.warehouse = request.user.warehouse; }
      let items = context.dataSource === 'mongodb' ? (await Order.find(filter).sort({ createdAt: -1 }).limit(500).lean()).map(normalizeOrder) : context.demoOrders.filter((item) => (!filter.status || item.status === filter.status) && (!filter.source || item.source === filter.source) && (request.query.legacy !== '1' || !item.createdById) && (request.user.role === 'Admin' || (request.user.role === 'Sales Person' && item.createdById === request.user.id) || (request.user.role === 'Store Manager' && item.warehouse === request.user.warehouse) || (request.user.role === 'Packer' && item.assignedTo === request.user.id && item.warehouse === request.user.warehouse))).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      if (request.user.role === 'Packer') items = items.map((order) => order.items.some((item) => item.approvalStatus) ? { ...order, items: order.items.filter((item) => item.approvalStatus === 'approved') } : order);
      return response.json({ items });
    } catch (error) { return next(error); }
  });

  // Resolve missing categories on older invoices using the same order access scope as the order list.
  app.get('/api/orders/:id/print-categories', requireAuth, async (request, response, next) => {
    try {
      const user = request.user;
      const accountId = String(request.query?.accountId || '');
      if (accountId && (!['Admin', 'Store Manager'].includes(user.role) || !/^[a-f\d]{24}$/i.test(accountId)))
        return response.status(403).json({ error: 'Account access required.' });
      const scope = accountId ? { customerAccountId: accountId } : user.role === 'Admin' ? {} : user.role === 'Sales Person' ? { createdById: user.id }
        : user.role === 'Store Manager' ? { warehouse: user.warehouse }
          : user.role === 'Packer' ? { assignedTo: user.id, warehouse: user.warehouse } : null;
      if (!scope) return response.status(403).json({ error: 'Order access required.' });
      let order;
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Order not found.' });
        order = await Order.findOne({ _id: request.params.id, ...scope }).select('items').lean();
      } else {
        order = context.demoOrders.find(item => String(item.id) === request.params.id
          && Object.entries(scope).every(([key, value]) => String(item[key]) === String(value)));
      }
      if (!order) return response.status(404).json({ error: 'Order not found.' });
      const items = (order.items || []).filter(item => user.role !== 'Packer' || !order.items.some(i => i.approvalStatus) || item.approvalStatus === 'approved');
      const missing = items.filter(item => !item.category).map(item => item.sku).filter(Boolean);
      const products = !missing.length ? [] : context.dataSource === 'mongodb'
        ? await Product.find({ sku: { $in: missing } }).select('sku brand category').lean()
        : context.demoProductStore.filter(product => missing.includes(product.sku));
      const bySku = new Map(products.map(product => [product.sku, product]));
      response.set('Cache-Control', 'private, no-store');
      return response.json({ items: items.map(item => ({ sku: item.sku, brand: item.brand || bySku.get(item.sku)?.brand || '',
        category: item.category || bySku.get(item.sku)?.category || '' })) });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/products/:id/sales-pricing', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      let sku = '';
      let productId = '';
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Product not found.' });
        const product = await Product.findById(request.params.id).select('_id sku').lean();
        if (!product) return response.status(404).json({ error: 'Product not found.' });
        sku = product.sku; productId = String(product._id);
        const [orders, averages] = await Promise.all([
          Order.find({ 'items.productId': product._id, status: { $nin: ['cancelled', 'pending_approval'] } })
            .select('orderNumber createdAt items.productId items.sku items.unitPrice items.gstIncluded items.complimentarySale items.quantity')
            .sort({ createdAt: -1 }).limit(200).lean(),
          Order.aggregate([
            { $match: { 'items.productId': product._id, status: { $nin: ['cancelled', 'pending_approval'] } } },
            { $unwind: '$items' },
            { $match: { 'items.productId': product._id } },
            { $group: { _id: null,
              weightedPrice: { $sum: { $cond: [{ $or: [{ $eq: ['$items.complimentarySale', true] }, { $lte: [{ $ifNull: ['$items.unitPrice', 0] }, 0] }] }, 0, { $multiply: ['$items.unitPrice', '$items.quantity'] }] } },
              paidQuantity: { $sum: { $cond: [{ $or: [{ $eq: ['$items.complimentarySale', true] }, { $lte: [{ $ifNull: ['$items.unitPrice', 0] }, 0] }] }, 0, '$items.quantity'] } },
              paidSales: { $sum: { $cond: [{ $or: [{ $eq: ['$items.complimentarySale', true] }, { $lte: [{ $ifNull: ['$items.unitPrice', 0] }, 0] }] }, 0, 1] } },
            } },
            { $project: { averagePaidPrice: { $cond: [{ $gt: ['$paidQuantity', 0] }, { $divide: ['$weightedPrice', '$paidQuantity'] }, null] }, paidSales: 1 } },
          ]),
        ]);
        const history = orders.flatMap((order) => (order.items || []).filter((item) => String(item.productId || '') === productId).map((item) => ({ orderNumber: order.orderNumber, date: order.createdAt, unitPrice: Number(item.unitPrice || 0), gstIncluded: Boolean(item.gstIncluded), complimentarySale: Boolean(item.complimentarySale), quantity: Number(item.quantity || 0) })));
        const average = averages[0] || {};
        return response.json({ history: history.slice(0, 12), averagePaidPrice: average.averagePaidPrice == null ? null : money(average.averagePaidPrice), paidSales: Number(average.paidSales || 0) });
      }
      const product = context.demoProductStore.find((item) => item.id === request.params.id);
      if (!product) return response.status(404).json({ error: 'Product not found.' });
      sku = product.sku;
      const history = context.demoOrders.filter((order) => !['cancelled', 'pending_approval'].includes(order.status)).flatMap((order) => (order.items || []).filter((item) => item.sku === sku).map((item) => ({ orderNumber: order.orderNumber, date: order.createdAt, unitPrice: Number(item.unitPrice || 0), gstIncluded: Boolean(item.gstIncluded), complimentarySale: Boolean(item.complimentarySale), quantity: Number(item.quantity || 0) }))).sort((a, b) => new Date(b.date) - new Date(a.date));
      const paid = history.filter((item) => !item.complimentarySale && item.unitPrice > 0);
      const paidQuantity = paid.reduce((sum, item) => sum + item.quantity, 0);
      return response.json({ history: history.slice(0, 12), averagePaidPrice: paidQuantity ? money(paid.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) / paidQuantity) : null, paidSales: paid.length });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/orders/:id/assign', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      if (!canManage(request.user)) return response.status(403).json({ error: 'Store manager access required to assign website orders.' });
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose a valid fulfilment warehouse.' });
      if (!canManageWarehouse(request.user, warehouse)) return response.status(403).json({ error: 'Store managers can assign website orders only to their assigned warehouse.' });
      const packerId = String(request.body.packerId || '').trim();
      if (!packerId) return response.status(400).json({ error: 'Select a packer.' });
      const packer = context.dataSource === 'mongodb'
        ? await User.findOne({ _id: packerId, active: true, approved: { $ne: false }, role: 'Packer', warehouse }).select('name phone email role warehouse approved active').lean()
        : context.demoUserStore.find((user) => String(user.id) === packerId && user.role === 'Packer' && user.active !== false && user.approved !== false && user.warehouse === warehouse);
      if (!packer) return response.status(400).json({ error: 'Choose an approved packer assigned to the selected warehouse.' });
      const selectedPacker = cleanUser(packer);
      let updated;
      if (context.dataSource === 'mongodb') {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const order = await Order.findById(request.params.id).session(session);
            if (!order || order.source !== 'woocommerce') throw Object.assign(new Error('Website order not found.'), { status: 404 });
            if (order.status !== 'ready_to_pack' || order.assignedTo) throw Object.assign(new Error('This website order has already been assigned or started.'), { status: 409 });
            order.warehouse = warehouse;
            order.assignedTo = selectedPacker.id;
            order.assignedName = selectedPacker.name;
            order.statusHistory.push({ status: 'ready_to_pack', userId: request.user.id, userName: request.user.name, note: `Assigned to ${selectedPacker.name} for packing at ${warehouse}` });
            await order.save({ session });
            updated = normalizeOrder(order);
          });
        } finally { await session.endSession(); }
      } else {
        const order = context.demoOrders.find((item) => item.id === request.params.id && item.source === 'woocommerce');
        if (!order) return response.status(404).json({ error: 'Website order not found.' });
        if (order.status !== 'ready_to_pack' || order.assignedTo) return response.status(409).json({ error: 'This website order has already been assigned or started.' });
        order.warehouse = warehouse; order.assignedTo = selectedPacker.id; order.assignedName = selectedPacker.name; order.updatedAt = new Date().toISOString();
        order.statusHistory.push({ status: 'ready_to_pack', userId: request.user.id, userName: request.user.name, note: `Assigned to ${selectedPacker.name} for packing at ${warehouse}`, at: new Date() });
        updated = normalizeOrder(order);
      }
      notifyPacker(selectedPacker, updated).catch((error) => console.warn('Packing push notification failed:', error.message));
      return response.json({ order: updated, message: `${updated.orderNumber} assigned to ${selectedPacker.name} at ${warehouse}.` });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/activity', requireAuth, requireAdmin, async (_request, response, next) => {
    try {
      response.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      await sweepLostSessions();
      const since = new Date(Date.now() - auditRetentionMs);
      if (context.dataSource === 'mongodb') {
        const [events, sessions] = await Promise.all([
          ActivityEvent.find({ occurredAt: { $gte: since } }).sort({ occurredAt: -1 }).limit(5000).lean(),
          UserSession.find({ loginAt: { $gte: since } }).sort({ loginAt: -1 }).limit(5000).lean(),
        ]);
        return response.json({ events, sessions: sessions.map((session) => ({ id: session.sessionId, userId: session.userId, userName: session.userName, userEmail: session.userEmail, userRole: session.userRole, warehouse: session.warehouse, loginAt: session.loginAt, lastSeenAt: session.lastSeenAt, endedAt: session.endedAt, durationSeconds: session.durationSeconds, endReason: session.endReason, active: !session.endedAt })), retentionDays: auditRetentionDays });
      }
      const events = context.demoActivityEvents.filter((event) => new Date(event.occurredAt) >= since).slice(0, 5000);
      const sessions = context.demoUserSessions.filter((session) => new Date(session.loginAt) >= since).slice(0, 5000).map((session) => ({ id: session.sessionId, userId: session.userId, userName: session.userName, userEmail: session.userEmail, userRole: session.userRole, warehouse: session.warehouse, loginAt: session.loginAt, lastSeenAt: session.lastSeenAt, endedAt: session.endedAt, durationSeconds: session.durationSeconds, endReason: session.endReason, active: !session.endedAt }));
      return response.json({ events, sessions, retentionDays: auditRetentionDays });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/sales/history', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const window = salesWindow(String(request.query.range || '24h'), Date.now(), { from: request.query.from, to: request.query.to });
      if (!window) return response.status(400).json({ error: 'Choose a valid sales date range with a start date on or before the end date.' });
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      const pageSize = 100;
      const query = String(request.query.q || '').trim().slice(0, 100);
      const period = { $gte: window.since, $lte: window.until };
      if (context.dataSource === 'mongodb') {
        const filter = { type: 'sale_created', $and: [{ $or: [
          { saleDate: { $gte: indiaDay(window.since), $lte: indiaDay(window.until) } },
          { saleDate: { $in: ['', null] }, occurredAt: period }
        ] }] };
        if (request.user.role === 'Sales Person') filter.actorId = request.user.id;
        if (query) {
          const safe = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          filter.$and.push({ $or: [{ orderNumber: { $regex: safe, $options: 'i' } }, { customerName: { $regex: safe, $options: 'i' } }, { actorName: { $regex: safe, $options: 'i' } }, { 'items.sku': { $regex: safe, $options: 'i' } }, { 'items.name': { $regex: safe, $options: 'i' } }] });
        }
        const [items, totals] = await Promise.all([
          ActivityEvent.find(filter).sort({ occurredAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
          ActivityEvent.aggregate([{ $match: filter }, { $facet: {
            summary: [{ $group: { _id: null, salesTotal: { $sum: '$total' }, orderCount: { $sum: 1 }, unitsSold: { $sum: { $sum: '$items.quantity' } } } }],
            best: [{ $unwind: '$items' }, { $group: { _id: '$items.sku', units: { $sum: '$items.quantity' } } }, { $sort: { units: -1, _id: 1 } }, { $limit: 1 }],
          } }]),
        ]);
        const summary = totals[0]?.summary[0] || { salesTotal: 0, orderCount: 0, unitsSold: 0 };
        const count = summary.orderCount;
        summary.bestSeller = totals[0]?.best[0]?._id || '';
        return response.json({ items, page, pageSize, count, pages: Math.max(1, Math.ceil(count / pageSize)), summary, window, retentionDays: auditRetentionDays });
      }
      const matching = context.demoActivityEvents.filter((event) => event.type === 'sale_created' && (event.saleDate ? event.saleDate >= indiaDay(window.since) && event.saleDate <= indiaDay(window.until) : new Date(event.occurredAt) >= window.since && new Date(event.occurredAt) <= window.until) && (request.user.role !== 'Sales Person' || event.actorId === request.user.id) && (!query || [event.orderNumber, event.customerName, event.actorName, ...event.items.flatMap((item) => [item.sku, item.name])].some((value) => String(value || '').toLowerCase().includes(query.toLowerCase()))));
      const start = (page - 1) * pageSize;
      const summary = matching.reduce((total, event) => ({ salesTotal: total.salesTotal + event.total, orderCount: total.orderCount + 1, unitsSold: total.unitsSold + event.items.reduce((sum, item) => sum + item.quantity, 0) }), { salesTotal: 0, orderCount: 0, unitsSold: 0 });
      const units = new Map();
      for (const event of matching) for (const item of event.items) units.set(item.sku, (units.get(item.sku) || 0) + item.quantity);
      summary.bestSeller = [...units].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || '';
      return response.json({ items: matching.slice(start, start + pageSize), page, pageSize, count: matching.length, pages: Math.max(1, Math.ceil(matching.length / pageSize)), summary, window, retentionDays: auditRetentionDays });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/orders', requireAuth, async (request, response, next) => {
    try {
      const salesRequest = request.user.role === 'Sales Person';
      const dates = parseSaleDates(request.body);
      if (dates.error) return response.status(400).json({ error: dates.error });
      if (!salesRequest && !canManage(request.user)) return response.status(403).json({ error: 'Sales Person or Store Manager access required.' });
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      const counterSale = request.body.counterSale === true;
      if (counterSale && (salesRequest || !canManageWarehouse(request.user, warehouse))) return response.status(403).json({ error: 'Only an Admin or the warehouse Store Manager can complete a counter sale.' });
      if (!salesRequest && !canManageWarehouse(request.user, warehouse)) return response.status(403).json({ error: 'Store managers can sell only from their assigned warehouse.' });
      const customer = { name: String(request.body.customer?.name || '').trim(), email: String(request.body.customer?.email || '').trim(), phone: String(request.body.customer?.phone || '').trim(), address: String(request.body.customer?.address || '').trim(), gstin: String(request.body.customer?.gstin || '').trim() };
      let customerAccountId = '';
      if (request.body.customerAccountId) {
        const account = await resolvePartyAccount(request.body.customerAccountId, 'customer');
        if (!account) return response.status(400).json({ error: 'Choose an active customer account.' });
        customerAccountId = String(account._id);
        Object.assign(customer, accountCustomer(account));
      }
      const lines = Array.isArray(request.body.items) ? request.body.items : [];

      const shippingAmount = Math.max(0, Number(request.body.shippingAmount || 0));
      const requestUpiLink = request.body.paymentMethod === 'upi_link';
      const paymentMethod = requestUpiLink ? 'credit' : ['cash', 'card', 'upi', 'bank_transfer', 'credit', 'razorpay'].includes(request.body.paymentMethod) ? request.body.paymentMethod : 'cash';
      const creditDueDate = paymentMethod === 'credit' ? String(request.body.creditDueDate || '') : '';
      if (paymentMethod === 'credit' && (!validCreditDate(creditDueDate) || !customer.name || /^walk[ -]?in customer$/i.test(customer.name))) {
        return response.status(400).json({ error: 'Enter the credit buyer’s name and a valid due date if provided.' });
      }
      let creditBuyerId = '';
      if (paymentMethod === 'credit' && request.body.creditBuyerOrderId && !customerAccountId) {
        const scope = creditScope(request.user);
        if (!scope) return response.status(403).json({ error: 'Credit buyer access is required.' });
        const previous = await loadCreditOrderMetadata(context, scope);
        const selectedId = String(request.body.creditBuyerOrderId);
        const matches = checkoutCreditMatches(previous, checkoutCreditQuery(customer));
        if (!matches.some(match => match.buyerOrderId === selectedId)) return response.status(409).json({ error: 'This credit buyer match changed. Check the buyer and try again.' });
        const group = groupCreditOrders(previous).find(entry => entry.id === selectedId);
        const root = group?.orders.find(order => String(order._id || order.id) === selectedId) || group?.orders[0];
        if (!root) return response.status(409).json({ error: 'Credit buyer not found. Check the buyer and try again.' });
        creditBuyerId = selectedId;
        const linkedAccounts = [...new Set(group.orders.map(item => item.customerAccountId).filter(Boolean))];
        if (linkedAccounts.length > 1) return response.status(409).json({ error: 'This buyer matches multiple accounts. Select the correct saved account.' });
        if (linkedAccounts.length === 1) {
          customerAccountId = String(linkedAccounts[0]);
          creditBuyerId = '';
        }
        customer.name = group.name;
        customer.phone = root.customer?.phone || customer.phone;
        customer.gstin = root.customer?.gstin || customer.gstin;
        customer.email ||= root.customer?.email || '';
        customer.address ||= root.customer?.address || '';
      }
      const requestedPacker = String(request.body.packerId || '').trim();
      let packer = null;
      if (!salesRequest && !counterSale && !requestedPacker) return response.status(400).json({ error: 'Assign this order to an approved packer at the selected warehouse.' });
      if (requestedPacker && !counterSale) {
        const found = context.dataSource === 'mongodb'
          ? await User.findOne({ _id: requestedPacker, active: true, approved: { $ne: false }, role: 'Packer', warehouse }).select('name phone email role warehouse approved active').lean()
          : context.demoUserStore.find((user) => user.id === requestedPacker && user.role === 'Packer' && user.approved !== false && user.active !== false && user.warehouse === warehouse);
        if (!found) return response.status(400).json({ error: 'Choose an approved packer from the selected warehouse.' });
        packer = cleanUser(found);
      }
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse) || !customer.name || !lines.length) return response.status(400).json({ error: 'Customer, warehouse, and at least one item are required.' });
      const { allowZeroStockSales } = await loadSystemSettings();
      const orderItems = []; const seen = new Set(); const updateCatalogPriceSkus = new Set();
      for (const line of lines) {
        const product = await findProductBySku(line.sku);
        const quantity = Math.floor(Number(line.quantity));
        if (!product || quantity < 1 || !Number.isFinite(quantity)) return response.status(400).json({ error: `Invalid product or quantity: ${line.sku}.` });
        if (seen.has(product.sku)) return response.status(400).json({ error: `Remove duplicate line ${product.sku} and update its quantity.` });
        seen.add(product.sku);
        const available = product.locations.filter((location) => location.warehouse === warehouse).reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
        if (!salesRequest && quantity > Math.max(0, available) && !allowZeroStockSales) return response.status(409).json({ error: `${product.sku} has only ${Math.max(0, available)} available at ${warehouse}. Enable zero-stock sales in System settings to create this as a backorder.` });
        const unitPrice = Number(line.unitPrice ?? product.price);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) return response.status(400).json({ error: `Invalid price for ${product.sku}.` });
        const complimentarySale = Boolean(line.complimentarySale);
        if (unitPrice === 0 && !complimentarySale) return response.status(400).json({ error: `Mark ${product.sku} as a complimentary sale to sell it for ₹0.` });
        if (unitPrice > 0 && complimentarySale) return response.status(400).json({ error: `Complimentary sale is only valid when ${product.sku} is priced at ₹0.` });
        const noGst = line.noGst === true;
        if (!noGst && line.gstRate != null && !isGstRate(line.gstRate)) return response.status(400).json({ error: "GST rate must be 5% or 18%." });
        const gstRate = noGst ? 0 : productGstRate(line.gstRate ?? product.gstRate);
        const gstIncluded = !noGst && Boolean(line.gstIncluded ?? line.priceIncludesGst ?? product.priceIncludesGst);
        if (line.updateCatalogPrice) updateCatalogPriceSkus.add(product.sku);
        const { lineTotal, taxableAmount } = lineGstAmounts(unitPrice * quantity, gstIncluded, gstRate);
        orderItems.push({ productId: context.dataSource === 'mongodb' ? product._id : product.id, sku: product.sku, name: productLabel(product), brand: product.brand, category: product.category || '', unit: product.unit || 'PCS', quantity, unitPrice, lineTotal, taxableAmount, gstIncluded, gstRate, noGst, gstAmount: money(gstIncluded ? lineTotal - taxableAmount : taxableAmount * gstRate / 100), complimentarySale, updateCatalogPrice: Boolean(line.updateCatalogPrice && !salesRequest), approvalStatus: salesRequest ? 'pending' : '', allocations: [] });
      }
      const { subtotal, discountAmount, taxRate, taxAmount, total, lineTaxAmounts } = calculateGstTotals(orderItems, request.body.discountAmount, shippingAmount);
      orderItems.forEach((item, index) => { item.gstAmount = lineTaxAmounts[index]; });
      if (paymentMethod === 'credit' && request.body.amountPaid != null) {
        const initialPayment = Number(request.body.amountPaid);
        if (!Number.isFinite(initialPayment) || initialPayment < 0 || initialPayment > total
          || Math.abs(initialPayment * 100 - Math.round(initialPayment * 100)) > 0.000001) {
          return response.status(400).json({ error: 'Enter a valid initial payment between zero and the order total.' });
        }
      }
      const amountPaid = requestUpiLink ? 0 : Math.min(total, Math.max(0, Number(request.body.amountPaid ?? (['credit', 'razorpay'].includes(paymentMethod) ? 0 : total))));
      const initialStatus = salesRequest ? 'pending_approval' : counterSale ? 'completed' : 'ready_to_pack';
      const order = { orderNumber: createOrderNumber('SO'), invoiceNumber: createOrderNumber('INV'), source: 'manual', createdById: request.user.id, createdByName: request.user.name, createdByRole: request.user.role, customer, warehouse, items: orderItems, subtotal, discountAmount, shippingAmount, taxRate, taxAmount, total, paymentMethod, amountPaid, paymentStatus: amountPaid >= total ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid', balanceDue: Math.max(0, total - amountPaid), status: initialStatus, statusHistory: [{ status: initialStatus, userId: request.user.id, userName: request.user.name, note: salesRequest ? `Sale request sent to ${warehouse} manager; stock unchanged pending approval` : counterSale ? 'Counter sale created' : `Order created for ${packer.name}` }], notes: String(request.body.notes || '').slice(0, 1000) };
      Object.assign(order, dates);
      if (counterSale) { order.counterSale = true; order.statusHistory = []; }
      if (customerAccountId) order.customerAccountId = customerAccountId;
      if (requestUpiLink) order.paymentLinkPreference = 'upi';
      if (paymentMethod === 'credit') { order.creditSale = true; order.creditDueDate = creditDueDate; if (creditBuyerId) order.creditBuyerId = creditBuyerId; }
      if (context.dataSource === 'mongodb') {
        if (salesRequest) {
          const [saved] = await saveWithOrderReferences(order, createOrderNumber, async () => {
            const session = await mongoose.startSession();
            try {
              let created;
              await session.withTransaction(async () => {
                await assertCreditCapacity(order, { Order, session });
                [created] = await Order.create([order], { session });
              });
              return [created];
            } finally { await session.endSession(); }
          });
          return response.status(201).json({ order: normalizeOrder(saved), message: `Request sent to ${warehouse} for approval. Stock has not changed.` });
        }
        const saved = await saveWithOrderReferences(order, createOrderNumber,
          () => createAssignedOrder(order, packer, allowZeroStockSales, updateCatalogPriceSkus, counterSale ? request.user : null));
        if (!counterSale) notifyPacker(packer, saved).catch((error) => console.warn('Packing push notification failed:', error.message));
        await invalidateSearchCache();
        return response.status(201).json({ order: saved });
      }
      assertDemoCreditCapacity(order, context.demoOrders || []);
      const saved = { ...order, id: `o-${Date.now()}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      if (salesRequest) { context.demoOrders.unshift(saved); return response.status(201).json({ order: normalizeOrder(saved), message: `Request sent to ${warehouse} for approval. Stock has not changed.` }); }
      reserveDemoOrder(saved, counterSale ? request.user : packer, allowZeroStockSales, counterSale);
      for (const item of saved.items) if (updateCatalogPriceSkus.has(item.sku)) { const product = context.demoProductStore.find((entry) => entry.sku === item.sku); if (product) { product.price = item.unitPrice; if (!item.noGst) { product.priceIncludesGst = item.gstIncluded; product.gstRate = productGstRate(item.gstRate); } } }
      context.demoOrders.unshift(saved);
      await recordActivityEvent('sale_created', saved, request.user);
      if (!counterSale) notifyPacker(packer, saved).catch((error) => console.warn('Packing push notification failed:', error.message));
      await invalidateSearchCache();
      return response.status(201).json({ order: normalizeOrder(saved) });
    } catch (error) { return next(error); }
  });

  app.post('/api/orders/:id/approve', requireAuth, requireManager, async (request, response, next) => {
    try {
      const sku = String(request.body.sku || '').trim().toUpperCase();
      const decision = String(request.body.decision || '').trim().toLowerCase();
      const requestedPackerId = String(request.body.packerId || '').trim();
      if (!sku || !['approved', 'rejected'].includes(decision)) return response.status(400).json({ error: 'Choose one cart item and approve or reject it.' });
      let preview;
      if (context.dataSource === 'mongodb') {
        preview = await Order.findById(request.params.id).select('warehouse approvalPackerId').lean();
      } else {
        preview = context.demoOrders.find((entry) => entry.id === request.params.id);
      }
      if (!preview) return response.status(404).json({ error: 'Sale request not found.' });
      if (!canManageWarehouse(request.user, preview.warehouse)) return response.status(403).json({ error: 'Only this warehouse manager or an Admin can review the request.' });
      const selectedPackerId = requestedPackerId || preview.approvalPackerId || '';
      if (preview.approvalPackerId && requestedPackerId && preview.approvalPackerId !== requestedPackerId) return response.status(409).json({ error: 'Keep the same packer for every approved item in this cart.' });
      let packer = null;
      if (selectedPackerId) {
        const foundPacker = context.dataSource === 'mongodb'
          ? await User.findOne({ _id: selectedPackerId, active: true, approved: { $ne: false }, role: 'Packer', warehouse: preview.warehouse }).select('name phone email role warehouse approved active').lean()
          : context.demoUserStore.find((user) => user.id === selectedPackerId && user.role === 'Packer' && user.active !== false && user.approved !== false && user.warehouse === preview.warehouse);
        if (!foundPacker) return response.status(400).json({ error: `Choose an approved packer assigned to ${preview.warehouse}.` });
        packer = cleanUser(foundPacker);
      }
      if (decision === 'approved' && !packer) return response.status(400).json({ error: `Select a packer from ${preview.warehouse} before approving an item.` });
      const { allowZeroStockSales } = await loadSystemSettings();
      let updated; let message = '';
      if (context.dataSource === 'mongodb') {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const order = await Order.findById(request.params.id).session(session);
            if (!order || order.status !== 'pending_approval') throw Object.assign(new Error('This sale request is no longer awaiting approval.'), { status: 409 });
            if (!canManageWarehouse(request.user, order.warehouse)) throw Object.assign(new Error('Only this warehouse manager or an Admin can approve the request.'), { status: 403 });
            for (const entry of order.items) if (!entry.approvalStatus) entry.approvalStatus = 'pending';
            const item = order.items.find((entry) => entry.sku.toUpperCase() === sku);
            if (!item || item.approvalStatus !== 'pending') throw Object.assign(new Error('That cart item has already been reviewed or is unavailable.'), { status: 409 });
            if (order.approvalPackerId && requestedPackerId && order.approvalPackerId !== requestedPackerId) throw Object.assign(new Error('Keep the same packer for every approved item in this cart.'), { status: 409 });
            item.approvalStatus = decision; item.approvalById = request.user.id; item.approvalByName = request.user.name; item.approvalAt = new Date();
            if (decision === 'rejected') item.approvalNote = String(request.body.note || '').trim().slice(0, 240);
            if (decision === 'approved' && packer) {
              const product = item.productId ? await Product.findById(item.productId).session(session) : await Product.findOne({ sku: item.sku }).session(session);
              if (!product) throw Object.assign(new Error(`Product ${item.sku} no longer exists.`), { status: 409 });
              if (item.updateCatalogPrice) { product.price = item.unitPrice; if (!item.noGst) { product.priceIncludesGst = item.gstIncluded; product.gstRate = productGstRate(item.gstRate); } }
              applyOrderReservation(product, item, order.warehouse, allowZeroStockSales);
              await product.save({ session });
              await context.consumeReservedStock({ items: [item] }, session);
              order.stockDeductedAt = new Date();
              order.approvalPackerId = packer.id; order.approvalPackerName = packer.name;
            }
            const unresolved = order.items.some((entry) => entry.approvalStatus === 'pending');
            const approvedItems = order.items.filter((entry) => entry.approvalStatus === 'approved');
            if (!unresolved && !approvedItems.length) {
              order.status = 'rejected';
              order.statusHistory.push({ status: 'rejected', userId: request.user.id, userName: request.user.name, note: 'All cart items were rejected' });
              message = `${order.orderNumber}: all items were rejected. No stock changed.`;
            } else if (!unresolved) {
              const finalPacker = packer || (order.approvalPackerId ? await User.findOne({ _id: order.approvalPackerId, active: true, approved: { $ne: false }, role: 'Packer', warehouse: order.warehouse }).select('name phone email role warehouse approved active').lean().then((value) => value && cleanUser(value)) : null);
              if (!finalPacker) throw Object.assign(new Error(`Choose an approved packer assigned to ${order.warehouse} before completing this review.`), { status: 400 });
              updateOrderTotalsForApprovedItems(order, approvedItems);
              order.status = 'accepted';
              order.assignedTo = finalPacker.id; order.assignedName = finalPacker.name;
              order.approvedById = request.user.id; order.approvedByName = request.user.name; order.approvedAt = new Date();
              order.statusHistory.push({ status: 'accepted', userId: request.user.id, userName: request.user.name, note: `Approved ${approvedItems.length} item(s), deducted warehouse stock, and assigned to ${finalPacker.name}` });
              message = `${order.orderNumber}: approved items were deducted from ${order.warehouse} stock and assigned to ${finalPacker.name}.`;
            } else {
              message = decision === 'approved' ? `${sku} approved. Its stock was deducted; review the remaining cart items.` : `${sku} rejected. Review the remaining cart items.`;
            }
            await order.save({ session });
            if (order.status === 'accepted') {
              const saleRecord = order.toObject(); saleRecord.items = saleRecord.items.filter((entry) => entry.approvalStatus === 'approved');
              await recordActivityEvent('sale_created', saleRecord, { id: order.createdById, name: order.createdByName, role: order.createdByRole }, session);
            }
            updated = normalizeOrder(order);
          });
        } finally { await session.endSession(); }
      } else {
        const order = context.demoOrders.find((entry) => entry.id === request.params.id);
        if (!order || order.status !== 'pending_approval') return response.status(409).json({ error: 'This sale request is no longer awaiting approval.' });
        for (const entry of order.items) if (!entry.approvalStatus) entry.approvalStatus = 'pending';
        const item = order.items.find((entry) => entry.sku.toUpperCase() === sku);
        if (!item || item.approvalStatus !== 'pending') return response.status(409).json({ error: 'That cart item has already been reviewed or is unavailable.' });
        if (order.approvalPackerId && requestedPackerId && order.approvalPackerId !== requestedPackerId) return response.status(409).json({ error: 'Keep the same packer for every approved item in this cart.' });
        item.approvalStatus = decision; item.approvalById = request.user.id; item.approvalByName = request.user.name; item.approvalAt = new Date().toISOString();
        if (decision === 'rejected') item.approvalNote = String(request.body.note || '').trim().slice(0, 240);
        if (decision === 'approved' && packer) {
          const product = context.demoProductStore.find((entry) => entry.sku === item.sku);
          if (!product) throw Object.assign(new Error(`Product ${item.sku} no longer exists.`), { status: 409 });
          if (item.updateCatalogPrice) { product.price = item.unitPrice; if (!item.noGst) { product.priceIncludesGst = item.gstIncluded; product.gstRate = productGstRate(item.gstRate); } }
          applyOrderReservation(product, item, order.warehouse, allowZeroStockSales);
          context.consumeDemoStock({ items: [item] });
          order.stockDeductedAt = new Date().toISOString();
          order.approvalPackerId = packer.id; order.approvalPackerName = packer.name;
        }
        const unresolved = order.items.some((entry) => entry.approvalStatus === 'pending');
        const approvedItems = order.items.filter((entry) => entry.approvalStatus === 'approved');
        if (!unresolved && !approvedItems.length) {
          order.status = 'rejected';
          order.statusHistory.push({ status: 'rejected', userId: request.user.id, userName: request.user.name, note: 'All cart items were rejected', at: new Date() });
          message = `${order.orderNumber}: all items were rejected. No stock changed.`;
        } else if (!unresolved) {
          const finalPacker = packer || context.demoUserStore.find((user) => user.id === order.approvalPackerId && user.role === 'Packer' && user.active !== false && user.approved !== false && user.warehouse === order.warehouse);
          if (!finalPacker) throw Object.assign(new Error(`Choose an approved packer assigned to ${order.warehouse} before completing this review.`), { status: 400 });
          updateOrderTotalsForApprovedItems(order, approvedItems);
          order.status = 'accepted';
          order.assignedTo = finalPacker.id; order.assignedName = finalPacker.name;
          order.approvedById = request.user.id; order.approvedByName = request.user.name; order.approvedAt = new Date().toISOString();
          order.updatedAt = new Date().toISOString();
          order.statusHistory.push({ status: 'accepted', userId: request.user.id, userName: request.user.name, note: `Approved ${approvedItems.length} item(s), deducted warehouse stock, and assigned to ${finalPacker.name}`, at: new Date() });
          await recordActivityEvent('sale_created', { ...order, items: order.items.filter((entry) => entry.approvalStatus === 'approved') }, { id: order.createdById, name: order.createdByName, role: order.createdByRole });
          packer = cleanUser(finalPacker);
          message = `${order.orderNumber}: approved items were deducted from ${order.warehouse} stock and assigned to ${finalPacker.name}.`;
        } else {
          message = decision === 'approved' ? `${sku} approved. Its stock was deducted; review the remaining cart items.` : `${sku} rejected. Review the remaining cart items.`;
        }
        order.updatedAt = new Date().toISOString();
        updated = normalizeOrder(order);
      }
      if (updated.status === 'accepted' && packer) notifyPacker(packer, updated).catch((error) => console.warn('Packing push notification failed:', error.message));
      await invalidateSearchCache();
      return response.json({ order: updated, message });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/orders/:id/accept', requireAuth, async (request, response, next) => {
    try {
      if (request.user.role !== 'Packer' && !isAdmin(request.user)) return response.status(403).json({ error: 'Packer access required.' });
      let updated;
      const { allowZeroStockSales } = await loadSystemSettings();
      if (context.dataSource === 'mongodb') updated = await reserveOrder(request.params.id, request.user, allowZeroStockSales);
      else { const order = context.demoOrders.find((item) => item.id === request.params.id); if (!order) return response.status(404).json({ error: 'Order not found.' }); if (request.user.role === 'Packer' && (order.assignedTo !== request.user.id || order.warehouse !== request.user.warehouse)) return response.status(403).json({ error: 'You can only accept orders assigned to you at your warehouse.' }); if (order.status !== 'ready_to_pack') return response.status(409).json({ error: 'This order is no longer waiting to be accepted.' }); updated = reserveDemoOrder(order, request.user, allowZeroStockSales); }
      await invalidateSearchCache(); return response.json({ order: updated });
    } catch (error) { return next(error); }
  });
  
  app.patch('/api/orders/:id/status', requireAuth, async (request, response, next) => {
    try {
      const target = String(request.body.status || ''); let updated;
      if (context.dataSource === 'mongodb') updated = await updateOrderStatus(request.params.id, target, request.user);
      else {
        const order = context.demoOrders.find((item) => item.id === request.params.id); if (!order) return response.status(404).json({ error: 'Order not found.' });
        const manager = canManage(request.user); const packer = request.user.role === 'Packer';
        if (!manager && !packer) return response.status(403).json({ error: 'Only the assigned warehouse manager or packer can update this order.' });
        if (manager ? !canManageWarehouse(request.user, order.warehouse) : (order.assignedTo !== request.user.id || order.warehouse !== request.user.warehouse)) return response.status(403).json({ error: 'You can only update orders assigned to you at your warehouse.' });
        if (target === 'completed' && !manager) return response.status(403).json({ error: 'Only a Store Manager or Admin can mark an order complete.' });
        if (packer && !['packing', 'packed', 'shipped'].includes(target)) return response.status(403).json({ error: 'Packers can only start packing, mark orders packed, or mark them shipped.' });
        const transitions = { accepted: ['packing'], packing: ['packed'], packed: ['shipped'], shipped: ['completed'] };
        if (target === 'cancelled' && ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status)) {
          if (order.stockDeductedAt) { context.restoreDemoDeductedStock(order); cancelDemoReservation(order); }
          else if (order.status !== 'pending_approval') cancelDemoReservation(order);
        }
        else if (!(transitions[order.status] || []).includes(target)) return response.status(409).json({ error: `Cannot move an order from ${order.status} to ${target}.` });
        if (target === 'packed' && !order.stockDeductedAt) consumeDemoStock(order);
        order.status = target; order.updatedAt = new Date().toISOString(); if (target === 'packed') order.packedBy = request.user.name;
        order.statusHistory.push({ status: target, userId: request.user.id, userName: request.user.name, note: target === 'packed' ? order.stockDeductedAt ? 'Packing completed; stock was deducted at approval' : 'Packing completed; stock deducted' : '', at: new Date() }); updated = order;
        if (target === 'packed') await recordActivityEvent('order_packed', order, request.user);
      }
      await invalidateSearchCache(); return response.json({ order: updated });
    } catch (error) { return next(error); }
  });
  
}
