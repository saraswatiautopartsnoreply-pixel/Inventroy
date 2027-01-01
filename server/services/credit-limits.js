import { PartyAccount } from '../models/PartyAccount.js';
import { groupCreditOrders, checkoutCreditQuery } from './checkout-credit.js';
import { creditBalance } from './credit-buyers.js';

export function parseCreditLimit(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return { paise: null };
  if (!['number', 'string'].includes(typeof value) || !/^\d+(?:\.\d{1,2})?$/.test(String(value).trim()))
    return { error: 'Enter a non-negative credit limit with at most two decimal places.' };
  const paise = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(paise) || paise > 1000000000000) return { error: 'Credit limit is too large.' };
  return { paise };
}

export const creditExposurePaise = orders => orders.reduce((sum, order) =>
  ['cancelled', 'rejected'].includes(order.status) || order.paymentStatus === 'refunded' || order.paymentLinkPreference === 'upi' ? sum
    : sum + Math.round(creditBalance(order) * 100), 0);

export function checkCreditCapacity(limitPaise, orders, additionalPaise) {
  if (limitPaise == null || additionalPaise <= 0) return null;
  const usedPaise = creditExposurePaise(orders);
  return usedPaise + additionalPaise > limitPaise ? { limitPaise, usedPaise, availablePaise: Math.max(0, limitPaise - usedPaise) } : null;
}

const idOf = order => String(order._id || order.id || '');
const norm = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const phone = value => String(value || '').replace(/\D/g, '').slice(-10);
const matchesCustomer = (a = {}, b = {}) => Boolean(
  (norm(a.name) && norm(a.name) === norm(b.name))
  || (phone(a.phone).length === 10 && phone(a.phone) === phone(b.phone))
  || (a.gstin && norm(a.gstin) === norm(b.gstin)));
const fail = message => Object.assign(new Error(message), { status: 409 });
const validId = value => /^[a-f\d]{24}$/i.test(String(value || ''));

async function allCreditOrders(Order, session) {
  let query = Order.find({ $or: [{ creditSale: true }, { paymentMethod: 'credit' }],
    status: { $nin: ['cancelled', 'rejected'] }, paymentStatus: { $ne: 'refunded' } })
    .select('customer customerAccountId creditBuyerId creditLimitPaise creditSale paymentMethod paymentLinkPreference paymentStatus status total amountPaid createdAt')
    .maxTimeMS(10000);
  if (session) query = query.session(session);
  return query.lean();
}

export function assertDemoCreditCapacity(order, orders) {
  if (order.paymentMethod !== 'credit' || order.paymentLinkPreference === 'upi') return;
  const groups = groupCreditOrders(orders, true);
  const group = groups.find(g => g.orders.some(item => idOf(item) === order.creditBuyerId || item.creditBuyerId === order.creditBuyerId));
  if (!order.creditBuyerId) {
    if (groups.some(g => g.orders.some(item => item.creditLimitPaise != null && matchesCustomer(item.customer, order.customer))))
      throw fail('Select the existing credit buyer to use their credit limit.');
    return;
  }
  if (!group) throw fail('The selected credit buyer no longer exists.');
  const limit = group.orders.find(item => item.creditLimitPaise != null)?.creditLimitPaise;
  const exceeded = checkCreditCapacity(limit, group.orders, Math.max(0, Math.round((order.total - (order.amountPaid || 0)) * 100)));
  if (exceeded) throw fail('Credit limit exceeded. Available credit is ₹' + (exceeded.availablePaise / 100).toLocaleString('en-IN') + '.');
}

// Called inside the order creation transaction. Writing the limit owner first
// serializes concurrent credit sales for that buyer.
export async function assertCreditCapacity(order, { Order, session }) {
  if (order.paymentMethod !== 'credit' || order.paymentLinkPreference === 'upi') return;
  const additional = Math.max(0, Math.round((Number(order.total) - Number(order.amountPaid || 0)) * 100));
  const accountId = order.customerAccountId;
  const buyerId = order.creditBuyerId;
  let owner;
  if (accountId && validId(accountId)) {
    owner = await PartyAccount.findOneAndUpdate({ _id: accountId, active: true }, { $inc: { creditVersion: 1 } }, { new: true, session }).lean();
    if (!owner) throw fail('The customer account is no longer active.');
  } else if (buyerId && validId(buyerId)) {
    owner = await Order.findOneAndUpdate({ _id: buyerId }, { $inc: { creditVersion: 1 } }, { new: true, session }).lean();
    if (!owner) throw fail('The selected credit buyer no longer exists.');
  } else {
    // A configured buyer must be explicitly linked before a credit sale.
    const identity = checkoutCreditQuery(order.customer);
    const fields = { 'customer.name': 'name', 'customer.phone': 'phone', 'customer.gstin': 'gstin' };
    if (identity.alternatives.length) {
      const alternatives = identity.alternatives.map(part => {
        const [key, value] = Object.entries(part)[0]; return { [fields[key]]: value };
      });
      const account = await PartyAccount.exists({ active: true, creditLimitPaise: { $type: 'number' }, $or: alternatives }).session(session);
      if (account) throw fail('Select the saved customer account to use its credit limit.');
    }
    const configured = await Order.exists({ creditLimitPaise: { $type: 'number' } }).session(session);
    if (configured) {
      const groups = groupCreditOrders(await allCreditOrders(Order, session), true);
      if (groups.some(group => group.orders.some(item => item.creditLimitPaise != null && matchesCustomer(item.customer, order.customer))))
        throw fail('Select the existing credit buyer to use their credit limit.');
    }
    return;
  }
  if (owner.creditLimitPaise == null || additional <= 0) return;
  const groups = groupCreditOrders(await allCreditOrders(Order, session), true);
  const group = groups.find(g => g.orders.some(item => accountId ? String(item.customerAccountId) === accountId
    : idOf(item) === buyerId || item.creditBuyerId === buyerId));
  const orders = (group?.orders || []).filter(item => !accountId || !item.customerAccountId || String(item.customerAccountId) === accountId);
  const exceeded = checkCreditCapacity(owner.creditLimitPaise, orders, additional);
  if (exceeded) throw fail('Credit limit exceeded. Available credit is ₹' + (exceeded.availablePaise / 100).toLocaleString('en-IN') + '. Record a payment or review the limit.');
}
