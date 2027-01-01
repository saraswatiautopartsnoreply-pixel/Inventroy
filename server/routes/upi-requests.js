import { randomBytes } from 'node:crypto';
import { AdminDeletion } from '../models/AdminDeletion.js';
import { UpiRequest } from '../models/UpiRequest.js';
import { creditBalance, paymentLinkAmount, paymentOrderScope, canAccessPaymentOrder } from '../services/credit-buyers.js';
import { upiPaymentUri, validUpiId } from '../../shared/upi-payment.js';
import { WAREHOUSES } from '../services/transactions.js';
import { demoUpiRequests } from '../services/upi-request-store.js';
import { upiSharePath } from './public-upi.js';
import { checkPaymentShareOrigin, currentPaymentOrigin, resolvePaymentOrigin } from '../services/payment-share-origin.js';

export function registerUpiRequestRoutes(context) {
  const { app, requireAuth, requireInquiry, Order, mongoose, loadSystemSettings } = context;
  const demo = demoUpiRequests;
  const requestScope = user => user.role === 'Admin' ? {} : user.role === 'Store Manager'
    ? { $or: [...(user.warehouse ? [{ warehouse: user.warehouse }] : []), { orderId: { $nin: ['', null] } }] } : user.role === 'Sales Person' && user.id
      ? { $or: [{ createdById: user.id }, { orderOwnerId: user.id }] } : null;
  const matches = (row, scope) => Object.entries(scope).every(([key, value]) => key === '$or'
    ? value.some(part => matches(row, part)) : value && typeof value === 'object' && value.$nin
      ? !value.$nin.includes(row[key] ?? null) : String(row[key]) === String(value));
  const orderFor = async (id, user, session) => {
    const scope = paymentOrderScope(user);
    if (!scope) return null;
    if (context.dataSource !== 'mongodb') {
      const row = context.demoOrders.find(row => String(row.id) === id && matches(row, scope));
      return row && canAccessPaymentOrder(user, row) ? row : null;
    }
    if (!mongoose.isValidObjectId(id)) return null;
    const query = Order.findOne({ _id: id, ...scope });
    if (session) query.session(session);
    const row = await query.lean();
    return row && canAccessPaymentOrder(user, row) ? row : null;
  };
  const eligible = order => order && (order.creditSale || order.paymentMethod === 'credit')
    && !['pending_approval', 'rejected', 'cancelled'].includes(order.status) && order.paymentStatus !== 'refunded';
  const activeLink = order => order?.paymentLinkLock?.until > new Date()
    || ['created', 'issued', 'partially_paid'].includes(order?.paymentLink?.status);
  const view = record => {
    const row = record.toObject ? record.toObject() : record;
    const { shareToken, ...details } = row;
    return { ...details, id: String(row._id || row.id), _id: undefined, url: upiPaymentUri(row),
      sharePath: upiSharePath(shareToken), shareOrigin: '' };
  };
  const find = async (id, scope, session) => {
    if (context.dataSource !== 'mongodb') return demo.find(row => row.id === id && matches(row, scope));
    if (!mongoose.isValidObjectId(id)) return null;
    const query = UpiRequest.findOne({ _id: id, ...scope });
    if (session) query.session(session);
    return query.lean();
  };
  const fail = (message, status = 409) => Object.assign(new Error(message), { status });
  app.post('/api/upi-requests/:id/share', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const scope = requestScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Payment request access required.' });
      let row = await find(req.params.id, scope);
      if (!row) return res.status(404).json({ error: 'Payment request not found.' });
      if (!upiSharePath(row.shareToken)) {
        const shareToken = randomBytes(16).toString('hex');
        if (context.dataSource === 'mongodb') {
          row = await UpiRequest.findOneAndUpdate({ _id: row._id, $or: [
            { shareToken: { $exists: false } }, { shareToken: '' }, { shareToken: null }
          ] }, { $set: { shareToken } }, { new: true }).lean() || await find(req.params.id, scope);
        } else row.shareToken = shareToken;
      }
      if (!row) return res.status(404).json({ error: 'Payment request not found.' });
      res.set('Cache-Control', 'private, no-store');
      const settings = await loadSystemSettings();
      const origin = await resolvePaymentOrigin(settings, process.env, currentPaymentOrigin(req));
      const shareOrigin = await checkPaymentShareOrigin(origin, upiSharePath(row.shareToken), fetch, process.env, { sharedOrigin: settings.useCurrentPaymentOrigin === true });
      return res.json({ request: { ...view(row), shareOrigin }, ...(shareOrigin ? {} : {
        shareWarning: 'The public payment address is unavailable. Use the UPI link or QR, or open the app through its public HTTPS address.'
      }) });
    } catch (error) { return next(error); }
  });
  app.get('/api/upi-requests', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const scope = requestScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Payment request access required.' });
      const orderId = String(req.query?.orderId || '');
      if (orderId && !await orderFor(orderId, req.user)) return res.status(404).json({ error: 'Sale not found.' });
      const filter = orderId ? { ...scope, orderId, status: 'pending' } : scope;
      const rows = context.dataSource === 'mongodb' ? await UpiRequest.find(filter).sort({ createdAt: -1 }).limit(100).lean()
        : demo.filter(row => matches(row, filter)).slice(0, 100);
      res.set('Cache-Control', 'private, no-store');
      return res.json({ items: rows.map(view) });
    } catch (error) { return next(error); }
  });
  app.get('/api/upi-requests/:id', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const scope = requestScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Payment request access required.' });
      const row = await find(req.params.id, scope);
      if (!row) return res.status(404).json({ error: 'Payment request not found.' });
      res.set('Cache-Control', 'private, no-store');
      return res.json({ request: view(row) });
    } catch (error) { return next(error); }
  });
  app.post('/api/upi-requests', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      if (!requestScope(req.user)) return res.status(403).json({ error: 'Payment request access required.' });
      const settings = await loadSystemSettings();
      const { upiId, payeeName } = settings.upiPayment || {};
      if (!validUpiId(upiId) || !payeeName) return res.status(400).json({ error: 'Set the business UPI ID and payee name in System settings first.' });
      const orderId = String(req.body?.orderId || '');
      const order = orderId ? await orderFor(orderId, req.user) : null;
      if (orderId && !eligible(order)) return res.status(404).json({ error: 'Active credit sale not found.' });
      if (order && activeLink(order)) return res.status(409).json({ error: 'An active Razorpay link exists for this sale.' });
      if (req.body?.amount == null || req.body.amount === '') return res.status(400).json({ error: 'Enter a payment amount.' });
      const amount = paymentLinkAmount(req.body.amount, order ? creditBalance(order) : Number.MAX_SAFE_INTEGER / 100);
      if (amount.error || !Number.isSafeInteger(amount.amountPaise)) return res.status(400).json({ error: amount.error || 'Invalid amount.' });
      if (orderId) {
        const existing = context.dataSource === 'mongodb' ? await UpiRequest.findOne({ orderId, status: 'pending' }).lean()
          : demo.find(row => row.orderId === orderId && row.status === 'pending');
        if (existing) return res.status(409).json({ error: 'A UPI request is already pending for this sale. Open it in Payment Links.' });
      }
      const description = String(req.body?.description || '').trim().slice(0, 255);
      if (!description) return res.status(400).json({ error: 'Enter a payment description.' });
      const warehouse = order?.warehouse || String(req.body?.warehouse || req.user.warehouse || '').toUpperCase();
      if ((warehouse && !WAREHOUSES.includes(warehouse)) || (!order && req.user.role !== 'Admin' && (!warehouse || warehouse !== req.user.warehouse)))
        return res.status(403).json({ error: 'Choose an authorized warehouse.' });
      const row = { reference: 'S' + randomBytes(12).toString('hex').toUpperCase(), shareToken: randomBytes(16).toString('hex'), upiId, payeeName,
        amountPaise: amount.amountPaise, description, warehouse, orderId, orderNumber: order?.orderNumber || '', orderOwnerId: order?.createdById || '',
        customerName: String(order?.customer?.name || req.body?.customerName || '').trim().slice(0, 100),
        phone: String(order?.customer?.phone || req.body?.phone || '').trim().slice(0, 40),
        createdById: req.user.id, createdByName: req.user.name, status: 'pending', createdAt: new Date() };
      let saved;
      if (context.dataSource === 'mongodb') {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            if (order) {
              const claimed = await Order.updateOne({ _id: order._id, status: order.status, total: order.total,
                amountPaid: order.amountPaid == null ? { $in: [null, 0] } : order.amountPaid,
                pendingUpiRequest: { $in: ['', null] }, 'paymentLink.status': { $nin: ['created', 'issued', 'partially_paid'] },
                $or: [{ 'paymentLinkLock.until': { $exists: false } }, { 'paymentLinkLock.until': { $lte: new Date() } }] },
              { $set: { pendingUpiRequest: row.reference } }, { session });
              if (!claimed.modifiedCount) throw fail('The sale changed or another payment request is active. Refresh and try again.');
            }
            [saved] = await UpiRequest.create([row], { session });
          });
        } finally { await session.endSession(); }
      } else {
        saved = { ...row, id: row.reference };
        if (order) order.pendingUpiRequest = row.reference;
        demo.unshift(saved);
      }
      return res.status(201).json({ request: view(saved) });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'A UPI request already exists for this sale.' });
      return next(error);
    }
  });
  app.post('/api/upi-requests/:id/verify', requireAuth, requireInquiry, async (req, res, next) => {
    const scope = requestScope(req.user);
    if (!scope) return res.status(403).json({ error: 'Payment request access required.' });
    const bankReference = String(req.body?.bankReference || '').trim().toUpperCase();
    if (req.body?.confirmed !== true || !/^[A-Z0-9-]{6,100}$/.test(bankReference))
      return res.status(400).json({ error: 'Confirm the bank credit and enter its transaction reference.' });
    const apply = async session => {
      const row = await find(req.params.id, scope, session);
      if (!row) throw fail('Payment request not found.', 404);
      if (row.status !== 'pending') throw fail('This request is no longer pending.');
      if (session && await AdminDeletion.exists({ type: 'upi', 'snapshot.bankReference': bankReference }).session(session))
        throw fail('This bank reference was previously recorded and deleted. Reconcile it in the deletion audit.');
      const order = row.orderId ? await orderFor(row.orderId, req.user, session) : null;
      if (row.orderId && (!eligible(order) || activeLink(order) || creditBalance(order) * 100 + 0.001 < row.amountPaise))
        throw fail('The linked sale changed or has an active Razorpay link. Refresh before recording payment.');
      if (context.dataSource !== 'mongodb' && demo.some(item => item.bankReference === bankReference)) throw fail('This bank reference is already recorded.');
      if (order) {
        const amount = row.amountPaise / 100;
        const amountPaid = Math.round((Number(order.amountPaid || 0) + amount) * 100) / 100;
        const balanceDue = Math.round((Number(order.total) - amountPaid) * 100) / 100;
        const changes = { amountPaid, balanceDue, paymentStatus: balanceDue === 0 ? 'paid' : 'partial', creditSale: true };
        const payment = { amount, method: 'upi', reference: bankReference, receivedById: req.user.id, receivedByName: req.user.name, receivedAt: new Date() };
        if (session) {
          const updated = await Order.updateOne({ _id: order._id, total: order.total, amountPaid: order.amountPaid == null ? { $in: [null, 0] } : order.amountPaid,
            pendingUpiRequest: row.reference,
            status: order.status, 'paymentLink.status': { $nin: ['created', 'issued', 'partially_paid'] },
            $or: [{ 'paymentLinkLock.until': { $exists: false } }, { 'paymentLinkLock.until': { $lte: new Date() } }] },
          { $set: { ...changes, pendingUpiRequest: '' }, $push: { creditPayments: payment } }, { session });
          if (!updated.modifiedCount) throw fail('The sale changed. Refresh and try again.');
        } else { Object.assign(order, changes, { pendingUpiRequest: '' }); (order.creditPayments ||= []).push(payment); }
      }
      const changes = { status: 'verified', bankReference, verifiedById: req.user.id, verifiedAt: new Date() };
      if (session) {
        const updated = await UpiRequest.updateOne({ _id: row._id, status: 'pending' }, { $set: changes }, { session });
        if (!updated.modifiedCount) throw fail('This request changed. Refresh and try again.');
      } else Object.assign(row, changes);
      return { ...row, ...changes };
    };
    try {
      let result;
      if (context.dataSource === 'mongodb') {
        const session = await mongoose.startSession();
        try { await session.withTransaction(async () => { result = await apply(session); }); }
        finally { await session.endSession(); }
      } else result = await apply(null);
      return res.json({ request: view(result) });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'This bank reference is already recorded.' });
      return next(error);
    }
  });
  app.post('/api/upi-requests/:id/cancel', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const scope = requestScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Payment request access required.' });
      const row = await find(req.params.id, scope);
      if (!row) return res.status(404).json({ error: 'Payment request not found.' });
      if (row.status !== 'pending') return res.status(409).json({ error: 'Only pending requests can be cancelled.' });
      if (context.dataSource === 'mongodb') {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const updated = await UpiRequest.updateOne({ _id: row._id, status: 'pending' }, { $set: { status: 'cancelled' } }, { session });
            if (!updated.modifiedCount) throw fail('Request changed. Refresh and try again.');
            if (row.orderId && mongoose.isValidObjectId(row.orderId))
              await Order.updateOne({ _id: row.orderId, pendingUpiRequest: row.reference }, { $set: { pendingUpiRequest: '' } }, { session });
          });
        } finally { await session.endSession(); }
      } else {
        row.status = 'cancelled';
        const order = row.orderId && context.demoOrders.find(item => String(item.id) === row.orderId);
        if (order?.pendingUpiRequest === row.reference) order.pendingUpiRequest = '';
      }
      return res.json({ request: view({ ...row, status: 'cancelled' }) });
    } catch (error) { return next(error); }
  });
}
