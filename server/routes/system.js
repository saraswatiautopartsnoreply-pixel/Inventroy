export function registerSystemRoutes(context) {
  const {
    Order,
    PaymentLink,
    SystemSetting,
    app,
    backblazeConfigured,
    createHmac,
    createOrderNumber,
    getIntegrationConfig,
    loadSystemSettings,
    mongoose,
    normalizeOrder,
    publicIntegrationSettings,
    requireAdmin,
    requireAuth,
    requireInquiry,
    timingSafeEqual
  } = context;

  app.get('/api/health', (_request, response) => {
    const ready = context.dataSource === 'mongodb' && mongoose.connection.readyState === 1;
    response.status(ready || !production ? 200 : 503).json({ release: process.env.RENDER_GIT_COMMIT?.slice(0, 12), ok: ready || !production, source: context.dataSource, cache: context.redisClient?.isReady ? 'ready' : 'disabled', mediaStorage: backblazeConfigured() ? 'backblaze' : 'mongodb' });
  });
  
  app.get('/api/settings', requireAuth, requireInquiry, async (_request, response, next) => {
    try { return response.json({ settings: await loadSystemSettings() }); }
    catch (error) { return next(error); }
  });
  
  app.patch('/api/settings', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      if (typeof request.body.allowZeroStockSales !== 'boolean') return response.status(400).json({ error: 'Choose whether zero-stock sales are allowed.' });
      let settings;
      if (context.dataSource === 'mongodb') {
        const saved = await SystemSetting.findOneAndUpdate(
          { key: 'global' },
          { $set: { allowZeroStockSales: request.body.allowZeroStockSales } },
          { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
        ).lean();
        settings = { allowZeroStockSales: saved.allowZeroStockSales !== false };
      } else {
        context.demoSystemSettings = { ...context.demoSystemSettings, allowZeroStockSales: request.body.allowZeroStockSales };
        settings = { ...context.demoSystemSettings };
      }
      return response.json({ settings });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/payments/razorpay/status', requireAuth, requireInquiry, async (_request, response, next) => {
    try { return response.json({ razorpay: publicIntegrationSettings(await getIntegrationConfig()).razorpay }); }
    catch (error) { return next(error); }
  });
  
  app.post('/api/orders/:id/payment-link', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const { razorpay: { keyId, keySecret } } = await getIntegrationConfig();
      if (!keyId || !keySecret) return response.status(503).json({ error: 'Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the server .env file, then restart the server.' });
      const order = context.dataSource === 'mongodb'
        ? await Order.findById(request.params.id)
        : context.demoOrders.find((item) => item.id === request.params.id);
      if (!order) return response.status(404).json({ error: 'Order not found.' });
      const current = typeof order.toObject === 'function' ? order.toObject() : order;
      const due = Math.max(0, Number(current.balanceDue ?? (Number(current.total || 0) - Number(current.amountPaid || 0))));
      if (due <= 0) return response.status(409).json({ error: 'This order has no balance due.' });
      if (current.paymentLink?.url && ['created', 'partially_paid'].includes(current.paymentLink.status)) {
        return response.json({ order: normalizeOrder(order), paymentLink: current.paymentLink, reused: true });
      }
      const amountPaise = Math.round(due * 100);
      const razorpayResponse = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          accept_partial: false,
          reference_id: String(current.orderNumber).slice(0, 40),
          description: `Payment for inventory order ${current.orderNumber}`.slice(0, 255),
          customer: { name: current.customer?.name || '', contact: current.customer?.phone || '', email: current.customer?.email || '' },
          notify: { sms: false, email: false },
          reminder_enable: false,
          notes: { inventory_order_id: String(current._id || current.id), invoice_number: String(current.invoiceNumber || '') },
        }),
      });
      const link = await razorpayResponse.json().catch(() => ({}));
      if (!razorpayResponse.ok) return response.status(502).json({ error: link.error?.description || 'Razorpay could not create the payment link.' });
      const paymentLink = { id: link.id, url: link.short_url, status: link.status || 'created', amountPaise, createdAt: new Date() };
      if (context.dataSource === 'mongodb') {
        order.paymentLink = paymentLink;
        order.paymentMethod = 'razorpay';
        await order.save();
      } else {
        order.paymentLink = paymentLink;
        order.paymentMethod = 'razorpay';
        order.updatedAt = new Date().toISOString();
      }
      return response.status(201).json({ order: normalizeOrder(order), paymentLink });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/payment-links', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const items = context.dataSource === 'mongodb'
        ? await PaymentLink.find().sort({ createdAt: -1 }).limit(200).lean()
        : [...context.demoPaymentLinks].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 200);
      return response.json({ items: items.map((item) => ({ ...item, id: String(item._id || item.id), _id: undefined })) });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/payment-links/refresh', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const { razorpay: { keyId, keySecret } } = getIntegrationConfig();
      if (!keyId || !keySecret) return response.status(503).json({ error: 'Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the server .env file, then restart the server.' });
      const terminalStatuses = ['paid', 'cancelled', 'expired'];
      const candidates = context.dataSource === 'mongodb'
        ? await PaymentLink.find({ status: { $nin: terminalStatuses } }).sort({ createdAt: -1 }).limit(50)
        : context.demoPaymentLinks.filter((item) => !terminalStatuses.includes(item.status)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 50);
      let checked = 0; let updated = 0; let failed = 0;
      for (let index = 0; index < candidates.length; index += 5) {
        await Promise.all(candidates.slice(index, index + 5).map(async (record) => {
          try {
            const providerResponse = await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(record.razorpayId)}`, {
              headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}` },
              signal: AbortSignal.timeout(10_000),
            });
            const providerLink = await providerResponse.json().catch(() => ({}));
            if (!providerResponse.ok) { failed += 1; return; }
            checked += 1;
            const nextStatus = String(providerLink.status || record.status);
            const nextAmountPaid = Number(providerLink.amount_paid || 0);
            if (nextStatus !== record.status || nextAmountPaid !== Number(record.amountPaidPaise || 0)) updated += 1;
            record.status = nextStatus;
            record.amountPaidPaise = nextAmountPaid;
            if (nextStatus === 'paid') { record.lastFailureAt = null; record.lastFailureReason = ''; }
            if (context.dataSource === 'mongodb') await record.save();
            else record.updatedAt = new Date().toISOString();
          } catch { failed += 1; }
        }));
      }
      return response.json({ checked, updated, failed, message: `Checked ${checked} pending link${checked === 1 ? '' : 's'} with Razorpay; ${updated} status${updated === 1 ? '' : 'es'} updated.` });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/payment-links', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const { razorpay: { keyId, keySecret } } = await getIntegrationConfig();
      if (!keyId || !keySecret) return response.status(503).json({ error: 'Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the server .env file, then restart the server.' });
      const amount = Number(request.body?.amount);
      const amountPaise = Math.round(amount * 100);
      if (!Number.isFinite(amount) || amount <= 0 || amountPaise < 1) return response.status(400).json({ error: 'Enter a payment amount greater than ₹0.' });
      const description = String(request.body?.description || '').trim().slice(0, 255);
      if (!description) return response.status(400).json({ error: 'Enter a description for this payment link.' });
      const customer = { name: String(request.body?.customer?.name || '').trim().slice(0, 100), email: String(request.body?.customer?.email || '').trim().slice(0, 150), phone: String(request.body?.customer?.phone || '').trim().slice(0, 40) };
      const referenceId = String(request.body?.referenceId || createOrderNumber('PL')).trim();
      if (!referenceId || referenceId.length > 40 || !/^[a-zA-Z0-9_-]+$/.test(referenceId)) return response.status(400).json({ error: 'Reference ID can contain letters, numbers, dashes, and underscores (up to 40 characters).' });
      const referenceExists = context.dataSource === 'mongodb'
        ? await PaymentLink.exists({ referenceId })
        : context.demoPaymentLinks.some((item) => item.referenceId === referenceId);
      if (referenceExists) return response.status(409).json({ error: 'That reference ID is already in use. Enter a different one.' });
      let expireBy;
      if (request.body?.expiresAt) {
        expireBy = new Date(request.body.expiresAt);
        const now = Date.now();
        const maxExpiry = new Date(now); maxExpiry.setMonth(maxExpiry.getMonth() + 6);
        if (!Number.isFinite(expireBy.getTime()) || expireBy.getTime() <= now || expireBy.getTime() > maxExpiry.getTime()) return response.status(400).json({ error: 'Expiry must be a future date within six months.' });
      }
      const payload = {
        amount: amountPaise, currency: 'INR', accept_partial: false, reference_id: referenceId,
        description, ...(Object.values(customer).some(Boolean) ? { customer } : {}), notify: { sms: false, email: false }, reminder_enable: false,
        ...(expireBy ? { expire_by: Math.floor(expireBy.getTime() / 1000) } : {}),
        notes: { created_from: 'saraswati_inventory', created_by: String(request.user.id).slice(0, 100) },
      };
      const razorpayResponse = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000),
      });
      const result = await razorpayResponse.json().catch(() => ({}));
      if (!razorpayResponse.ok) return response.status(502).json({ error: result.error?.description || 'Razorpay could not create the payment link.' });
      const record = {
        razorpayId: result.id, url: result.short_url, referenceId, description, amountPaise,
        amountPaidPaise: Number(result.amount_paid || 0), status: result.status || 'created', customer,
        expiresAt: expireBy || null, createdById: request.user.id, createdByName: request.user.name,
      };
      const saved = context.dataSource === 'mongodb'
        ? await PaymentLink.create(record)
        : { ...record, id: `pl-${Date.now()}`, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      if (context.dataSource !== 'mongodb') context.demoPaymentLinks.unshift(saved);
      const savedValue = typeof saved.toObject === 'function' ? saved.toObject() : saved;
      return response.status(201).json({ paymentLink: { ...savedValue, id: String(saved._id || saved.id), _id: undefined } });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/webhooks/razorpay', async (request, response) => {
    let webhookSecret;
    try { webhookSecret = (await getIntegrationConfig()).razorpay.webhookSecret; }
    catch { return response.status(503).json({ error: 'Razorpay webhook secret is not available.' }); }
    const signature = request.get('x-razorpay-signature') || '';
    if (!webhookSecret || !signature || !request.rawBody) return response.status(400).json({ error: 'Invalid webhook configuration or signature.' });
    const expected = createHmac('sha256', webhookSecret).update(request.rawBody).digest();
    let received;
    try { received = Buffer.from(signature, 'hex'); } catch { return response.status(400).json({ error: 'Invalid webhook signature.' }); }
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return response.status(401).json({ error: 'Invalid webhook signature.' });
    try {
      const event = request.body?.event;
      const link = request.body?.payload?.payment_link?.entity;
      const payment = request.body?.payload?.payment?.entity;
      if (event === 'payment.failed' && payment) {
        const paymentLinkId = payment.payment_link_id || payment.invoice_id;
        if (!paymentLinkId || !payment.id) return response.json({ received: true, ignored: true });
        const failedAt = Number.isFinite(Number(payment.created_at)) ? new Date(Number(payment.created_at) * 1000) : new Date();
        const failureReason = String(payment.error_description || payment.error_reason || 'Payment attempt failed').slice(0, 160);
        if (context.dataSource === 'mongodb') {
          const order = await Order.findOne({ 'paymentLink.id': paymentLinkId });
          if (order) {
            const ids = order.paymentLink.failedPaymentIds || [];
            if (!ids.includes(payment.id)) {
              order.paymentLink.failedPaymentIds = [...ids, payment.id].slice(-20);
              order.paymentLink.failedAttempts = (order.paymentLink.failedAttempts || 0) + 1;
              order.paymentLink.lastFailureAt = failedAt;
              order.paymentLink.lastFailureReason = failureReason;
              await order.save();
            }
          } else {
            const customLink = await PaymentLink.findOne({ razorpayId: paymentLinkId });
            if (!customLink) return response.json({ received: true, unmatched: true });
            if (!(customLink.failedPaymentIds || []).includes(payment.id)) {
              customLink.failedPaymentIds = [...(customLink.failedPaymentIds || []), payment.id].slice(-20);
              customLink.failedAttempts = (customLink.failedAttempts || 0) + 1;
              customLink.lastFailureAt = failedAt;
              customLink.lastFailureReason = failureReason;
              await customLink.save();
            }
          }
        } else {
          const order = context.demoOrders.find((item) => item.paymentLink?.id === paymentLinkId);
          const customLink = context.demoPaymentLinks.find((item) => item.razorpayId === paymentLinkId);
          const record = order?.paymentLink || customLink;
          if (!record) return response.json({ received: true, unmatched: true });
          const ids = record.failedPaymentIds || [];
          if (!ids.includes(payment.id)) {
            record.failedPaymentIds = [...ids, payment.id].slice(-20);
            record.failedAttempts = (record.failedAttempts || 0) + 1;
            record.lastFailureAt = failedAt.toISOString();
            record.lastFailureReason = failureReason;
            if (order) order.updatedAt = new Date().toISOString();
            else customLink.updatedAt = new Date().toISOString();
          }
        }
        return response.json({ received: true });
      }
      if (!link?.id) return response.json({ received: true, ignored: true });
      const payableEvents = ['payment_link.paid', 'payment_link.partially_paid'];
      if (context.dataSource === 'mongodb') {
        const order = await Order.findOne({ 'paymentLink.id': link.id });
        if (order) {
          order.paymentLink.status = String(link.status || (event === 'payment_link.paid' ? 'paid' : 'partially_paid'));
          if (payableEvents.includes(event)) {
            order.amountPaid = Math.min(Number(order.total || 0), Number(link.amount_paid || 0) / 100);
            order.balanceDue = Math.max(0, Number(order.total || 0) - order.amountPaid);
            order.paymentStatus = order.balanceDue === 0 ? 'paid' : order.amountPaid > 0 ? 'partial' : 'unpaid';
            if (event === 'payment_link.paid') { order.paymentLink.lastFailureAt = null; order.paymentLink.lastFailureReason = ''; }
          }
          await order.save();
        } else {
          const customLink = await PaymentLink.findOne({ razorpayId: link.id });
          if (!customLink) return response.json({ received: true, unmatched: true });
          customLink.status = String(link.status || (event === 'payment_link.paid' ? 'paid' : 'partially_paid'));
          if (payableEvents.includes(event)) customLink.amountPaidPaise = Number(link.amount_paid || 0);
          if (event === 'payment_link.paid') { customLink.lastFailureAt = null; customLink.lastFailureReason = ''; }
          await customLink.save();
        }
      } else {
        const order = context.demoOrders.find((item) => item.paymentLink?.id === link.id);
        if (order) {
          order.paymentLink.status = String(link.status || (event === 'payment_link.paid' ? 'paid' : 'partially_paid'));
          if (payableEvents.includes(event)) {
            order.amountPaid = Math.min(Number(order.total || 0), Number(link.amount_paid || 0) / 100);
            order.balanceDue = Math.max(0, Number(order.total || 0) - order.amountPaid);
            order.paymentStatus = order.balanceDue === 0 ? 'paid' : order.amountPaid > 0 ? 'partial' : 'unpaid';
            if (event === 'payment_link.paid') { order.paymentLink.lastFailureAt = null; order.paymentLink.lastFailureReason = ''; }
          }
          order.updatedAt = new Date().toISOString();
        } else {
          const customLink = context.demoPaymentLinks.find((item) => item.razorpayId === link.id);
          if (!customLink) return response.json({ received: true, unmatched: true });
          customLink.status = String(link.status || (event === 'payment_link.paid' ? 'paid' : 'partially_paid'));
          if (payableEvents.includes(event)) customLink.amountPaidPaise = Number(link.amount_paid || 0);
          if (event === 'payment_link.paid') { customLink.lastFailureAt = null; customLink.lastFailureReason = ''; }
          customLink.updatedAt = new Date().toISOString();
        }
      }
      return response.json({ received: true });
    } catch (error) {
      console.error('Razorpay webhook processing failed:', error.message);
      return response.status(500).json({ error: 'Webhook processing failed.' });
    }
  });
  
}
