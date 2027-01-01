import { effectiveInvoiceDay } from '../../shared/sale-dates.js';
import { hasManagerPermission } from '../../shared/manager-permissions.js';
import { randomBytes } from 'node:crypto';
import { returnInvoiceNumber } from './return-invoices.js';
import { parseCreditLimit } from './credit-limits.js';

export const ACCOUNT_TYPES = ['customer', 'supplier', 'both', 'other'];
export const ACCOUNT_WAREHOUSES = ['KG', 'SPB', 'BG', 'PB'];
export const nameKey = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
export const accountScope = user => ['Admin', 'Store Manager'].includes(user?.role) && hasManagerPermission(user, 'accounts') ? {} : null;
export const supportsParty = (account, side) => account?.active !== false
  && (account?.type === side || account?.type === 'both');
export const partyCode = () => 'ACC-' + randomBytes(8).toString('hex').toUpperCase();
export const accountCustomer = account => ({ name: account.name, phone: account.phone || '', email: account.email || '',
  gstin: account.gstin || '', address: account.address || '' });
export const escapePattern = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const exactNamePattern = value => new RegExp('^\\s*' + nameKey(value).split(' ').map(escapePattern).join('\\s+') + '\\s*$', 'i');

export function accountInput(body = {}) {
  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  const fields = Object.fromEntries(['phone', 'email', 'gstin', 'address', 'notes', 'contactPerson', 'paymentTerms'].map(key => [key, String(body[key] || '').trim()]));
  fields.gstin = fields.gstin.toUpperCase();
  const limit = Object.hasOwn(body, 'creditLimit') ? parseCreditLimit(body.creditLimit) : null;
  if (limit?.error) return limit;
  if (!name || name.length > 160 || !ACCOUNT_TYPES.includes(body.type)) return { error: 'Enter a party name and type.' };
  if (fields.phone.length > 40 || fields.email.length > 200 || fields.address.length > 500 || fields.notes.length > 1000
    || fields.contactPerson.length > 160 || fields.paymentTerms.length > 200
    || (fields.gstin && !/^[0-9A-Z]{15}$/.test(fields.gstin)) || (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)))
    return { error: 'Check the contact details and 15-character GSTIN.' };
  return { value: { name, nameKey: nameKey(name), identityKey: nameKey(name) + '|' + fields.gstin,
    type: body.type, ...fields, active: body.active !== false, ...(limit ? { creditLimitPaise: limit.paise } : {}) } };
}

const paise = value => Math.round(Number(value || 0) * 100);
const IST = 330 * 60000;
export const indiaDate = (now = Date.now()) => new Date(now + IST).toISOString().slice(0, 10);
export function accountDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return null;
  const utc = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(utc) && new Date(utc).toISOString().slice(0, 10) === value ? new Date(utc - IST) : null;
}
export function ledgerRange(query = {}, now = Date.now()) {
  const today = indiaDate(now), year = Number(today.slice(0, 4)) - (today.slice(5, 7) < '04' ? 1 : 0);
  const from = query.from || year + '-04-01', to = query.to || today;
  const start = accountDate(from), end = accountDate(to);
  return start && end && start <= end ? { from, to, start: +start, end: +end + 86400000 } : null;
}
export function postingInput(body, scope) {
  const date = accountDate(body?.date), amount = Number(body?.amount), amountPaise = paise(amount);
  const reference = String(body?.reference || '').trim(), reason = String(body?.reason || '').trim();
  const warehouse = scope.warehouse || body?.warehouse;
  if (!date || body.date > indiaDate() || !ACCOUNT_WAREHOUSES.includes(warehouse) || (scope.warehouse && body.warehouse && body.warehouse !== scope.warehouse)
    || !['debit', 'credit'].includes(body.side) || !['opening', 'adjustment', 'receipt', 'payment'].includes(body.kind)
    || (['receipt', 'payment'].includes(body.kind) && (!['cash', 'bank_transfer', 'upi', 'card'].includes(body.method)
      || body.side !== (body.kind === 'receipt' ? 'credit' : 'debit')))
    || !Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > 100000000000
    || Math.abs(amount * 100 - amountPaise) > 0.000001 || !reference || reference.length > 100
    || !reason || reason.length > 500 || !/^[a-f\d-]{36}$/i.test(String(body.requestId || ''))) return null;
  return { date, warehouse, side: body.side, kind: body.kind, amountPaise, reference, reason,
    method: ['receipt', 'payment'].includes(body.kind) ? body.method : '', requestId: body.requestId };
}

// Party ledger convention is from the business's perspective. Sales increase
// receivables (Dr), purchases increase payables (Cr).
export function partyLedgerRows(accountId, { orders = [], purchases = [], postings = [], notes = [] }, scope = {}) {
  const rows = [];
  const add = (id, date, warehouse, side, amountPaise, kind, reference, detail = '', document = null) => {
    if (!date || !Number.isFinite(+new Date(date)) || !Number.isSafeInteger(amountPaise) || amountPaise <= 0
      || (scope.warehouse && warehouse !== scope.warehouse)) return;
    rows.push({ id, date: new Date(date).toISOString(), warehouse, side, amountPaise, kind, reference: reference || '', detail, document });
  };
  for (const order of orders) {
    if (String(order.customerAccountId) !== accountId || !['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'].includes(order.status)) continue;
    const id = String(order._id || order.id), ref = order.invoiceNumber || order.orderNumber;
    const document = { type: 'sales', id };
    add('sale-' + id, effectiveInvoiceDay(order), order.warehouse, 'debit', paise(order.total), 'Sales invoice', ref, order.orderNumber, document);
    const payments = order.creditPayments || [];
    const initial = paise(order.amountPaid) - payments.reduce((n, p) => n + paise(p.amount), 0);
    const initialDate = ['razorpay', 'woocommerce'].includes(order.paymentMethod) ? order.updatedAt : order.approvedAt || order.createdAt;
    if (order.paymentStatus !== 'refunded') {
      add('initial-' + id, initialDate, order.warehouse, 'credit', initial, 'Receipt', ref, order.paymentMethod, document);
      payments.forEach((p, i) => add('receipt-' + id + '-' + i, p.receivedAt, order.warehouse, 'credit', paise(p.amount), 'Receipt', p.reference || ref, p.method, document));
    }
  }
  for (const p of purchases) {
    if (!['received', 'direct_sent'].includes(p.status)) continue;
    const id = String(p._id || p.id), date = p.reviewedAt || p.createdAt;
    const document = { type: 'purchases', id };
    if (String(p.supplierAccountId) === accountId) {
      const total = p.items?.length ? p.items.reduce((n, l) => n + paise(l.unitCost) * Number(l.quantity || 0), 0) : paise(p.unitCost) * Number(p.quantity || 0);
      add('purchase-' + id, date, p.warehouse, 'credit', total, 'Purchase', p.number, p.supplierReference, document);
      const paid = (p.supplierPayments || []).reduce((n, v) => n + Number(v.amountPaise || 0), 0);
      if (total > paid && p.supplierMethod && p.supplierMethod !== 'credit' && rows.at(-1)?.id === 'purchase-' + id)
        rows.at(-1).paymentUnrecorded = p.supplierMethod;
      (p.supplierPayments || []).forEach((v, i) => add('payment-' + id + '-' + i, v.recordedAt, p.warehouse, 'debit', Number(v.amountPaise), 'Payment', v.reference || p.number, v.method, document));
    }
    if (String(p.customerAccountId) === accountId && Number(p.customerSaleTotal) > 0) {
      add('legacy-sale-' + id, date, p.warehouse, 'debit', paise(p.customerSaleTotal), 'Purchase customer sale', p.number, '', document);
      (p.customerPayments || []).forEach((v, i) => add('legacy-receipt-' + id + '-' + i, v.recordedAt, p.warehouse, 'credit', Number(v.amountPaise), 'Receipt', v.reference || p.number, v.method, document));
    }
  }
  const reversed = new Set(postings.map(p => p.reversesId).filter(Boolean));
  for (const p of postings) {
    const id = String(p._id || p.id), before = rows.length;
    add('posting-' + id, p.date, p.warehouse, p.side, p.amountPaise,
      ({ opening: 'Opening balance', reversal: 'Reversal', receipt: 'Receipt', payment: 'Payment',
        sales_return: 'Sales return', purchase_return: 'Purchase return' })[p.kind] || 'Adjustment', returnInvoiceNumber(p) || p.reference,
      [p.method, p.reason].filter(Boolean).join(' · '), { type: 'posting', id });
    if (rows.length > before && ['opening', 'adjustment', 'receipt', 'payment'].includes(p.kind) && !reversed.has(id)) rows.at(-1).reversibleId = id;
  }
  for (const note of notes) {
    if (String(note.partyAccountId) !== accountId) continue;
    const side = (note.type === 'credit') === (note.account === 'sales') ? 'credit' : 'debit';
    add('note-' + String(note._id || note.id), note.createdAt, note.warehouse, side, note.amountPaise,
      note.type === 'credit' ? 'Credit note' : 'Debit note', note.number, note.reference + ' · ' + note.reason, { type: 'note', id: String(note._id || note.id) });
  }
  return rows;
}

export function summarizeLedger(rows, range, page = 1, limit = 30) {
  const priority = kind => ['Sales invoice', 'Purchase', 'Purchase customer sale', 'Opening balance'].includes(kind) ? 0 : 1;
  const sorted = rows.filter(row => +new Date(row.date) < range.end).sort((a, b) =>
    a.date.localeCompare(b.date) || priority(a.kind) - priority(b.kind) || a.id.localeCompare(b.id));
  let opening = 0, debit = 0, credit = 0;
  for (const row of sorted) if (+new Date(row.date) < range.start) opening += row.side === 'debit' ? row.amountPaise : -row.amountPaise;
  let balance = opening;
  const visible = [];
  for (const row of sorted) {
    if (+new Date(row.date) < range.start) continue;
    if (row.side === 'debit') debit += row.amountPaise; else credit += row.amountPaise;
    balance += row.side === 'debit' ? row.amountPaise : -row.amountPaise;
    visible.push({ ...row, balancePaise: balance });
  }
  return { openingPaise: opening, debitPaise: debit, creditPaise: credit, closingPaise: balance,
    total: visible.length, page, pages: Math.max(1, Math.ceil(visible.length / limit)), items: visible.slice((page - 1) * limit, page * limit) };
}
