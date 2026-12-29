import { saveWithOrderReferences } from '../services/order-references.js';

export function registerIntegrationRoutes(context) {
  const {
    Order,
    Product,
    app,
    appDirectory,
    cancelDemoReservation,
    createOrderNumber,
    express,
    findProductBySku,
    getIntegrationConfig,
    invalidateSearchCache,
    nextDemoProductNumber,
    normalizeOrder,
    normalizeWooCatalogProduct,
    path,
    production,
    publicIntegrationSettings,
    recordActivityEvent,
    requireAdmin,
    requireAuth,
    requireInquiry,
    reserveProductNumbers,
    updateOrderStatus,
    validateProduct,
    wcMeta,
    wooRequest,
    wooYmmRequest
  } = context;

  app.get('/api/reports/sales', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const from = request.query.from ? new Date(request.query.from) : new Date(Date.now() - 30 * 86_400_000);
      const to = request.query.to ? new Date(request.query.to) : new Date();
      const orders = context.dataSource === 'mongodb'
        ? (await Order.find({ createdAt: { $gte: from, $lte: to }, status: { $in: ['packed', 'shipped', 'completed'] } }).lean()).map(normalizeOrder)
        : context.demoOrders.filter((order) => ['packed', 'shipped', 'completed'].includes(order.status) && new Date(order.createdAt) >= from && new Date(order.createdAt) <= to);
      const bestSellers = new Map();
      for (const order of orders) for (const item of order.items) {
        const current = bestSellers.get(item.sku) || { sku: item.sku, name: item.name, units: 0, revenue: 0 };
        current.units += item.quantity; current.revenue += item.lineTotal; bestSellers.set(item.sku, current);
      }
      return response.json({ from: from.toISOString(), to: to.toISOString(), orderCount: orders.length, revenue: orders.reduce((sum, order) => sum + order.total, 0), itemsSold: orders.reduce((sum, order) => sum + order.items.reduce((lineSum, item) => lineSum + item.quantity, 0), 0), bestSellers: [...bestSellers.values()].sort((a, b) => b.units - a.units).slice(0, 20), orders });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/integrations/woocommerce/status', requireAuth, requireInquiry, async (_request, response, next) => {
    try { return response.json(publicIntegrationSettings(await getIntegrationConfig()).wooCommerce); }
    catch (error) { return next(error); }
  });
  
  app.post('/api/integrations/woocommerce/test', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const products = await wooRequest('products?per_page=1&status=any');
      const { wooCommerce } = await getIntegrationConfig();
      return response.json({ connected: true, storeUrl: wooCommerce.url, message: `Connected to WooCommerce. Product access verified${products.length ? '.' : '; the store has no products yet.'}` });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/integrations/woocommerce/products', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      const search = String(request.query.search || '').trim().slice(0, 100);
      const parameters = new URLSearchParams({ per_page: '25', page: String(page), status: 'any' });
      if (search) parameters.set('search', search);
      const items = await wooRequest(`products?${parameters.toString()}`);
      return response.json({ items: items.map(normalizeWooCatalogProduct), page, pageSize: 25, hasMore: items.length === 25 });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/integrations/woocommerce/fitments/options', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const params = new URLSearchParams();
      for (const key of ['make', 'model']) { const value = String(request.query[key] || '').trim().slice(0, 100); if (value) params.set(key, value); }
      return response.json(await wooYmmRequest(`options?${params.toString()}`));
    } catch (error) { return next(error); }
  });
  
  app.get('/api/integrations/woocommerce/fitments/products', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const make = String(request.query.make || '').trim().slice(0, 100);
      const model = String(request.query.model || '').trim().slice(0, 150);
      const year = Math.floor(Number(request.query.year));
      if (!make || !model || !Number.isInteger(year) || year < 1886 || year > new Date().getFullYear() + 2) return response.status(400).json({ error: 'Choose a make, model, and valid year.' });
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      const fitment = await wooYmmRequest(`products?${new URLSearchParams({ make, model, year: String(year), page: String(page), per_page: '24' })}`);
      const ids = [...new Set((fitment.items || []).map((item) => Number(item.product_id)).filter(Number.isInteger))];
      if (!ids.length) return response.json({ items: [], total: Number(fitment.total || 0), page, pageSize: 24, pages: Number(fitment.pages || 0) });
      const storeItems = await wooRequest(`products?${new URLSearchParams({ include: ids.join(','), per_page: String(ids.length), status: 'publish' })}`);
      const byId = new Map(storeItems.map((item) => [Number(item.id), item]));
      const items = ids.map((id) => byId.get(id)).filter(Boolean).map(normalizeWooCatalogProduct);
      return response.json({ items, total: Number(fitment.total || items.length), page, pageSize: 24, pages: Number(fitment.pages || 1) });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/integrations/woocommerce/products/pull', requireAuth, requireAdmin, async (_request, response, next) => {
    try {
      let page = 1; let imported = 0; const { wooCommerce } = await getIntegrationConfig(); const defaultWarehouse = wooCommerce.defaultWarehouse;
      if (!['KG', 'SPB', 'BG', 'PB'].includes(defaultWarehouse)) throw Object.assign(new Error('Invalid WOOCOMMERCE_DEFAULT_WAREHOUSE.'), { status: 500 });
      while (page <= 100) {
        const remote = await wooRequest(`products?per_page=100&page=${page}&status=publish`);
        if (!remote.length) break;
        for (const item of remote) {
          if (!item.sku) continue;
          const data = validateProduct({ sku: item.sku, name: item.name, brand: wcMeta(item, 'brand') || item.brands?.[0]?.name || 'Unbranded', category: item.categories?.[0]?.name || 'General', oe: String(wcMeta(item, 'oe_number') || '').split(/[|,;]/).filter(Boolean), price: Number(item.sale_price || item.regular_price || 0), barcode: wcMeta(item, 'barcode') || '', vehicleFitment: [], locations: [{ warehouse: defaultWarehouse, rack: wooCommerce.defaultRack, qty: 0 }] });
          const found = await findProductBySku(data.sku);
          if (found) {
            if (context.dataSource === 'mongodb') { found.wooCommerceId = item.id; found.name = data.name; found.brand = data.brand; found.category = data.category; found.oe = data.oe; found.price = data.price; await found.save(); }
            else Object.assign(found, data, { wooCommerceId: item.id });
          } else if (context.dataSource === 'mongodb') await Product.create({ ...data, productNumber: (await reserveProductNumbers())[0], wooCommerceId: item.id });
          else context.demoProductStore.push({ ...data, id: `woo-${item.id}`, productNumber: nextDemoProductNumber(), wooCommerceId: item.id });
          imported += 1;
        }
        if (remote.length < 100) break; page += 1;
      }
      await invalidateSearchCache({ productMetadataChanged: true }); return response.json({ imported, message: `Imported or updated ${imported} WooCommerce products.` });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/integrations/woocommerce/orders/pull', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const requestedStatus = String(request.body?.status || 'processing').toLowerCase();
      if (!['processing', 'cancelled'].includes(requestedStatus)) return response.status(400).json({ error: 'Import either processing or cancelled WooCommerce orders.' });
      const { wooCommerce } = await getIntegrationConfig();
      const warehouse = String(request.body?.warehouse || wooCommerce.defaultWarehouse).toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Choose a valid default warehouse in WooCommerce settings.' });
      let page = 1; let imported = 0; let duplicates = 0; const warnings = [];
      while (page <= 100) {
        const remoteOrders = await wooRequest(`orders?per_page=100&page=${page}&status=${requestedStatus}`);
        if (!remoteOrders.length) break;
        for (const remote of remoteOrders) {
          const existing = context.dataSource === 'mongodb'
            ? await Order.findOne({ wooCommerceId: remote.id })
            : context.demoOrders.find((order) => Number(order.wooCommerceId) === Number(remote.id));
          if (existing) {
            duplicates += 1;
            if (existing.wooCommerceStatus !== requestedStatus) {
              // A cancelled website order must leave the packer's active queue and
              // release any stock reservation created when it was accepted.
              if (requestedStatus === 'cancelled' && !['packed', 'shipped', 'completed', 'cancelled'].includes(existing.status)) {
                if (context.dataSource === 'mongodb') await updateOrderStatus(existing.id, 'cancelled', request.user);
                else {
                  if (['accepted', 'packing'].includes(existing.status)) cancelDemoReservation(existing);
                  existing.status = 'cancelled';
                  existing.statusHistory.push({ status: 'cancelled', userId: request.user.id, userName: request.user.name, note: 'WooCommerce order was cancelled', at: new Date() });
                  existing.updatedAt = new Date().toISOString();
                }
              }
              if (context.dataSource === 'mongodb') await Order.updateOne({ _id: existing._id }, { $set: { wooCommerceStatus: requestedStatus } });
              else existing.wooCommerceStatus = requestedStatus;
            }
            continue;
          }
          const items = [];
          for (const line of remote.line_items || []) {
            const quantity = Math.max(0, Math.floor(Number(line.quantity || 0)));
            if (!quantity) continue;
            const product = await findProductBySku(line.sku || '') || (context.dataSource === 'mongodb'
              ? await Product.findOne({ wooCommerceId: Number(line.product_id) })
              : context.demoProductStore.find((entry) => Number(entry.wooCommerceId) === Number(line.product_id)));
            const sku = String(line.sku || product?.sku || `WOO-${line.product_id}`).trim().toUpperCase();
            const lineTotal = Math.max(0, Number(line.total ?? (Number(line.price || 0) * quantity)));
            const unitPrice = quantity ? lineTotal / quantity : 0;
            items.push({ ...(product ? { productId: context.dataSource === 'mongodb' ? product._id : product.id } : {}), sku, name: product?.name || String(line.name || sku).slice(0, 160), brand: product?.brand || 'WooCommerce', unit: product?.unit || 'PCS', quantity, unitPrice, lineTotal, taxableAmount: Math.max(0, Number(line.subtotal ?? line.total ?? lineTotal)), gstIncluded: false, gstRate: 0, gstAmount: Math.max(0, Number(line.total_tax || 0)), allocations: [] });
          }
          if (!items.length) { warnings.push(`WooCommerce order ${remote.id} has no usable product lines.`); continue; }
          const subtotal = (remote.line_items || []).reduce((sum, line) => sum + Math.max(0, Number(line.subtotal || line.total || 0)), 0);
          const discountedSubtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
          const discountAmount = Math.max(0, Number(remote.discount_total || Math.max(0, subtotal - discountedSubtotal)));
          const shippingAmount = (remote.shipping_lines || []).reduce((sum, line) => sum + Number(line.total || 0), 0);
          const taxAmount = (remote.tax_lines || []).reduce((sum, line) => sum + Number(line.tax_total || 0), 0) || items.reduce((sum, item) => sum + item.gstAmount, 0);
          const total = Number(remote.total || (discountedSubtotal + shippingAmount + taxAmount));
          const customerName = `${remote.billing?.first_name || ''} ${remote.billing?.last_name || ''}`.trim() || 'WooCommerce customer';
          const customerPaymentStatus = requestedStatus === 'cancelled' ? (remote.refunds?.length ? 'refunded' : remote.date_paid ? 'paid' : 'unpaid') : 'paid';
          const amountPaid = customerPaymentStatus === 'paid' || customerPaymentStatus === 'refunded' ? total : 0;
          const initialOrderStatus = requestedStatus === 'cancelled' ? 'cancelled' : 'ready_to_pack';
          const order = { orderNumber: `WC-${remote.id}`, invoiceNumber: createOrderNumber('INV'), source: 'woocommerce', wooCommerceStatus: requestedStatus, createdById: request.user.id, createdByName: request.user.name, createdByRole: request.user.role, wooCommerceId: remote.id, customer: { name: customerName, email: remote.billing?.email || '', phone: remote.billing?.phone || '', address: [remote.billing?.address_1, remote.billing?.address_2, remote.billing?.city, remote.billing?.state, remote.billing?.postcode].filter(Boolean).join(', '), gstin: '' }, warehouse, items, subtotal, discountAmount, shippingAmount, taxRate: subtotal ? Number(((taxAmount / subtotal) * 100).toFixed(2)) : 0, taxAmount, total, paymentMethod: 'woocommerce', paymentStatus: customerPaymentStatus, amountPaid, balanceDue: Math.max(0, total - amountPaid), status: initialOrderStatus, assignedTo: '', assignedName: '', statusHistory: [{ status: initialOrderStatus, userId: request.user.id, userName: request.user.name, note: requestedStatus === 'cancelled' ? 'Imported from WooCommerce cancellation list; contact the customer to confirm' : 'Received from website; waiting for warehouse and packer assignment' }] };
          let created;
          if (context.dataSource === 'mongodb') [created] = await saveWithOrderReferences(
            order, createOrderNumber, () => Order.create([order]), { generatedOrderNumber: false });
          else { created = { ...order, id: `woo-order-${remote.id}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; context.demoOrders.unshift(created); }
          if (requestedStatus === 'processing') await recordActivityEvent('sale_created', created, request.user);
          imported += 1;
        }
        if (remoteOrders.length < 100) break; page += 1;
      }
      const statusLabel = requestedStatus === 'cancelled' ? 'cancelled' : 'processing';
      const message = imported ? `Imported ${imported} ${statusLabel} website order${imported === 1 ? '' : 's'} into Website Orders.` : duplicates ? `No new ${statusLabel} website orders. ${duplicates} already imported; their WooCommerce status was refreshed.` : `No ${statusLabel} website orders were found.`;
      return response.json({ imported, duplicates, warnings, status: requestedStatus, message });
    } catch (error) { return next(error); }
  });
  
  if (production) {
    const frontendDirectory = path.resolve(appDirectory, '../dist');
    app.use(express.static(frontendDirectory, { index: false, maxAge: '1y', immutable: true }));
    app.get(/^\/(?!(?:api|p|i)(?:\/|$)).*/, (_request, response, next) => response.sendFile(path.join(frontendDirectory, 'index.html'), (error) => error && next(error)));
  }
  
}
