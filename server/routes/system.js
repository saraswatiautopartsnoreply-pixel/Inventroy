import { normalizeManagerPermissions, validManagerPermissions } from '../../shared/manager-permissions.js';
import { randomUUID } from 'node:crypto';
import { creditBalance, paymentOrderScope, canAccessPaymentOrder, paymentLinkAmount, verifiedLinkPayment } from '../services/credit-buyers.js';
import { whatsappNumber } from '../../shared/whatsapp-number.js';
import { transactionScope, WAREHOUSES } from '../services/transactions.js';
import { invoiceProfileInput } from '../services/invoice-profile.js';
import { upiSettingsInput } from '../../shared/upi-payment.js';
import { paymentTunnelInputError, paymentTunnelOrigin, renderPaymentOrigin } from '../../shared/payment-origin.js';
import { UpiRequest } from '../models/UpiRequest.js';
import { demoUpiRequests } from '../services/upi-request-store.js';

export function registerSystemRoutes(context) {
  const demoLinkLocks = new Set();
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
    production,
    publicIntegrationSettings,
    requireAdmin,
    requireAuth,
    requireInquiry,
    timingSafeEqual
  } = context;

  async function applyVerifiedOrderPayment(order, link, event) {
    const verified = verifiedLinkPayment(order, link, event);
    if (!verified) return false;
    const { amountPaid, balanceDue, paymentStatus, paymentStatusForLink, received } = verified;
    const credit = order.creditSale || order.paymentMethod === 'credit';
    if (context.dataSource === 'mongodb') {
      const updated = await Order.findOneAndUpdate({ _id: order._id, 'paymentLink.id': link.id,
        amountPaid: order.amountPaid == null ? { $in: [null, 0] } : order.amountPaid }, {
        $set: { amountPaid, balanceDue, paymentStatus, 'paymentLink.status': paymentStatusForLink,
          'paymentLink.lastFailureAt': null, 'paymentLink.lastFailureReason': '' },
        ...(credit ? { $push: { creditPayments: { amount: received, method: 'razorpay', reference: link.id,
          receivedByName: 'Razorpay', receivedAt: new Date() } } } : {}),
      }, { new: true });
      if (!updated) throw new Error('Payment changed during verification. Retry.');
    } else {
      Object.assign(order, { amountPaid, balanceDue, paymentStatus });
      Object.assign(order.paymentLink, { status: paymentStatusForLink, lastFailureAt: null, lastFailureReason: '' });
      if (credit) (order.creditPayments ||= []).push({ amount: received, method: 'razorpay', reference: link.id,
        receivedByName: 'Razorpay', receivedAt: new Date() });
      order.updatedAt = new Date().toISOString();
    }
    return true;
  }

  app.post('/api/transactions/refresh', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = transactionScope(request.user);
      if (!scope) return response.status(403).json({ error: 'Transaction access requires an Admin or Store Manager.' });
      const items = request.body?.items;
      if (!Array.isArray(items) || !items.length || items.length > 30
        || items.some(item => !['order', 'standalone'].includes(item?.type) || !mongoose.isValidObjectId(item.id)))
        return response.status(400).json({ error: 'Select up to 30 valid links to refresh.' });
      const { razorpay: { keyId, keySecret } } = await getIntegrationConfig();
      if (!keyId || !keySecret) return response.status(503).json({ error: 'Razorpay is not configured.' });
      const unique = [...new Map(items.map(item => [item.type + ':' + item.id, item])).values()];
      let checked = 0, updated = 0, failed = 0;
      const active = ['created', 'issued', 'partially_paid'];
      const verify = async item => {
        try {
          const order = item.type === 'order';
          const record = order
            ? await Order.findOne({ _id: item.id, ...scope, 'paymentLink.status': { $in: active } }).lean()
            : await PaymentLink.findOne({ _id: item.id, ...scope, status: { $in: active } }).lean();
          const id = order ? record?.paymentLink?.id : record?.razorpayId;
          if (!id) { failed++; return; }
          const result = await fetch('https://api.razorpay.com/v1/payment_links/' + encodeURIComponent(id), {
            headers: { Authorization: 'Basic ' + Buffer.from(keyId + ':' + keySecret).toString('base64') },
            signal: AbortSignal.timeout(15000),
          });
          const link = await result.json().catch(() => ({}));
          const expected = order ? record.paymentLink.amountPaise : record.amountPaise;
          if (!result.ok || link.id !== id || link.currency !== 'INR' || Number(link.amount) !== expected
            || !Number.isSafeInteger(Number(link.amount_paid)) || Number(link.amount_paid) < 0 || Number(link.amount_paid) > expected
            || Number(link.amount_paid) < Number(order ? Math.max(0, (Number(record.amountPaid || 0) - (record.paymentLink.basePaid || 0)) * 100) : record.amountPaidPaise || 0) - 0.001
            || (link.status === 'paid' && Number(link.amount_paid) !== expected)
            || (link.status === 'partially_paid' && (Number(link.amount_paid) <= 0 || Number(link.amount_paid) >= expected))
            || !['created', 'issued', 'partially_paid', 'paid', 'cancelled', 'expired'].includes(link.status)) { failed++; return; }
          checked++;
          if (order) {
            const event = link.status === 'paid' ? 'payment_link.paid' : link.status === 'partially_paid' ? 'payment_link.partially_paid' : '';
            if (await applyVerifiedOrderPayment(record, link, event)) updated++;
            else if (['cancelled', 'expired'].includes(link.status)) {
              const result = await Order.updateOne({ _id: record._id, 'paymentLink.id': id, 'paymentLink.status': { $in: active } },
                { $set: { 'paymentLink.status': link.status } });
              updated += result.modifiedCount;
            }
          } else if (record.status !== link.status || record.amountPaidPaise !== Number(link.amount_paid)) {
            const result = await PaymentLink.updateOne({ _id: record._id, status: record.status, amountPaidPaise: record.amountPaidPaise },
              { $set: { status: link.status, amountPaidPaise: Number(link.amount_paid),
                ...(link.status === 'paid' ? { lastFailureAt: null, lastFailureReason: '' } : {}) } });
            updated += result.modifiedCount;
          }
        } catch { failed++; }
      };
      for (let i = 0; i < unique.length; i += 4) await Promise.all(unique.slice(i, i + 4).map(verify));
      return response.json({ checked, updated, failed });
    } catch (error) { return next(error); }
  });

  app.post('/api/orders/:id/payment-link/verify', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = paymentOrderScope(request.user);
      if (!scope) return response.status(403).json({ error: 'Your role cannot verify payment links.' });
      if (context.dataSource === 'mongodb' && !mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Order not found.' });
      const order = context.dataSource === 'mongodb'
        ? await Order.findOne({ _id: request.params.id, ...scope }).lean()
        : context.demoOrders.find(item => item.id === request.params.id && Object.entries(scope).every(([key, value]) => String(item[key]) === String(value)));
      if (!order?.paymentLink?.id || !canAccessPaymentOrder(request.user, order)) return response.status(404).json({ error: 'Payment link not found.' });
      const { razorpay: { keyId, keySecret } } = await getIntegrationConfig();
      if (!keyId || !keySecret) return response.status(503).json({ error: 'Razorpay is not configured.' });
      const result = await fetch('https://api.razorpay.com/v1/payment_links/' + encodeURIComponent(order.paymentLink.id), {
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}` }, signal: AbortSignal.timeout(20000),
      });
      const link = await result.json().catch(() => ({}));
      if (!result.ok || link.id !== order.paymentLink.id) return response.status(502).json({ error: 'Razorpay could not verify this link.' });
      const event = link.status === 'paid' ? 'payment_link.paid' : link.status === 'partially_paid' ? 'payment_link.partially_paid' : '';
      const applied = await applyVerifiedOrderPayment(order, link, event);
      if (['cancelled', 'expired'].includes(link.status)) {
        if (context.dataSource === 'mongodb') await Order.updateOne({ _id: order._id, 'paymentLink.id': link.id,
          'paymentLink.status': { $in: ['created', 'issued', 'partially_paid'] } }, { $set: { 'paymentLink.status': link.status } });
        else if (['created', 'issued', 'partially_paid'].includes(order.paymentLink.status)) order.paymentLink.status = link.status;
      }
      return response.json({ status: link.status, applied });
    } catch (error) { return next(error); }
  });

  app.get('/api/health', (_request, response) => {
    const ready = context.dataSource === 'mongodb' && mongoose.connection.readyState === 1;
    response.status(ready || !production ? 200 : 503).json({ release: process.env.RENDER_GIT_COMMIT?.slice(0, 12), ok: ready || !production, source: context.dataSource, cache: context.redisClient?.isReady ? 'ready' : 'disabled', mediaStorage: backblazeConfigured() ? 'backblaze' : 'mongodb' });
  });
  
  app.get('/api/settings', requireAuth, requireInquiry, async (_request, response, next) => {
    try { return response.json({ settings: { ...await loadSystemSettings(), renderPaymentOrigin: renderPaymentOrigin(process.env) } }); }
    catch (error) { return next(error); }
  });
  
  app.patch('/api/settings', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      if (typeof request.body.allowZeroStockSales !== 'boolean') return response.status(400).json({ error: 'Choose whether zero-stock sales are allowed.' });
      if (request.body.managerPermissions !== undefined && !validManagerPermissions(request.body.managerPermissions))
        return response.status(400).json({ error: 'Choose a valid value for every manager permission.' });
      const profile = request.body.invoiceProfile === undefined ? null : invoiceProfileInput(request.body.invoiceProfile);
      if (profile?.error) return response.status(400).json({ error: profile.error });
      const upi = request.body.upiPayment === undefined ? null : upiSettingsInput(request.body.upiPayment);
      if (upi?.error) return response.status(400).json({ error: upi.error });
      if (request.body.useCurrentPaymentOrigin !== undefined && typeof request.body.useCurrentPaymentOrigin !== 'boolean') return response.status(400).json({ error: 'Choose whether to use the current app address.' });
      const tunnelInput = request.body.paymentTunnelUrl === undefined ? undefined : String(request.body.paymentTunnelUrl || '').trim();
      const tunnel = tunnelInput ? paymentTunnelOrigin(tunnelInput, process.env.LOCAL_WORKER_TUNNEL_HOST) : '';
      if (tunnelInput && !tunnel) return response.status(400).json({ error: paymentTunnelInputError(tunnelInput, process.env.LOCAL_WORKER_TUNNEL_HOST) });
      const changes = { ...(request.body.managerPermissions !== undefined ? { managerPermissions: request.body.managerPermissions } : {}), allowZeroStockSales: request.body.allowZeroStockSales, ...(profile ? { invoiceProfile: profile.value } : {}), ...(upi ? { upiPayment: upi.value } : {}),
        ...(request.body.useCurrentPaymentOrigin !== undefined ? { useCurrentPaymentOrigin: request.body.useCurrentPaymentOrigin } : {}),
        ...(tunnelInput !== undefined ? { paymentTunnelUrl: tunnel } : {}) };
      let settings;
      if (context.dataSource === 'mongodb') {
        const saved = await SystemSetting.findOneAndUpdate(
          { key: 'global' },
          { $set: changes },
          { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
        ).lean();
        settings = { managerPermissions: normalizeManagerPermissions(saved.managerPermissions), allowZeroStockSales: saved.allowZeroStockSales !== false, invoiceProfile: saved.invoiceProfile || {}, upiPayment: saved.upiPayment || {}, paymentTunnelUrl: saved.paymentTunnelUrl || '', useCurrentPaymentOrigin: saved.useCurrentPaymentOrigin };
      } else {
        context.demoSystemSettings = { ...context.demoSystemSettings, ...changes };
        settings = { ...context.demoSystemSettings };
      }
      return response.json({ settings: { ...settings, renderPaymentOrigin: renderPaymentOrigin(process.env) } });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/payments/razorpay/status', requireAuth, requireInquiry, async (_request, response, next) => {
    try { return response.json({ razorpay: publicIntegrationSettings(await getIntegrationConfig()).razorpay }); }
    catch (error) { return next(error); }
  });
  
  app.post('/api/orders/:id/payment-link', requireAuth, requireInquiry, async (request, response, next) => {
    const token = randomUUID();
    let locked = false;
    try {
      const { razorpay: { keyId, keySecret } } = await getIntegrationConfig();
      if (!keyId || !keySecret) return response.status(503).json({ error: 'Razorpay is not configured. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET to the server .env file, then restart the server.' });
      const scope = paymentOrderScope(request.user);
      if (!scope) return response.status(403).json({ error: 'Your role cannot create payment links.' });
      if (context.dataSource === 'mongodb' && !mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Order not found.' });
      const order = context.dataSource === 'mongodb'
        ? await Order.findOne({ _id: request.params.id, ...scope })
        : context.demoOrders.find((item) => item.id === request.params.id && Object.entries(scope).every(([key, value]) => String(item[key]) === String(value)));
      if (!order || !canAccessPaymentOrder(request.user, order)) return response.status(404).json({ error: 'Order not found.' });
      const pendingUpi = context.dataSource === 'mongodb'
        ? await UpiRequest.exists({ orderId: String(order._id), status: 'pending' })
        : demoUpiRequests.some(item => item.orderId === String(order.id) && item.status === 'pending');
      if (pendingUpi) return response.status(409).json({ error: 'A direct UPI request is pending for this sale. Verify or cancel it in Payment Links first.' });
      const current = typeof order.toObject === 'function' ? order.toObject() : order;
      if (['pending_approval', 'rejected', 'cancelled'].includes(current.status) || current.paymentStatus === 'refunded') {
        return response.status(409).json({ error: 'Payment links are available for approved, active orders.' });
      }
      const due = creditBalance(current);
      if (due <= 0) return response.status(409).json({ error: 'This order has no balance due.' });
      const requested = paymentLinkAmount(request.body?.amount, due);
      if (requested.error) return response.status(400).json({ error: requested.error });
      if (current.paymentLink?.url && ['created', 'issued', 'partially_paid'].includes(current.paymentLink.status)) {
        if (request.body?.amount != null && current.paymentLink.amountPaise !== requested.amountPaise) {
          return response.status(409).json({ error: 'An active link already exists for a different amount.' });
        }
        return response.json({ order: normalizeOrder(order), paymentLink: current.paymentLink, reused: true });
      }
      if (['created', 'issued', 'partially_paid'].includes(current.paymentLink?.status)) {
        return response.status(409).json({ error: 'An active payment link already exists. Refresh its status first.' });
      }
      if (context.dataSource === 'mongodb') {
        const claim = await Order.findOneAndUpdate({ _id: order._id, ...scope, total: current.total,
          amountPaid: current.amountPaid == null ? { $in: [null, 0] } : current.amountPaid,
          pendingUpiRequest: { $in: ['', null] },
          status: current.status, 'paymentLink.status': { $nin: ['created', 'issued', 'partially_paid'] },
          $or: [{ 'paymentLinkLock.until': { $exists: false } }, { 'paymentLinkLock.until': { $lte: new Date() } }] },
        { $set: { paymentLinkLock: { token, until: new Date(Date.now() + 60000) } } }, { new: true });
        if (!claim) return response.status(409).json({ error: 'This sale changed or a link is being created. Refresh and try again.' });
      } else {
        if (demoLinkLocks.has(request.params.id)) return response.status(409).json({ error: 'A link is being created. Try again shortly.' });
        demoLinkLocks.add(request.params.id);
        order.paymentLinkLock = { token, until: new Date(Date.now() + 60000) };
      }
      locked = true;
      const { amountPaise } = requested;
      const contact = whatsappNumber(current.customer?.phone);
      const razorpayResponse = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          accept_partial: false,
          reference_id: token.replace(/-/g, ''),
          description: `Payment for inventory order ${current.orderNumber}`.slice(0, 255),
          customer: { ...(current.customer?.name ? { name: current.customer.name } : {}),
            ...(contact ? { contact: '+' + contact } : {}), ...(current.customer?.email ? { email: current.customer.email } : {}) },
          notify: { sms: false, email: false },
          reminder_enable: false,
          notes: { inventory_order_id: String(current._id || current.id), invoice_number: String(current.invoiceNumber || '') },
        }), signal: AbortSignal.timeout(20000),
      });
      const link = await razorpayResponse.json().catch(() => ({}));
      if (!razorpayResponse.ok || !link.id || !link.short_url) return response.status(502).json({ error: link.error?.description || 'Razorpay could not create the payment link.' });
      const paymentLink = { id: link.id, url: link.short_url, status: link.status || 'created', amountPaise, basePaid: Number(current.amountPaid || 0), createdAt: new Date() };
      if (context.dataSource === 'mongodb') {
        const saved = await Order.findOneAndUpdate({ _id: order._id, 'paymentLinkLock.token': token },
          { $set: { paymentLink, creditSale: Boolean(current.creditSale || current.paymentMethod === 'credit'), paymentMethod: 'razorpay' },
            $unset: { paymentLinkLock: 1 } }, { new: true });
        if (!saved) return response.status(409).json({ error: 'The sale changed while creating the link. Contact an administrator before retrying.' });
        return response.status(201).json({ order: normalizeOrder(saved), paymentLink });
      } else {
        order.paymentLink = paymentLink;
        if (order.paymentMethod === 'credit') order.creditSale = true;
        order.paymentMethod = 'razorpay';
        order.updatedAt = new Date().toISOString();
      }
      return response.status(201).json({ order: normalizeOrder(order), paymentLink });
    } catch (error) { return next(error); }
    finally {
      if (locked) {
        if (context.dataSource === 'mongodb') {
          try { await Order.updateOne({ _id: request.params.id, 'paymentLinkLock.token': token }, { $unset: { paymentLinkLock: 1 } }); }
          catch (error) { console.error('Payment link lock release failed:', error.message); }
        } else { demoLinkLocks.delete(request.params.id); if (context.demoOrders) {
          const order = context.demoOrders.find(item => item.id === request.params.id);
          if (order?.paymentLinkLock?.token === token) delete order.paymentLinkLock;
        } }
      }
    }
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
      const warehouse = String(request.body?.warehouse || (request.user.role !== 'Admin' ? request.user.warehouse : '') || '').toUpperCase();
      if ((warehouse && !WAREHOUSES.includes(warehouse)) || (request.user.role !== 'Admin' && (!warehouse || warehouse !== request.user.warehouse)))
        return response.status(403).json({ error: 'Choose an authorized warehouse.' });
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
        razorpayId: result.id, url: result.short_url, referenceId, description, amountPaise, warehouse,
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
        const order = await Order.findOne({ 'paymentLink.id': link.id }).lean();
        if (order) {
          const applied = await applyVerifiedOrderPayment(order, link, event);
          if (!applied && ['payment_link.cancelled', 'payment_link.expired'].includes(event) && link.status === event.split('.')[1]) {
            await Order.updateOne({ _id: order._id, 'paymentLink.id': link.id, 'paymentLink.status': { $in: ['created', 'issued', 'partially_paid'] } },
              { $set: { 'paymentLink.status': link.status } });
          }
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
          const applied = await applyVerifiedOrderPayment(order, link, event);
          if (!applied && ['payment_link.cancelled', 'payment_link.expired'].includes(event) && link.status === event.split('.')[1]
            && ['created', 'issued', 'partially_paid'].includes(order.paymentLink.status)) {
            order.paymentLink.status = link.status;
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
