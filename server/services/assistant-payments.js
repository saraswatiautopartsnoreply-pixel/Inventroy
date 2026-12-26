import { assistantWindow } from './inventory-assistant.js';
import { creditScope } from './credit-buyers.js';
import { explicitPartyQuery } from './assistant-party-query.js';

const periods = ['all', 'today', 'yesterday', '7d', '30d', '60d', '90d', '120d', '150d', '180d', '210d'];
const warehouses = ['ALL', 'KG', 'SPB', 'BG', 'PB'];
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
const clean = value => String(value || '').trim().toLowerCase();
const activeLink = status => ['created', 'issued', 'partially_paid'].includes(clean(status));
const within = (date, window) => !window || (date && +new Date(date) >= +window.$gte && +new Date(date) < +(window.$lt || new Date(+window.$lte + 1)));

export function validatePaymentPlan(input) {
  if (!input || !['received', 'links', 'pending'].includes(input.mode) || !periods.includes(input.period)
    || !warehouses.includes(input.warehouse) || typeof input.query !== 'string' || input.query.length > 80) return null;
  return { mode: input.mode, period: input.period, warehouse: input.warehouse, query: input.query.trim() };
}

export function localPaymentPlan(question, previous = null) {
  const q = clean(question);
  if (/how (?:do|to|can)|kaise|kaisa|कैसे|where (?:is|can)|what is (?:a )?(?:razorpay|payment link)/.test(q)) return null;
  const payment = /payment|paymnt|paiment|\bpaid\b|\bpay\b|paisa|paise|भुगतान|पेमेंट|पैसे|राशि/.test(q);
  const link = /(?:payment|paymnt|razorpay|पेमेंट|भुगतान)\s*[- ]?\s*(?:link|लिंक)|\b(?:plink_|payment links?)\b/.test(q);
  const received = /received|paid|\bpay\b|payer|how much|kisne|kis ki|kiski|aai|aayi|aya|aaya|mili|mila|kiya|kitni|kitna|who|किसने|किसकी|आया|आई|मिली|कितनी|कितना|कितने|किया/.test(q);
  const pending = /pending|unpaid|due|outstanding|baaki|baki|lambit|लंबित|बकाया|बाकी/.test(q);
  if (pending && !link) return null;
  if (!payment && !link) {
    if (!previous || !/^(?:and|or|aur|what about|how about|kis ki|kiski|in hindi|hindi|english|और|किसकी|हिंदी)/.test(q)
      || /sales|stock|packing|purchase|orders?|credit|बिक्री|खरीद/.test(q)) return null;
  } else if (!link && !received && !pending && !/show|list|history|details|batao|baatao|बताओ/.test(q)) return null;
  const followup = /^(?:and|or|aur|what about|how about|kis ki|kiski|in hindi|hindi|english|और|हिंदी)/.test(q);
  const days = q.match(/\b(7|30|60|90|120|150|180|210)\s*(?:days?|din|दिन)\b/);
  const months = q.match(/\b([1-7])\s*(?:months?|mahine)\b/);
  const duration = days ? Number(days[1]) : months ? Number(months[1]) * 30 : 0;
  const period = /yesterday|\bkal\b|कल/.test(q) ? 'yesterday' : /today|\baaj\b|आज/.test(q) ? 'today'
    : periods.includes(duration + 'd') ? duration + 'd' : /week|hafte/.test(q) ? '7d' : /month|mahine/.test(q) ? '30d' : (followup ? previous?.period : null) || 'all';
  const warehouse = String(question).toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1] || (followup ? previous?.warehouse : null) || 'ALL';
  const named = explicitPartyQuery(question) || String(question).match(/\b(?:for|from|by|of)\s+(?:order\s+)?([a-z][a-z0-9 .'-]{1,55}?)(?=\s+(?:today|yesterday|last|in|pending|received)\b|[?,]|$)/i)?.[1]
    || String(question).match(/^([a-z][a-z .'-]{1,55}?)\s+(?:ne|ki|ka)\s+(?:kitni|kitna|payment|paise)/i)?.[1]
    || String(question).match(/\b(?:did|has)\s+([a-z][a-z .'-]{1,55}?)\s+(?:pay|paid|make|made)\b/i)?.[1]
    || String(question).match(/^([\p{L}\p{M} ]{2,55}?)\s+(?:ने|की|का)\s+(?:कितनी|कितने|कितना|पेमेंट|भुगतान|पैसे)/u)?.[1];
  const query = named && !/\b(?:all|any|the|our|everyone|today|yesterday|kiya|kya|koi|kis|payment|link|kitni|kitna|who)\b|किस|कौन|कोई|कितन/i.test(named.trim()) ? named.trim() : '';
  const mode = link ? (pending ? 'pending' : 'links') : payment ? 'received' : pending ? 'pending' : previous.mode;
  return validatePaymentPlan({ mode, period, warehouse, query: query || (followup ? previous?.query || '' : '') });
}

export async function paymentReport(context, user, input) {
  const plan = validatePaymentPlan(input);
  if (!plan) return { error: 'Invalid payment report parameters.' };
  const scope = creditScope(user);
  if (!scope || (scope.warehouse && plan.warehouse !== 'ALL' && scope.warehouse !== plan.warehouse)) return { error: 'Your role cannot access this payment report.' };
  const orderFilter = { ...scope, ...(plan.warehouse !== 'ALL' ? { warehouse: plan.warehouse } : {}) };
  // Standalone links have no warehouse. Non-admins may only see links they created.
  const linkScope = user.role === 'Admin' ? {} : { createdById: user.id };
  const window = assistantWindow(plan.period);
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const queryFilter = fields => plan.query ? { $or: fields.map(field => ({ [field]: { $regex: escapeRegex(plan.query), $options: 'i' } })) } : {};
  const orderFields = ['customer.name', 'customer.phone', 'orderNumber', 'invoiceNumber', 'paymentLink.id'];
  const orderCondition = plan.mode === 'received'
    ? (window ? { creditPayments: { $elemMatch: { amount: { $gt: 0 }, receivedAt: window } } }
      : { amountPaid: { $gt: 0 } })
    : { 'paymentLink.id': { $exists: true, $ne: '' }, ...(window ? { 'paymentLink.createdAt': window } : {}) };
  let orders, links;
  if (context.dataSource === 'mongodb') {
    [orders, links] = await Promise.all([
      context.Order.find({ ...orderFilter, ...orderCondition, ...queryFilter(orderFields) })
        .select('orderNumber invoiceNumber customer warehouse total amountPaid paymentStatus paymentLink creditPayments createdAt status').limit(5001).maxTimeMS(5000).lean(),
      plan.warehouse !== 'ALL' || (plan.mode === 'received' && window) ? [] : context.PaymentLink.find({ ...linkScope,
        ...queryFilter(['customer.name', 'customer.phone', 'referenceId', 'razorpayId']),
        ...(window ? { createdAt: window } : {}) })
        .select('razorpayId referenceId customer description amountPaise amountPaidPaise status createdAt updatedAt').limit(5001).maxTimeMS(5000).lean(),
    ]);
  } else {
    orders = (context.demoOrders || []).filter(order => Object.entries(orderFilter).every(([key, value]) => String(order[key]) === String(value)));
    links = plan.warehouse === 'ALL' ? (context.demoPaymentLinks || []).filter(link => !linkScope.createdById || link.createdById === linkScope.createdById) : [];
  }
  if (orders.length > 5000 || links.length > 5000) return { error: 'Too many payment records. Specify a buyer or warehouse.' };
  const rows = [];
  const seenLinks = new Set();
  const matches = (...values) => !plan.query || values.some(value => clean(value).includes(clean(plan.query)));
  const dateLabel = date => date && !Number.isNaN(+new Date(date))
    ? new Date(date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Date not recorded';
  const buyerKey = (customer, reference) => {
    const phone = String(customer?.phone || '').replace(/\D/g, '');
    return phone.length >= 10 ? 'phone:' + phone.slice(-10) : customer?.name ? 'name:' + clean(customer.name) : 'ref:' + reference;
  };
  const addLink = (id, name, ref, status, amount, paid, date, warehouse, ...searchValues) => {
    if (id) seenLinks.add(id);
    if (plan.mode === 'received' || (plan.mode === 'pending' && !activeLink(status)) || !within(date, window) || !matches(name, ref, id, ...searchValues)) return;
    rows.push({ label: name || 'Unknown customer', value: money(amount), date: +new Date(date || 0),
      detail: [ref, status || 'Status not recorded', 'Received ' + money(paid), warehouse, dateLabel(date)].filter(Boolean).join(' · ') });
  };
  for (const order of orders) {
    if (['cancelled', 'rejected', 'pending_approval'].includes(order.status) || order.paymentStatus === 'refunded') continue;
    const name = order.customer?.name, ref = order.orderNumber, link = order.paymentLink;
    if (link?.id) {
      const amount = Number(link.amountPaise || 0) / 100;
      const linkedReceipts = (order.creditPayments || []).filter(p => p.method === 'razorpay' && p.reference === link.id);
      const verifiedPaid = linkedReceipts.length ? linkedReceipts.reduce((sum, p) => sum + Number(p.amount || 0), 0)
        : ['paid', 'partially_paid'].includes(clean(link.status)) ? Math.max(0, Number(order.amountPaid || 0) - Number(link.basePaid || 0)) : 0;
      addLink(link.id, name, ref, link.status, amount, Math.min(amount, verifiedPaid), link.createdAt, order.warehouse, order.customer?.phone, order.invoiceNumber);
    }
    if (plan.mode !== 'received' || !matches(name, order.customer?.phone, ref, order.invoiceNumber, link?.id)) continue;
    const payments = order.creditPayments || [];
    for (const payment of payments) {
      if (!(Number(payment.amount) > 0) || !within(payment.receivedAt, window)) continue;
      rows.push({ label: name || 'Unknown customer', buyerKey: buyerKey(order.customer, ref), value: money(payment.amount), amount: Number(payment.amount),
        date: +new Date(payment.receivedAt || 0), detail: [ref, payment.method, 'Recorded by ' + (payment.receivedByName || 'unknown'), dateLabel(payment.receivedAt)].filter(Boolean).join(' · ') });
    }
    // Initial payments and older records may have no individual receipt timestamp.
    const unitemized = Math.round((Number(order.amountPaid || 0) - payments.reduce((sum, p) => sum + Number(p.amount || 0), 0)) * 100) / 100;
    if (unitemized > 0 && !window) rows.push({ label: name || 'Unknown customer', value: money(unitemized), amount: unitemized, buyerKey: buyerKey(order.customer, ref),
      date: 0, detail: [ref, 'Order payment · receipt date not recorded'].filter(Boolean).join(' · ') });
  }
  for (const link of links) {
    if (seenLinks.has(link.razorpayId)) continue;
    if (plan.mode === 'received') {
      const paid = Number(link.amountPaidPaise || 0) / 100;
      if (paid > 0 && !window && matches(link.customer?.name, link.customer?.phone, link.referenceId)) rows.push({
        label: link.customer?.name || 'Unknown customer', buyerKey: buyerKey(link.customer, link.referenceId), value: money(paid), amount: paid, date: 0,
        detail: [link.referenceId, 'Razorpay link · receipt date not recorded'].filter(Boolean).join(' · '),
      });
    } else addLink(link.razorpayId, link.customer?.name, link.referenceId, link.status,
      Number(link.amountPaise || 0) / 100, Number(link.amountPaidPaise || 0) / 100, link.createdAt, '', link.customer?.phone);
  }
  rows.sort((a, b) => b.date - a.date);
  const total = rows.reduce((sum, row) => sum + (row.amount || 0), 0);
  const displayRows = plan.mode !== 'received' ? rows : [...rows.reduce((groups, row) => {
    const group = groups.get(row.buyerKey) || { label: row.label, amount: 0, receipts: [] };
    group.amount += row.amount;
    group.receipts.push(row.detail);
    groups.set(row.buyerKey, group);
    return groups;
  }, new Map()).values()].map(group => ({ label: group.label, value: money(group.amount),
    detail: group.receipts.length + ' receipt' + (group.receipts.length === 1 ? '' : 's') + ' · ' + group.receipts.slice(0, 3).join(' | ') }));
  const subject = plan.mode === 'received' ? 'Recorded payments received' : plan.mode === 'pending' ? 'Pending payment links' : 'Generated payment links';
  const when = ({ all: 'all available history', today: 'today', yesterday: 'yesterday' })[plan.period] || 'the last ' + parseInt(plan.period, 10) + ' days';
  return { answer: plan.mode === 'received' ? `${subject} for ${when}: ${rows.length} entries, ${money(total)}.`
    : `${subject} for ${when}: ${rows.length} links.`, rows: displayRows.slice(0, 30).map(({ label, value, detail }) => ({ label, value, detail })),
    summary: { count: rows.length, total },
    note: (plan.mode === 'received' ? 'Amounts are based on recorded receipts. Undated payments appear only for all history.'
      : 'Link status is the last recorded status. Creating a link does not confirm payment.') + (displayRows.length > 30 ? ' Showing 30 most recent entries.' : '') };
}

export function localizePaymentReport(report, plan, language) {
  if (language === 'en' || report.error) return report;
  const { count, total } = report.summary;
  const when = language === 'hi'
    ? ({ all: 'पूरे इतिहास में', today: 'आज', yesterday: 'कल' })[plan.period] || `पिछले ${parseInt(plan.period, 10)} दिनों में`
    : ({ all: 'poori history mein', today: 'aaj', yesterday: 'kal' })[plan.period] || `pichhle ${parseInt(plan.period, 10)} din mein`;
  const subject = language === 'hi'
    ? ({ received: 'दर्ज भुगतान', links: 'बनाए गए पेमेंट लिंक', pending: 'लंबित पेमेंट लिंक' })[plan.mode]
    : ({ received: 'recorded payments', links: 'payment links generate hui', pending: 'pending payment links' })[plan.mode];
  const answer = language === 'hi'
    ? `${when} ${subject} ${count} मिले${plan.mode === 'received' ? ', कुल ' + money(total) : ''}।`
    : `${when} ${count} ${subject}.${plan.mode === 'received' ? ' Total ' + money(total) + ' hai.' : ''}`;
  return { ...report, answer, note: language === 'hi'
    ? (plan.mode === 'received' ? 'राशि दर्ज भुगतान रसीदों पर आधारित है। बिना तारीख के भुगतान केवल पूरे इतिहास में दिखते हैं।' : 'लिंक की अंतिम दर्ज स्थिति दिखाई गई है। लिंक बनना भुगतान की पुष्टि नहीं है।')
    : (plan.mode === 'received' ? 'Amount recorded receipts se hai. Bina date ke payments sirf poori history mein dikhte hain.' : 'Link ka last recorded status hai. Link banne se payment confirm nahi hoti.') };
}
