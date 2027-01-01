import { randomUUID } from 'node:crypto';
import { effectiveInvoiceDay } from '../../shared/sale-dates.js';
import { purchaseSettlement } from './purchase-entries.js';
import { returnInvoiceNumber } from './return-invoices.js';

export const WAREHOUSES = ['KG', 'SPB', 'BG', 'PB'];
const DAY = 86400000, IST = 330 * 60000, CAP = 5000;
const text = (v, max) => String(v || '').trim().slice(0, max);
const paise = value => Math.round(Number(value || 0) * 100);
export const transactionScope = user => user?.role === 'Admin' ? {}
  : user?.role === 'Store Manager' && WAREHOUSES.includes(user.warehouse) ? { warehouse: user.warehouse } : null;

export function transactionRange(query = {}, now = Date.now()) {
  const today = new Date(now + IST).toISOString().slice(0, 10);
  const defaultStart = new Date(now + IST - 29 * DAY).toISOString().slice(0, 10);
  const start = query.start || defaultStart, end = query.end || today;
  const parse = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const n = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === value ? n - IST : NaN;
  };
  const from = parse(start), until = parse(end) + DAY;
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from || until - from > 366 * DAY) return null;
  return { start, end, from: new Date(from), until: new Date(until) };
}

export function transactionNoteInput(body, scope) {
  const type = body?.type, account = body?.account, warehouse = body?.warehouse;
  const amount = Number(body?.amount), amountPaise = paise(amount);
  const reference = text(body?.reference, 101), reason = text(body?.reason, 501), party = text(body?.party, 161);
  if (!['credit', 'debit'].includes(type) || !['sales', 'purchases'].includes(account)
    || !WAREHOUSES.includes(warehouse) || (scope.warehouse && warehouse !== scope.warehouse)) return null;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000 || !Number.isSafeInteger(amountPaise)
    || Math.abs(amount * 100 - amountPaise) > 0.000001 || !reference || reference.length > 100
    || !reason || reason.length > 500 || party.length > 160) return null;
  return { type, account, warehouse, amountPaise, reference, reason, party };
}

export function noteNumber(type) {
  return (type === 'credit' ? 'CN-' : 'DN-') + randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase();
}

// Document postings and cash movements are separate ledgers. A note adjusts
// document reporting only and never silently records a payment or changes stock.
export function noteSide(type, account) {
  return (type === 'credit') === (account === 'sales') ? 'debit' : 'credit';
}

export function transactionRows({ orders = [], purchases = [], notes = [], links = [], partyPayments = [] }, range, view = 'documents') {
  const rows = [];
  const within = value => value && +new Date(value) >= +range.from && +new Date(value) < +range.until;
  const add = (id, date, warehouse, side, amountPaise, kind, reference, party, detail) => {
    if (!within(date) || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) return;
    rows.push({ id, date: new Date(date).toISOString(), warehouse: warehouse || 'UNASSIGNED', side, amountPaise, kind,
      reference: reference || '', party: party || '', detail: detail || '' });
  };
  for (const order of orders) {
    const id = String(order._id || order.id), ref = order.invoiceNumber || order.orderNumber;
    if (view === 'documents') {
      add('sale-' + id, effectiveInvoiceDay(order), order.warehouse, 'credit', paise(order.total), 'Sales invoice', ref,
        order.customer?.name, order.orderNumber);
    } else {
      const payments = order.creditPayments || [];
      const recorded = payments.reduce((sum, p) => sum + paise(p.amount), 0);
      const initial = paise(order.amountPaid) - recorded;
      if (initial > 0 && !['razorpay', 'woocommerce'].includes(order.paymentMethod)) {
        add('initial-' + id, order.createdAt, order.warehouse, 'credit', initial, 'Initial receipt', ref, order.customer?.name, order.paymentMethod);
      }
      if (initial > 0 && ['razorpay', 'woocommerce'].includes(order.paymentMethod) && order.paymentStatus === 'paid') {
        add('online-' + id, order.updatedAt, order.warehouse, 'credit', initial, 'Online receipt', ref, order.customer?.name, 'Status last updated');
      }
      payments.forEach((p, i) => add('receipt-' + id + '-' + i, p.receivedAt, order.warehouse, 'credit', paise(p.amount),
        'Customer receipt', p.reference || ref, order.customer?.name, p.method));
    }
  }
  for (const entry of purchases) {
    const id = String(entry._id || entry.id);
    if (view === 'documents') {
      const total = entry.items?.length ? entry.items.reduce((n, l) => n + paise(l.unitCost) * Number(l.quantity || 0), 0)
        : paise(entry.unitCost) * Number(entry.quantity || 0);
      add('purchase-' + id, entry.reviewedAt || entry.createdAt, entry.warehouse, 'debit', total, 'Purchase', entry.number,
        entry.supplier, entry.supplierReference);
      if (Number(entry.customerSaleTotal) > 0) add('purchase-sale-' + id, entry.reviewedAt || entry.createdAt,
        entry.warehouse, 'credit', paise(entry.customerSaleTotal), 'Purchase customer sale', entry.number, entry.customer,
        'Recorded on purchase entry');
    } else {
      for (const [key, side, party, kind] of [['supplierPayments', 'debit', entry.supplier, 'Supplier payment'],
        ['customerPayments', 'credit', entry.customer, 'Purchase customer receipt']]) {
        (entry[key] || []).forEach((p, i) => add(key + '-' + id + '-' + i, p.recordedAt, entry.warehouse, side,
          Number(p.amountPaise), kind, p.reference || entry.number, party, p.method));
      }
    }
  }
  if (view === 'documents') for (const note of notes) {
    const previousLength = rows.length;
    add('note-' + String(note._id || note.id), note.createdAt, note.warehouse, noteSide(note.type, note.account),
      note.amountPaise, note.type === 'credit' ? 'Credit note' : 'Debit note', note.number, note.party,
      note.reference + ' · ' + note.reason);
    if (rows.length > previousLength) Object.assign(rows.at(-1), { noteId: String(note._id || note.id),
      isReversal: Boolean(note.reversesId), reversed: Boolean(note.reversed), noteType: note.type });
  }
  if (view === 'cash') for (const link of links) {
    if (Number(link.amountPaidPaise) > 0) add('link-' + String(link._id || link.id), link.updatedAt, link.warehouse,
      'credit', Number(link.amountPaidPaise), 'Standalone link receipt', link.referenceId, link.customer?.name,
      'Razorpay status last updated');
  }
  if (view === 'cash') for (const p of partyPayments) add('party-' + String(p._id), p.date, p.warehouse,
    p.side === 'credit' ? 'credit' : 'debit', p.amountPaise, p.kind === 'reversal' ? 'Party payment reversal'
      : p.kind === 'receipt' ? 'Party receipt' : 'Party payment', p.reference, p.partyName, p.method || p.reason);
  if (view === 'documents') for (const p of partyPayments) add('party-' + String(p._id), p.date, p.warehouse,
    p.kind === 'sales_return' ? 'debit' : 'credit', p.amountPaise, p.kind === 'sales_return' ? 'Sales return' : 'Purchase return',
    returnInvoiceNumber(p) || p.reference, p.partyName, p.returnItem?.sku || p.reason);
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export async function loadTransactions(context, scope, range, view, filter = {}) {
  const { Order, PurchaseEntry, TransactionNote, PaymentLink, PartyAccount, PartyPosting } = context;
  const date = { $gte: range.from, $lt: range.until };
  const warehouse = filter.warehouse && filter.warehouse !== 'ALL' ? { warehouse: filter.warehouse === 'UNASSIGNED' ? { $in: ['', null] } : filter.warehouse } : scope;
  const orderStatus = { $in: ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'] };
  const purchaseStatus = { $in: ['received', 'direct_sent'] };
  const orderDates = view === 'cash' ? [{ createdAt: date }, { 'creditPayments.receivedAt': date }, { updatedAt: date }]
    : [{ invoiceIssueDate: { $gte: range.start, $lte: range.end } },
      { invoiceIssueDate: { $in: ['', null] }, saleDate: { $gte: range.start, $lte: range.end } },
      { invoiceIssueDate: { $in: ['', null] }, saleDate: { $in: ['', null] }, createdAt: date },
      { invoiceIssueDate: { $in: ['', null] }, saleDate: { $in: ['', null] }, approvedAt: date }];
  const purchaseDates = view === 'cash' ? [{ 'supplierPayments.recordedAt': date }, { 'customerPayments.recordedAt': date }]
    : [{ createdAt: date }, { reviewedAt: date }];
  const limited = query => query.sort({ createdAt: -1, _id: -1 }).limit(CAP + 1).maxTimeMS(8000).lean();
  const [orders, purchases, notes, links, partyPayments] = await Promise.all([
    limited(Order.find({ ...warehouse, status: orderStatus, $or: orderDates })),
    limited(PurchaseEntry.find({ ...warehouse, status: purchaseStatus, $or: purchaseDates })),
    view === 'documents' ? limited(TransactionNote.find({ ...warehouse, createdAt: date })) : [],
    view === 'cash' ? limited(PaymentLink.find({ ...warehouse, amountPaidPaise: { $gt: 0 }, updatedAt: date })) : [],
    PartyPosting ? limited(PartyPosting.find({ ...warehouse, date, ...(view === 'cash' ? { $or: [{ kind: { $in: ['receipt', 'payment'] } },
      { kind: 'reversal', reversedKind: { $in: ['receipt', 'payment'] } }] } : { kind: { $in: ['sales_return', 'purchase_return'] } }) })) : [],
  ]);
  const truncated = [orders, purchases, notes, links, partyPayments].some(list => list.length > CAP);
  if (partyPayments.length) {
    const accounts = await PartyAccount.find({ _id: { $in: partyPayments.map(p => p.accountId) } }).select('name').lean();
    const names = new Map(accounts.map(a => [String(a._id), a.name]));
    for (const p of partyPayments) p.partyName = names.get(p.accountId) || '';
  }
  if (notes.length) {
    const ids = notes.slice(0, CAP).filter(note => !note.reversesId).map(note => String(note._id));
    const reversals = await TransactionNote.find({ reversesId: { $in: ids } }).select('reversesId').lean();
    const reversed = new Set(reversals.map(note => note.reversesId));
    for (const note of notes) note.reversed = reversed.has(String(note._id));
  }
  let rows = transactionRows({ orders: orders.slice(0, CAP), purchases: purchases.slice(0, CAP),
    notes: notes.slice(0, CAP), links: links.slice(0, CAP), partyPayments: partyPayments.slice(0, CAP) }, range, view);
  if (filter.side && filter.side !== 'all') rows = rows.filter(row => row.side === filter.side);
  if (filter.noteType && filter.noteType !== 'all') rows = rows.filter(row => row.noteType === filter.noteType);
  if (filter.search) {
    const q = filter.search.toLowerCase();
    rows = rows.filter(row => [row.reference, row.party, row.kind, row.detail, row.warehouse].some(v => String(v).toLowerCase().includes(q)));
  }
  const totals = rows.reduce((t, row) => {
    t[row.side] += row.amountPaise; t.count++;
    if (row.noteType) t.notes[row.noteType]++;
    const w = t.warehouses[row.warehouse] ||= { count: 0, credit: 0, debit: 0, notes: { credit: 0, debit: 0 } };
    w.count++; w[row.side] += row.amountPaise; if (row.noteType) w.notes[row.noteType]++; return t;
  }, { count: 0, credit: 0, debit: 0, notes: { credit: 0, debit: 0 }, warehouses: {} });
  const page = Math.max(1, Math.floor(Number(filter.page) || 1)), limit = 30;
  return { items: rows.slice((page - 1) * limit, page * limit), totals, page, pages: Math.max(1, Math.ceil(rows.length / limit)), truncated };
}

// Outstanding amounts are a current balance snapshot, independent of the document date filter.
export async function loadTransactionBalances(context, scope, filter = {}) {
  const { Order, PurchaseEntry } = context;
  const warehouse = filter.warehouse && filter.warehouse !== 'ALL'
    ? { warehouse: filter.warehouse === 'UNASSIGNED' ? { $in: ['', null] } : filter.warehouse } : scope;
  const limited = query => query.sort({ createdAt: -1, _id: -1 }).limit(CAP + 1).maxTimeMS(8000).lean();
  const [orders, purchases] = await Promise.all([
    limited(Order.find({ ...warehouse, status: { $in: ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'] },
      paymentStatus: { $in: ['unpaid', 'partial'] } })),
    limited(PurchaseEntry.find({ ...warehouse, status: { $in: ['received', 'direct_sent'] } })),
  ]);
  let rows = [];
  const add = (id, entry, side, amount, reference, party) => {
    if (Number.isSafeInteger(amount) && amount > 0) rows.push({ id, side, amountPaise: amount,
      warehouse: entry.warehouse || 'UNASSIGNED', reference, party, date: entry.createdAt });
  };
  for (const order of orders.slice(0, CAP)) add('sale-' + order._id, order, 'receivable',
    Math.max(0, paise(order.total) - paise(order.amountPaid)), order.orderNumber, order.customer?.name);
  for (const purchase of purchases.slice(0, CAP)) {
    const balance = purchaseSettlement(purchase);
    add('supplier-' + purchase._id, purchase, 'payable', balance.supplier.duePaise, purchase.number, purchase.supplier);
    add('customer-' + purchase._id, purchase, 'receivable', balance.customer.duePaise, purchase.number, purchase.customer);
  }
  if (filter.search) {
    const q = filter.search.toLowerCase();
    rows = rows.filter(row => [row.reference, row.party, row.warehouse, row.side].some(value => String(value || '').toLowerCase().includes(q)));
  }
  rows.sort((a, b) => new Date(b.date) - new Date(a.date) || a.id.localeCompare(b.id));
  const totals = rows.reduce((total, row) => {
    total[row.side] += row.amountPaise;
    const w = total.warehouses[row.warehouse] ||= { receivable: 0, payable: 0, count: 0 };
    w[row.side] += row.amountPaise; w.count++; return total;
  }, { receivable: 0, payable: 0, warehouses: {} });
  const page = Math.max(1, Math.floor(Number(filter.page) || 1));
  return { items: rows.slice((page - 1) * 30, page * 30), page, pages: Math.max(1, Math.ceil(rows.length / 30)),
    total: rows.length, totals, truncated: orders.length > CAP || purchases.length > CAP };
}
