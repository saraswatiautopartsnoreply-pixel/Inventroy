export function registerSalesRoutes(context) {
  const {
    ActivityEvent,
    Order,
    Product,
    User,
    UserSession,
    app,
    auditRetentionDays,
    auditRetentionMs,
    canManage,
    canInquire,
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

  app.get('/api/orders', requireAuth, async (request, response, next) => {
    try {
      const filter = request.query.status && request.query.status !== 'all' ? { status: request.query.status } : {};
      if (!canInquire(request.user)) { filter.assignedTo = request.user.id; filter.warehouse = request.user.warehouse; }
      const items = context.dataSource === 'mongodb' ? (await Order.find(filter).sort({ createdAt: -1 }).limit(500).lean()).map(normalizeOrder) : context.demoOrders.filter((item) => (!filter.status || item.status === filter.status) && (canInquire(request.user) || (item.assignedTo === request.user.id && item.warehouse === request.user.warehouse))).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      return response.json({ items });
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
          Order.find({ 'items.productId': product._id, status: { $ne: 'cancelled' } })
            .select('orderNumber createdAt items.productId items.sku items.unitPrice items.gstIncluded items.complimentarySale items.quantity')
            .sort({ createdAt: -1 }).limit(200).lean(),
          Order.aggregate([
            { $match: { 'items.productId': product._id, status: { $ne: 'cancelled' } } },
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
      const history = context.demoOrders.filter((order) => order.status !== 'cancelled').flatMap((order) => (order.items || []).filter((item) => item.sku === sku).map((item) => ({ orderNumber: order.orderNumber, date: order.createdAt, unitPrice: Number(item.unitPrice || 0), gstIncluded: Boolean(item.gstIncluded), complimentarySale: Boolean(item.complimentarySale), quantity: Number(item.quantity || 0) }))).sort((a, b) => new Date(b.date) - new Date(a.date));
      const paid = history.filter((item) => !item.complimentarySale && item.unitPrice > 0);
      const paidQuantity = paid.reduce((sum, item) => sum + item.quantity, 0);
      return response.json({ history: history.slice(0, 12), averagePaidPrice: paidQuantity ? money(paid.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) / paidQuantity) : null, paidSales: paid.length });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/orders/:id/assign', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose a valid fulfilment warehouse.' });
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
      const since = new Date(Date.now() - auditRetentionMs);
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      const pageSize = 100;
      const query = String(request.query.q || '').trim().slice(0, 100);
      if (context.dataSource === 'mongodb') {
        const filter = { type: 'sale_created', occurredAt: { $gte: since } };
        if (query) {
          const safe = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          filter.$or = [{ orderNumber: { $regex: safe, $options: 'i' } }, { customerName: { $regex: safe, $options: 'i' } }, { actorName: { $regex: safe, $options: 'i' } }, { 'items.sku': { $regex: safe, $options: 'i' } }, { 'items.name': { $regex: safe, $options: 'i' } }];
        }
        const [items, count, totals] = await Promise.all([
          ActivityEvent.find(filter).sort({ occurredAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
          ActivityEvent.countDocuments(filter),
          ActivityEvent.aggregate([{ $match: filter }, { $group: { _id: null, salesTotal: { $sum: '$total' }, orderCount: { $sum: 1 }, unitsSold: { $sum: { $sum: '$items.quantity' } } } }]),
        ]);
        const summary = totals[0] || { salesTotal: 0, orderCount: 0, unitsSold: 0 };
        return response.json({ items, page, pageSize, count, pages: Math.max(1, Math.ceil(count / pageSize)), summary, retentionDays: auditRetentionDays });
      }
      const matching = context.demoActivityEvents.filter((event) => event.type === 'sale_created' && new Date(event.occurredAt) >= since && (!query || [event.orderNumber, event.customerName, event.actorName, ...event.items.flatMap((item) => [item.sku, item.name])].some((value) => String(value || '').toLowerCase().includes(query.toLowerCase()))));
      const start = (page - 1) * pageSize;
      const summary = matching.reduce((total, event) => ({ salesTotal: total.salesTotal + event.total, orderCount: total.orderCount + 1, unitsSold: total.unitsSold + event.items.reduce((sum, item) => sum + item.quantity, 0) }), { salesTotal: 0, orderCount: 0, unitsSold: 0 });
      return response.json({ items: matching.slice(start, start + pageSize), page, pageSize, count: matching.length, pages: Math.max(1, Math.ceil(matching.length / pageSize)), summary, retentionDays: auditRetentionDays });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/orders', requireAuth, requireManager, async (request, response, next) => {
    try {
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      const customer = { name: String(request.body.customer?.name || '').trim(), email: String(request.body.customer?.email || '').trim(), phone: String(request.body.customer?.phone || '').trim(), address: String(request.body.customer?.address || '').trim(), gstin: String(request.body.customer?.gstin || '').trim() };
      const lines = Array.isArray(request.body.items) ? request.body.items : [];
      const taxRate = gstRate;
      const shippingAmount = Math.max(0, Number(request.body.shippingAmount || 0));
      const paymentMethod = ['cash', 'card', 'upi', 'bank_transfer', 'credit', 'razorpay'].includes(request.body.paymentMethod) ? request.body.paymentMethod : 'cash';
      const requestedPacker = String(request.body.packerId || '').trim();
      let packer = null;
      if (!requestedPacker) return response.status(400).json({ error: 'Assign this order to an approved packer at the selected warehouse.' });
      if (requestedPacker) {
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
        if (quantity > Math.max(0, available) && !allowZeroStockSales) return response.status(409).json({ error: `${product.sku} has only ${Math.max(0, available)} available at ${warehouse}. Enable zero-stock sales in System settings to create this as a backorder.` });
        const unitPrice = Number(line.unitPrice ?? product.price);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) return response.status(400).json({ error: `Invalid price for ${product.sku}.` });
        const complimentarySale = Boolean(line.complimentarySale);
        if (unitPrice === 0 && !complimentarySale) return response.status(400).json({ error: `Mark ${product.sku} as a complimentary sale to sell it for ₹0.` });
        if (unitPrice > 0 && complimentarySale) return response.status(400).json({ error: `Complimentary sale is only valid when ${product.sku} is priced at ₹0.` });
        const gstIncluded = Boolean(line.gstIncluded ?? line.priceIncludesGst ?? product.priceIncludesGst);
        if (line.updateCatalogPrice) updateCatalogPriceSkus.add(product.sku);
        const lineTotal = money(unitPrice * quantity);
        const taxableAmount = money(gstIncluded ? lineTotal / (1 + gstRate / 100) : lineTotal);
        orderItems.push({ productId: context.dataSource === 'mongodb' ? product._id : product.id, sku: product.sku, name: productLabel(product), brand: product.brand, unit: product.unit || 'PCS', quantity, unitPrice, lineTotal, taxableAmount, gstIncluded, gstRate, gstAmount: money(gstIncluded ? lineTotal - taxableAmount : taxableAmount * gstRate / 100), complimentarySale, allocations: [] });
      }
      const subtotal = money(orderItems.reduce((sum, item) => sum + item.taxableAmount, 0)); const discountAmount = money(Math.min(subtotal, Math.max(0, Number(request.body.discountAmount || 0))));
      const taxAmount = money((subtotal - discountAmount) * taxRate / 100);
      const total = money(subtotal - discountAmount + taxAmount + shippingAmount); const amountPaid = Math.min(total, Math.max(0, Number(request.body.amountPaid ?? (['credit', 'razorpay'].includes(paymentMethod) ? 0 : total))));
      const order = { orderNumber: createOrderNumber('SO'), invoiceNumber: createOrderNumber('INV'), source: 'manual', createdById: request.user.id, createdByName: request.user.name, createdByRole: request.user.role, customer, warehouse, items: orderItems, subtotal, discountAmount, shippingAmount, taxRate, taxAmount, total, paymentMethod, amountPaid, paymentStatus: amountPaid >= total ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid', balanceDue: Math.max(0, total - amountPaid), status: 'ready_to_pack', statusHistory: [{ status: 'ready_to_pack', userId: request.user.id, userName: request.user.name, note: packer ? `Order created for ${packer.name}` : 'Order created and queued for packing' }], notes: String(request.body.notes || '').slice(0, 1000) };
      if (context.dataSource === 'mongodb') {
        const saved = await createAssignedOrder(order, packer, allowZeroStockSales, updateCatalogPriceSkus);
        notifyPacker(packer, saved).catch((error) => console.warn('Packing push notification failed:', error.message));
        await invalidateSearchCache();
        return response.status(201).json({ order: saved });
      }
      const saved = { ...order, id: `o-${Date.now()}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      reserveDemoOrder(saved, packer, allowZeroStockSales);
      for (const item of saved.items) if (updateCatalogPriceSkus.has(item.sku)) { const product = context.demoProductStore.find((entry) => entry.sku === item.sku); if (product) { product.price = item.unitPrice; product.priceIncludesGst = item.gstIncluded; } }
      context.demoOrders.unshift(saved);
      await recordActivityEvent('sale_created', saved, request.user);
      notifyPacker(packer, saved).catch((error) => console.warn('Packing push notification failed:', error.message));
      await invalidateSearchCache();
      return response.status(201).json({ order: normalizeOrder(saved) });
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
        if (!canManage(request.user) && (order.assignedTo !== request.user.id || order.warehouse !== request.user.warehouse)) return response.status(403).json({ error: 'You can only update orders assigned to you at your warehouse.' });
        const transitions = { accepted: ['packing'], packing: ['packed'], packed: ['shipped'], shipped: ['completed'] };
        if (target === 'cancelled' && ['ready_to_pack', 'accepted', 'packing'].includes(order.status)) cancelDemoReservation(order);
        else if (!(transitions[order.status] || []).includes(target)) return response.status(409).json({ error: `Cannot move an order from ${order.status} to ${target}.` });
        if (target === 'packed') consumeDemoStock(order);
        order.status = target; order.updatedAt = new Date().toISOString(); if (target === 'packed') order.packedBy = request.user.name;
        order.statusHistory.push({ status: target, userId: request.user.id, userName: request.user.name, note: target === 'packed' ? 'Packing completed; stock deducted' : '', at: new Date() }); updated = order;
        if (target === 'packed') await recordActivityEvent('order_packed', order, request.user);
      }
      await invalidateSearchCache(); return response.json({ order: updated });
    } catch (error) { return next(error); }
  });
  
}
