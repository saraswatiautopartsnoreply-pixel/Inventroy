import { creditBalance, creditBuyerView, creditPaymentInput, creditBuyerScope, indiaDate, validCreditDate } from '../services/credit-buyers.js';
import { whatsappNumber } from '../../shared/whatsapp-number.js';
import { checkoutCreditMatches, checkoutCreditQuery, groupCreditOrders, loadCreditOrderMetadata } from '../services/checkout-credit.js';
import { UpiRequest } from '../models/UpiRequest.js';
import { demoUpiRequests } from '../services/upi-request-store.js';
import { PartyAccount } from '../models/PartyAccount.js';
import { creditExposurePaise, parseCreditLimit } from '../services/credit-limits.js';

const creditFilter = { $or: [{ creditSale: true }, { paymentMethod: 'credit' }], status: { $nin: ['cancelled', 'rejected'] } };
const isCredit = order => order.creditSale === true || order.paymentMethod === 'credit';
const matchesScope = (order, scope) => Object.entries(scope).every(([key, value]) => String(order[key]) === String(value));
const canCollect = order => !['pending_approval', 'rejected', 'cancelled'].includes(order.status) && order.paymentStatus !== 'refunded';
const groupLimit = (group, limits) => {
  const ids = [...new Set(group.orders.map(order => order.customerAccountId).filter(Boolean))];
  const root = group.orders.find(order => String(order._id || order.id) === group.id);
  return { creditLimitPaise: ids.length === 1 ? limits.get(ids[0]) ?? null : root?.creditLimitPaise ?? null,
    limitEditable: ids.length <= 1 };
};

export function registerCreditBuyerRoutes(context) {
  const { app, requireAuth, requireInquiry, Order, normalizeOrder } = context;
  const scopeFor = (request, response) => {
    const scope = creditBuyerScope(request.user);
    if (!scope) response.status(403).json({ error: 'Your role cannot access credit buyers.' });
    return scope;
  };
  async function findOrder(request, scope) {
    if (context.dataSource === 'mongodb') {
      if (!context.mongoose.isValidObjectId(request.params.id)) return null;
      return Order.findOne({ _id: request.params.id, ...scope, ...creditFilter }).lean();
    }
    return (context.demoOrders || []).find(order => String(order.id) === request.params.id && isCredit(order)
      && !['cancelled', 'rejected'].includes(order.status) && matchesScope(order, scope)) || null;
  }
  app.post('/api/credit-buyers/checkout-check', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      response.set('Cache-Control', 'private, no-store');
      const scope = scopeFor(request, response);
      if (!scope) return;
      const identity = checkoutCreditQuery(request.body || {});
      if (!identity.alternatives.length) return response.json({ matches: [] });
      const orders = await loadCreditOrderMetadata(context, scope);
      return response.json({ matches: checkoutCreditMatches(orders, identity) });
    } catch (error) { return next(error); }
  });
  app.get('/api/credit-buyers/groups', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      response.set('Cache-Control', 'private, no-store');
      const scope = scopeFor(request, response);
      if (!scope) return;
      const filter = ['outstanding', 'paid', 'overdue', 'all'].includes(request.query.filter) ? request.query.filter : 'outstanding';
      const q = String(request.query.q || '').trim().toLowerCase().slice(0, 100);
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1)), size = 20;
      const today = indiaDate();
      const groups = groupCreditOrders(await loadCreditOrderMetadata(context, scope, true), true).map(group => {
        const total = group.orders.reduce((sum, order) => sum + Number(order.total || 0), 0);
        const paid = group.orders.reduce((sum, order) => sum + Number(order.amountPaid || 0), 0);
        const pending = group.orders.filter(order => order.status === 'pending_approval').length;
        const due = group.orders.filter(order => order.status !== 'pending_approval').reduce((sum, order) => sum + creditBalance(order), 0);
        const overdue = group.orders.filter(order => order.status !== 'pending_approval' && creditBuyerView(order, today).overdue).length;
        return { ...group, total, paid, due: Math.round(due * 100) / 100, overdue, pending };
      }).filter(group => (filter === 'all' || (filter === 'paid' ? !group.due && !group.pending : filter === 'overdue' ? group.overdue > 0 : group.due > 0 || group.pending > 0))
        && (!q || group.orders.some(order => [order.customer?.name, order.customer?.phone, order.customer?.gstin, order.orderNumber, order.invoiceNumber]
          .some(value => String(value || '').toLowerCase().includes(q)))))
        .sort((a, b) => Math.max(...b.orders.map(o => +new Date(o.createdAt || 0))) - Math.max(...a.orders.map(o => +new Date(o.createdAt || 0))));
      const summary = groups.reduce((s, g) => ({ count: s.count + g.orders.length, total: s.total + g.total, paid: s.paid + g.paid,
        due: s.due + g.due, overdue: s.overdue + g.overdue }), { count: 0, total: 0, paid: 0, due: 0, overdue: 0 });
      const selected = groups.slice((page - 1) * size, page * size);
      const ids = selected.flatMap(group => group.orders.map(order => String(order._id || order.id)));
      const full = context.dataSource === 'mongodb' && ids.length ? await Order.find({ _id: { $in: ids }, ...scope }).lean() : context.demoOrders || [];
      const byId = new Map(full.map(order => [String(order._id || order.id), order]));
      const accountIds = [...new Set(selected.flatMap(group => group.orders.map(order => order.customerAccountId).filter(Boolean)))];
      const accounts = accountIds.length ? await PartyAccount.find({ _id: { $in: accountIds } }).select('creditLimitPaise').lean() : [];
      const limits = new Map(accounts.map(account => [String(account._id), account.creditLimitPaise ?? null]));
      const items = selected.map(group => ({ id: group.id, name: group.name, phoneEnding: group.phone.slice(-4), total: group.total,
        paid: group.paid, due: group.due, overdue: group.overdue, pending: group.pending,
        ...groupLimit(group, limits), usedPaise: creditExposurePaise(group.orders),
        orders: group.orders.map(order => creditBuyerView(byId.get(String(order._id || order.id)) || order, today)).reverse() }));
      return response.json({ items, summary, page, pages: Math.max(1, Math.ceil(groups.length / size)) });
    } catch (error) { return next(error); }
  });
  app.patch('/api/credit-buyers/groups/:id/limit', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = scopeFor(request, response);
      if (!scope) return;
      if (!['Admin', 'Store Manager'].includes(request.user.role)) return response.status(403).json({ error: 'Manager access required to change credit limits.' });
      const limit = parseCreditLimit(request.body?.creditLimit);
      if (limit.error) return response.status(400).json({ error: limit.error });
      const groups = groupCreditOrders(await loadCreditOrderMetadata(context, scope, true), true);
      const group = groups.find(item => item.id === request.params.id);
      if (!group) return response.status(404).json({ error: 'Credit buyer not found.' });
      const accountIds = [...new Set(group.orders.map(order => order.customerAccountId).filter(Boolean))];
      if (accountIds.length > 1) return response.status(409).json({ error: 'This group contains multiple accounts. Edit each limit in Accounts.' });
      if (context.dataSource === 'mongodb') {
        const updated = accountIds.length
          ? await PartyAccount.findByIdAndUpdate(accountIds[0], { $set: { creditLimitPaise: limit.paise }, $inc: { creditVersion: 1 } }, { new: true }).lean()
          : await Order.findByIdAndUpdate(group.id, { $set: { creditLimitPaise: limit.paise }, $inc: { creditVersion: 1 } }, { new: true }).lean();
        if (!updated) return response.status(404).json({ error: 'Credit buyer not found.' });
      } else {
        const root = (context.demoOrders || []).find(order => String(order.id) === group.id);
        if (!root || accountIds.length) return response.status(409).json({ error: 'This limit cannot be edited in demo mode.' });
        root.creditLimitPaise = limit.paise;
      }
      return response.json({ creditLimitPaise: limit.paise });
    } catch (error) { return next(error); }
  });
  app.get('/api/credit-buyers', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      response.set('Cache-Control', 'private, no-store');
      const scope = scopeFor(request, response);
      if (!scope) return;
      const filter = ['outstanding', 'paid', 'overdue', 'all'].includes(request.query.filter) ? request.query.filter : 'outstanding';
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      const q = String(request.query.q || '').trim().slice(0, 100);
      const today = indiaDate();
      const size = 50;
      let items, summary, count;
      if (context.dataSource === 'mongodb') {
        const search = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const match = { ...creditFilter, ...scope, ...(q ? { $and: [{ $or: ['customer.name', 'customer.phone', 'customer.gstin', 'orderNumber', 'invoiceNumber'].map(key => ({ [key]: { $regex: search, $options: 'i' } })) }] } : {}) };
        const statusMatch = filter === 'paid' ? { _balance: 0 } : filter === 'overdue'
          ? { _balance: { $gt: 0 }, creditDueDate: { $type: 'string', $ne: '', $lt: today } }
          : filter === 'outstanding' ? { _balance: { $gt: 0 } } : {};
        const result = await Order.aggregate([
          { $match: match },
          { $addFields: { _balance: { $max: [0, { $round: [{ $subtract: [{ $ifNull: ['$total', 0] }, { $ifNull: ['$amountPaid', 0] }] }, 2] }] } } },
          { $match: statusMatch },
          { $facet: {
            items: [{ $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * size }, { $limit: size }],
            summary: [{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$total' }, paid: { $sum: '$amountPaid' }, due: { $sum: '$_balance' },
              overdue: { $sum: { $cond: [{ $and: [{ $gt: ['$_balance', 0] }, { $gt: [{ $ifNull: ['$creditDueDate', ''] }, ''] }, { $lt: ['$creditDueDate', today] }] }, 1, 0] } } } }],
          } },
        ]).option({ maxTimeMS: 10000 });
        items = (result[0]?.items || []).map(order => creditBuyerView(order, today));
        summary = result[0]?.summary?.[0] || { count: 0, total: 0, paid: 0, due: 0, overdue: 0 };
        count = summary.count;
      } else {
        const matching = (context.demoOrders || []).filter(order => isCredit(order) && matchesScope(order, scope) && !['cancelled', 'rejected'].includes(order.status)
          && (!q || [order.customer?.name, order.customer?.phone, order.customer?.gstin, order.orderNumber, order.invoiceNumber].some(value => String(value || '').toLowerCase().includes(q.toLowerCase()))))
          .map(order => creditBuyerView(order, today)).filter(order => filter === 'all' || (filter === 'paid' ? !order.balanceDue : filter === 'overdue' ? order.overdue : order.balanceDue > 0))
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        count = matching.length;
        summary = matching.reduce((s, order) => ({ count, total: s.total + order.total, paid: s.paid + order.amountPaid, due: s.due + order.balanceDue, overdue: s.overdue + Number(order.overdue) }), { total: 0, paid: 0, due: 0, overdue: 0 });
        items = matching.slice((page - 1) * size, page * size);
      }
      return response.json({ items, summary, page, pages: Math.max(1, Math.ceil(count / size)) });
    } catch (error) { return next(error); }
  });
  app.post('/api/credit-buyers/:id/payments', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = scopeFor(request, response);
      if (!scope) return;
      const order = await findOrder(request, scope);
      if (!order) return response.status(404).json({ error: 'Credit sale not found.' });
      if (!canCollect(order)) return response.status(409).json({ error: 'Payments can be recorded after approval on an active sale.' });
      const pendingUpi = context.dataSource === 'mongodb'
        ? await UpiRequest.exists({ orderId: String(order._id), status: 'pending' })
        : demoUpiRequests.some(item => item.orderId === String(order.id) && item.status === 'pending');
      if (pendingUpi) return response.status(409).json({ error: 'Verify or cancel the pending direct UPI request in Payment Links first.' });
      if (order.paymentLinkLock?.until > new Date()) return response.status(409).json({ error: 'A Razorpay link is being created. Refresh and try again.' });
      if (creditBuyerView(order).paymentLinkActive) return response.status(409).json({ error: 'An active payment link exists. Use its payment status before recording a manual payment.' });
      const balance = creditBalance(order);
      const input = creditPaymentInput(request.body, balance);
      if (input.error) return response.status(400).json({ error: input.error });
      const payment = { ...input, receivedById: request.user.id, receivedByName: request.user.name, receivedAt: new Date() };
      const amountPaid = Math.round((Number(order.amountPaid || 0) + input.amount) * 100) / 100;
      const balanceDue = Math.round((balance - input.amount) * 100) / 100;
      const changes = { amountPaid, balanceDue, paymentStatus: balanceDue === 0 ? 'paid' : 'partial', creditSale: true };
      let updated;
      if (context.dataSource === 'mongodb') {
        updated = await Order.findOneAndUpdate({ _id: order._id, ...scope, ...creditFilter, status: order.status,
          total: order.total, amountPaid: order.amountPaid == null ? { $in: [null, 0] } : order.amountPaid,
          pendingUpiRequest: { $in: ['', null] },
          'paymentLink.status': { $nin: ['created', 'issued', 'partially_paid'] },
          $or: [{ 'paymentLinkLock.until': { $exists: false } }, { 'paymentLinkLock.until': { $lte: new Date() } }] },
        { $set: changes, $push: { creditPayments: payment } }, { new: true, runValidators: true }).lean();
        if (!updated) return response.status(409).json({ error: 'This sale changed. Refresh and try again.' });
      } else {
        updated = (context.demoOrders || []).find(entry => String(entry.id) === request.params.id);
        Object.assign(updated, changes);
        (updated.creditPayments ||= []).push(payment);
      }
      return response.json({ buyer: creditBuyerView(updated), order: normalizeOrder(updated) });
    } catch (error) { return next(error); }
  });
  app.patch('/api/credit-buyers/:id/due-date', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = scopeFor(request, response);
      if (!scope) return;
      const dueDate = request.body?.dueDate;
      if (!validCreditDate(dueDate)) return response.status(400).json({ error: 'Enter a valid due date.' });
      const order = await findOrder(request, scope);
      if (!order) return response.status(404).json({ error: 'Credit sale not found.' });
      let updated;
      if (context.dataSource === 'mongodb') {
        updated = await Order.findOneAndUpdate({ _id: order._id, ...scope, ...creditFilter }, { $set: { creditDueDate: dueDate, creditSale: true } }, { new: true, runValidators: true }).lean();
        if (!updated) return response.status(409).json({ error: 'This sale changed. Refresh and try again.' });
      } else {
        updated = (context.demoOrders || []).find(entry => String(entry.id) === request.params.id);
        Object.assign(updated, { creditDueDate: dueDate, creditSale: true });
      }
      return response.json({ buyer: creditBuyerView(updated) });
    } catch (error) { return next(error); }
  });
  app.patch('/api/credit-buyers/:id/phone', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = scopeFor(request, response);
      if (!scope) return;
      const phone = whatsappNumber(request.body?.phone);
      if (!phone) return response.status(400).json({ error: 'Enter a valid phone number with country code.' });
      const order = await findOrder(request, scope);
      if (!order) return response.status(404).json({ error: 'Credit sale not found.' });
      let updated;
      if (context.dataSource === 'mongodb') {
        updated = await Order.findOneAndUpdate({ _id: order._id, ...scope, ...creditFilter },
          { $set: { 'customer.phone': '+' + phone } }, { new: true, runValidators: true }).lean();
        if (!updated) return response.status(409).json({ error: 'This sale changed. Refresh and try again.' });
      } else {
        updated = (context.demoOrders || []).find(entry => String(entry.id) === request.params.id);
        updated.customer = { ...updated.customer, phone: '+' + phone };
      }
      return response.json({ buyer: creditBuyerView(updated) });
    } catch (error) { return next(error); }
  });
}
