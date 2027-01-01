import { hasManagerPermission } from '../../shared/manager-permissions.js';
import { accountScope, escapePattern, partyLedgerRows } from './party-accounts.js';
import { assistantWindow, isLanguageFollowup } from './inventory-assistant.js';
import { explicitPartyQuery } from './assistant-party-query.js';

const warehouses = ['ALL', 'KG', 'SPB', 'BG', 'PB'];
const money = p => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(p / 100);

export function validatePartyBalancePlan(p) {
  if (!p || !['all', 'receivable', 'payable'].includes(p.side) || !warehouses.includes(p.warehouse)
    || typeof p.query !== 'string' || p.query.length > 80) return null;
  return { side: p.side, warehouse: p.warehouse, query: p.query.trim() };
}

export function localPartyBalancePlan(question, previous = null) {
  const text = String(question || '').trim(), q = text.toLowerCase();
  if (previous && isLanguageFollowup(text)) return validatePartyBalancePlan(previous);
  if (/how (?:do|to|can)|kaise|कैसे|steps|guide|payment link|razorpay|credit note|debit note/.test(q)) return null;
  const owe = /\b(?:owe|owes|owed|owing|own|owns|receivable|payable|due|dues|outstanding|balance)\b|\b(?:lena|leni|lene|dena|deni|dene|chukani|baki|baaki|udhaar|hisaab)\b|(?:need|have|must) to pay|(?:should|must|do) we pay|payment (?:karni|karna|karne) hai|बकाया|लेना|लेनी|देना|देनी|देय|हिसाब|शेष/.test(q)
    || (/payment|पेमेंट|भुगतान/.test(q) && /pending|लंबित|बाकी/.test(q) && Boolean(explicitPartyQuery(text)) && !/link|लिंक/.test(q));
  const party = /party|parties|supplier|vendor|customer|buyer|account|who|whom|kis|kisko|kisse|kaun|hum|we\b|us\b|पार्टी|सप्लायर|ग्राहक|किस|कौन|हमें|हमको/.test(q);
  if (!owe) return null;
  const receive = /owes? us|owed (?:to )?us|does .+ owe|(?:pay|payable) us|receivable|\b(?:lena|leni|lene)\b|लेना|लेनी|हमें देना|हमको देना/.test(q);
  const pay = /(?:we|i) owe|(?:we|i) (?:need|have) to pay|(?:should|must|do) we pay|payment (?:karni|karna|karne) hai|payable|\b(?:dena|deni|dene|chukani)\b|देना|देनी|देय/.test(q) && !/हमें देना|हमको देना|हमें देनी|हमको देनी/.test(q);
  const side = receive && !pay ? 'receivable' : pay && !receive ? 'payable' : 'all';
  const warehouse = text.toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1] || 'ALL';
  const named = explicitPartyQuery(text) || text.match(/(?:does|do we owe|owe to|for (?:party|supplier|customer)|of (?:party|supplier|customer))\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,65}?)(?=\s+(?:owe|owed|have|in|ka|ki|ke)\b|[?.,]|$)/iu)?.[1]
    || text.match(/\b(?:balance|dues?|outstanding)\s+(?:for|of)\s+([\p{L}\p{M}][\p{L}\p{M} .'-]{0,65}?)(?=\s+(?:in|at|warehouse)\b|[?.,]|$)/iu)?.[1]
    || text.match(/^([\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}?)\s+(?:ka|ki|ke|se|ko|का|की|से|को)\s+(?:balance|due|kitna|kitni|kitne|बकाया|कितना|कितने|हिसाब)/iu)?.[1];
  if (!party && !named) return null;
  const generic = /^(?:who|whom|we|us|all|any|which|the|our|kis|kisko|kisse|kaun|hum|party|parties|supplier|customer)\b|^(?:किस|कौन|हम|पार्टी)(?:\s|$)/iu;
  const query = named && !generic.test(named.trim()) ? named.trim() : '';
  return validatePartyBalancePlan({ side, warehouse, query });
}

export function summarizePartyBalances(accounts, data, scope, plan) {
  const groups = new Map(accounts.map(a => [String(a._id || a.id), { account: a, orders: [], purchases: [], postings: [], notes: [] }]));
  const append = (id, key, item) => { const g = groups.get(String(id || '')); if (g) g[key].push(item); };
  for (const o of data.orders) append(o.customerAccountId, 'orders', o);
  for (const p of data.purchases) {
    append(p.supplierAccountId, 'purchases', p);
    if (p.customerAccountId !== p.supplierAccountId) append(p.customerAccountId, 'purchases', p);
  }
  for (const p of data.postings) append(p.accountId, 'postings', p);
  for (const n of data.notes) append(n.partyAccountId, 'notes', n);
  const balances = [];
  for (const [id, g] of groups) {
    const net = partyLedgerRows(id, g, scope).reduce((n, r) => n + (r.side === 'debit' ? r.amountPaise : -r.amountPaise), 0);
    if (!net || (plan.side === 'receivable' && net < 0) || (plan.side === 'payable' && net > 0)) continue;
    balances.push({ name: g.account.name, code: g.account.code, net });
  }
  return balances.sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name));
}

async function loadPartyLedger(context, user, input) {
  const plan = validatePartyBalancePlan(input), scope = accountScope(user);
  if (!plan) return { error: 'Invalid party balance request.' };
  if (!scope || (scope.warehouse && plan.warehouse !== 'ALL' && plan.warehouse !== scope.warehouse))
    return { error: 'Your role cannot access party account balances.' };
  if (context.dataSource !== 'mongodb' || !context.PartyAccount || !context.PartyPosting)
    return { error: 'Party account balances require the connected account database.' };
  const { PartyAccount, PartyPosting, Order, PurchaseEntry, TransactionNote } = context;
  const query = plan.query ? { $or: ['nameKey', 'code', 'phone', 'gstin'].map(k => ({ [k]: { $regex: escapePattern(plan.query), $options: 'i' } })) } : {};
  let accounts = await PartyAccount.find(query).select('name code phone gstin').limit(5001).maxTimeMS(5000).lean();
  if (accounts.length > 5000) return { error: 'Too many parties. Specify a party name.' };
  if (plan.query && accounts.length > 1) {
    const exact = accounts.filter(a => [a.name, a.code, a.phone, a.gstin].some(v => String(v || '').trim().toLowerCase() === plan.query.toLowerCase()));
    if (exact.length === 1) accounts = exact;
  }
  if (plan.query && accounts.length > 1) return { error: 'Multiple parties match. Please provide the exact party name or account code.' };
  if (!accounts.length) return { accounts: [], data: { orders: [], purchases: [], postings: [], notes: [] }, wh: scope };
  const ids = accounts.map(a => String(a._id));
  const wh = { ...scope, ...(plan.warehouse !== 'ALL' ? { warehouse: plan.warehouse } : {}) };
  const limit = q => q.limit(5001).maxTimeMS(5000).lean();
  const [orders, purchases, postings, notes] = await Promise.all([
    limit(Order.find({ ...wh, customerAccountId: { $in: ids }, status: { $in: ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'] } })
      .select('customerAccountId warehouse status createdAt updatedAt approvedAt total amountPaid paymentMethod paymentStatus creditPayments invoiceNumber orderNumber')),
    limit(PurchaseEntry.find({ ...wh, $or: [{ supplierAccountId: { $in: ids } }, { customerAccountId: { $in: ids } }], status: { $in: ['received', 'direct_sent'] } })
      .select('supplierAccountId customerAccountId warehouse status createdAt reviewedAt number supplierReference items.unitCost items.quantity unitCost quantity customerSaleTotal supplierMethod supplierPayments customerPayments')),
    limit(PartyPosting.find({ ...wh, accountId: { $in: ids } })),
    limit(TransactionNote.find({ ...wh, partyAccountId: { $in: ids } })),
  ]);
  if ([orders, purchases, postings, notes].some(a => a.length > 5000)) return { error: 'Too many ledger entries. Specify a party or warehouse.' };
  return { accounts, data: { orders, purchases, postings, notes }, wh };
}

export async function partyBalanceReport(context, user, input, language = 'en') {
  if (!hasManagerPermission(user, 'accounts')) return { error: 'Accounts access is disabled by your administrator.' };
  const plan = validatePartyBalancePlan(input);
  const ledger = await loadPartyLedger(context, user, plan);
  if (ledger.error) return ledger;
  const { accounts, data, wh } = ledger;
  if (!accounts.length) return { answer: language === 'hi' ? 'कोई मिलता हुआ पार्टी खाता नहीं मिला।' : 'No matching party account was found.', rows: [] };
  const balances = summarizePartyBalances(accounts, data, wh, plan);
  const receive = balances.filter(b => b.net > 0).reduce((n, b) => n + b.net, 0);
  const pay = balances.filter(b => b.net < 0).reduce((n, b) => n - b.net, 0);
  let answer = language === 'hi' ? (plan.side === 'receivable' ? 'हमें ' + money(receive) + ' लेना है।' : plan.side === 'payable' ? 'हमें ' + money(pay) + ' देना है।' : 'हमें ' + money(receive) + ' लेना है और ' + money(pay) + ' देना है।')
    : language === 'hinglish' ? (plan.side === 'receivable' ? 'Humein ' + money(receive) + ' lena hai.' : plan.side === 'payable' ? 'Humein ' + money(pay) + ' dena hai.' : 'Humein ' + money(receive) + ' lena hai aur ' + money(pay) + ' dena hai.')
      : (plan.side === 'receivable' ? 'Parties owe us ' + money(receive) : plan.side === 'payable' ? 'We owe parties ' + money(pay) : 'We are owed ' + money(receive) + ' and owe ' + money(pay)) + ' across ' + balances.length + ' matching parties.';
  if (plan.query && balances.length === 1) {
    const b = balances[0], isPayable = b.net < 0, amount = money(Math.abs(b.net));
    answer = language === 'hi' ? (isPayable ? b.name + ' को हमें ' + amount + ' देना है।' : b.name + ' से हमें ' + amount + ' लेना है।')
      : language === 'hinglish' ? (isPayable ? 'Humein ' + b.name + ' ko ' + amount + ' dena hai.' : 'Humein ' + b.name + ' se ' + amount + ' lena hai.')
        : isPayable ? 'We owe ' + b.name + ' ' + amount + '.' : b.name + ' owes us ' + amount + '.';
  }
  const rows = balances.slice(0, 30).map(b => ({ label: b.name, value: money(Math.abs(b.net)),
    detail: b.code + ' · ' + (b.net > 0 ? (language === 'hi' ? 'हमें लेना है' : language === 'hinglish' ? 'Humein lena hai' : 'Party owes us')
      : (language === 'hi' ? 'हमें देना है' : language === 'hinglish' ? 'Humein dena hai' : 'We owe party')) }));
  return { answer, rows, note: 'Current linked party ledger balances across the selected warehouses.'
    + (balances.length > 30 ? ' Showing the 30 largest balances.' : '') };
}

export async function partyRecordedPayments(context, user, query, period = 'all', language = 'en', warehouse = 'ALL', direction = 'out') {
  if (!query || !['all', 'today', 'yesterday', '7d', '30d', '60d', '90d', '120d', '150d', '180d', '210d'].includes(period))
    return { error: 'Specify a party and a valid period.' };
  const ledger = await loadPartyLedger(context, user, { side: 'all', warehouse, query });
  if (ledger.error) return ledger;
  if (!ledger.accounts.length) return { unmatched: true, answer: 'No matching linked party account was found.', rows: [] };
  const account = ledger.accounts[0], window = assistantWindow(period);
  const reversed = new Set(ledger.data.postings.map(p => p.reversesId).filter(Boolean).map(String));
  const entries = partyLedgerRows(String(account._id), ledger.data, ledger.wh).filter(row => row.kind === (direction === 'in' ? 'Receipt' : 'Payment')
    && !(row.id.startsWith('posting-') && reversed.has(row.id.slice(8)))
    && (!window || (+new Date(row.date) >= +window.$gte && +new Date(row.date) < +(window.$lt || new Date(+window.$lte + 1)))));
  const total = entries.reduce((n, row) => n + row.amountPaise, 0);
  const answer = language === 'hi' ? (direction === 'in' ? account.name + ' से कुल ' + money(total) + ' प्राप्त हुए हैं।' : account.name + ' को कुल ' + money(total) + ' का भुगतान दर्ज है।')
    : language === 'hinglish' ? account.name + (direction === 'in' ? ' se total ' : ' ko total ') + money(total) + ' payment record hui hai.'
      : 'Recorded payments ' + (direction === 'in' ? 'from ' : 'to ') + account.name + ' total ' + money(total) + '.';
  return { answer, rows: entries.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30).map(row => ({
    label: account.name, value: money(row.amountPaise), detail: [row.reference, row.detail, new Date(row.date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })].filter(Boolean).join(' · '),
  })), note: 'Recorded ' + (direction === 'in' ? 'receipts' : 'outgoing payments') + ' on the linked party ledger.' + (entries.length > 30 ? ' Showing the latest 30.' : '') };
}
