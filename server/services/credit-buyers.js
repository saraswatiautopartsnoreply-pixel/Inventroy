import { hasManagerPermission } from '../../shared/manager-permissions.js';

export const CREDIT_PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer'];

export function indiaDate(now = Date.now()) {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10);
}

export function validCreditDate(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value;
}

export function creditScope(user) {
  if (!hasManagerPermission(user, 'creditBuyers')) return null;
  if (user?.role === 'Admin') return {};
  if (user?.role === 'Store Manager' && user.warehouse) return { warehouse: user.warehouse };
  if (user?.role === 'Sales Person' && user.id) return { createdById: user.id };
  return null;
}

export const creditBuyerScope = user => user?.role === 'Store Manager' && hasManagerPermission(user, 'creditBuyers') ? {} : creditScope(user);

// Payment endpoints also serve regular orders, so cross-warehouse access is limited to credit sales.
export const paymentOrderScope = user => user?.role === 'Store Manager' ? {} : creditScope(user);
export const canAccessPaymentOrder = (user, order) => user?.role !== 'Store Manager' ||
  (Boolean(user.warehouse) && user.warehouse === order?.warehouse) || order?.creditSale === true || order?.paymentMethod === 'credit';

export function creditBalance(order) {
  return Math.max(0, Math.round((Number(order.total || 0) - Number(order.amountPaid || 0)) * 100) / 100);
}

export function paymentLinkAmount(value, balance) {
  const amount = value == null ? balance : Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001 || amount > balance) {
    return { error: 'Enter a positive amount up to the outstanding balance, with at most two decimal places.' };
  }
  return { amountPaise: Math.round(amount * 100) };
}

// A signed Razorpay event supplies the cumulative amount for this link.
export function verifiedLinkPayment(order, link, event) {
  if (!['payment_link.paid', 'payment_link.partially_paid'].includes(event) || !link?.id || link.id !== order.paymentLink?.id || link.currency !== 'INR') return null;
  const paid = Number(link.amount_paid);
  const expected = Number(order.paymentLink.amountPaise);
  if (!Number.isSafeInteger(paid) || paid <= 0 || !Number.isSafeInteger(expected) || paid > expected || Number(link.amount) !== expected) return null;
  if (event === 'payment_link.paid' && (link.status !== 'paid' || paid !== expected)) return null;
  if (event === 'payment_link.partially_paid' && (link.status !== 'partially_paid' || paid >= expected)) return null;
  const amountPaid = Math.round((Number(order.paymentLink.basePaid || 0) + paid / 100) * 100) / 100;
  const previous = Number(order.amountPaid || 0);
  if (amountPaid <= previous || amountPaid > Number(order.total || 0)) return null;
  const balanceDue = Math.round((Number(order.total || 0) - amountPaid) * 100) / 100;
  return { amountPaid, balanceDue, paymentStatus: balanceDue === 0 ? 'paid' : 'partial',
    paymentStatusForLink: link.status, received: Math.round((amountPaid - previous) * 100) / 100 };
}

export function creditPaymentInput(body, balance) {
  const amount = Number(body?.amount);
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) {
    return { error: 'Enter a positive amount with at most two decimal places.' };
  }
  if (amount > balance) return { error: 'Payment cannot exceed the outstanding balance.' };
  if (!CREDIT_PAYMENT_METHODS.includes(body?.method)) return { error: 'Choose a valid payment method.' };
  const reference = String(body?.reference || '').trim();
  if (reference.length > 200) return { error: 'Payment reference must be 200 characters or fewer.' };
  return { amount, method: body.method, reference };
}

export function creditBuyerView(order, today = indiaDate()) {
  const balanceDue = creditBalance(order);
  const dueDate = order.creditDueDate || '';
  return { id: String(order._id || order.id), orderNumber: order.orderNumber, invoiceNumber: order.invoiceNumber,
    customer: order.customer, warehouse: order.warehouse, createdAt: order.createdAt,
    items: (order.items || []).map(item => ({ sku: item.sku, name: item.name, quantity: item.quantity, unit: item.unit })),
    total: Number(order.total || 0),
    amountPaid: Number(order.amountPaid || 0), balanceDue, dueDate, status: order.status,
    paymentStatus: balanceDue === 0 ? 'paid' : Number(order.amountPaid || 0) > 0 ? 'partial' : 'unpaid',
    overdue: Boolean(balanceDue > 0 && dueDate && dueDate < today),
    paymentLinkActive: ['created', 'issued', 'partially_paid'].includes(order.paymentLink?.status),
    pendingUpiRequest: order.pendingUpiRequest || '',
    paymentLinkUrl: ['created', 'issued', 'partially_paid'].includes(order.paymentLink?.status) ? order.paymentLink?.url || '' : '',
    paymentLinkAmount: ['created', 'issued', 'partially_paid'].includes(order.paymentLink?.status) ? Number(order.paymentLink?.amountPaise || 0) / 100 : 0,
    payments: order.creditPayments || [] };
}
