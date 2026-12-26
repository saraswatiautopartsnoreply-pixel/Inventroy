import { assistantWindow, isLanguageFollowup } from './inventory-assistant.js';
import { loadTransactions, loadTransactionBalances, transactionScope, WAREHOUSES } from './transactions.js';

const periods = ['all', 'today', 'yesterday', '7d', '30d', '60d', '90d', '120d', '150d', '180d', '210d'];
const money = paise => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(paise || 0) / 100);

export function validateTransactionPlan(plan) {
  if (!plan || !['documents', 'cash', 'balances', 'links'].includes(plan.view) || !periods.includes(plan.period)
    || !['ALL', ...WAREHOUSES].includes(plan.warehouse) || !['all', 'credit', 'debit'].includes(plan.side)
    || !['all', 'credit', 'debit'].includes(plan.noteType || 'all')
    || typeof plan.query !== 'string' || plan.query.length > 80) return null;
  return { view: plan.view, period: plan.period, warehouse: plan.warehouse, side: plan.side,
    noteType: plan.noteType || 'all', query: plan.query.trim() };
}

export function localTransactionPlan(question, previous = null) {
  const q = String(question || '').toLowerCase();
  if (previous && isLanguageFollowup(question)) return validateTransactionPlan(previous);
  const guide = /how (?:do|to|can)|kaise|kaisa|कैसे|किस तरह|steps|guide/.test(q);
  if (guide) return null;
  // Payment-link and buyer-specific questions have their own dedicated reports.
  if (/payment\s*links?|razorpay|पेमेंट\s*लिंक|भुगतान\s*लिंक|credit buyer|supplier|vendor|customer due|buyer due|सप्लायर|बकाया/.test(q)) return null;
  const notes = /credit\s*notes?|debit\s*notes?|क्रेडिट नोट|डेबिट नोट/.test(q);
  const ledger = /transaction(?:s| ledger| page)?|ledger|लेनदेन|लेजर|ट्रांजैक्शन|len.?den/.test(q)
    && !/\b(?:sale|sales|sold|product|sku|seller)\b|बिक्री|उत्पाद/.test(q);
  const cash = /cash (?:flow|movement|book)|money (?:in|out)|cash received|नकदी/.test(q);
  const balances = ledger && /outstanding|receivable|payable|बकाया|देय/.test(q);
  const follow = previous && /^(?:and|what about|how about|aur|और)\s+(?:today|yesterday|last|this|kal|aaj|pichh|[0-9]|आज|कल|पिछल)/i.test(q);
  if (!notes && !ledger && !cash && !follow) return null;
  const days = q.match(/\b(7|30|60|90|120|150|180|210)\s*(?:days?|din)\b/);
  const months = q.match(/\b([1-7])\s*(?:months?|mahine)\b/);
  const duration = days ? Number(days[1]) : months ? Number(months[1]) * 30 : 0;
  const period = /yesterday|\bkal\b|कल/.test(q) ? 'yesterday' : /today|\baaj\b|आज/.test(q) ? 'today'
    : periods.includes(duration + 'd') ? duration + 'd' : /week|hafte|हफ्ते/.test(q) ? '7d'
      : /month|mahine|महीने/.test(q) ? '30d' : /all time|all history|all time|sara data|सभी/.test(q) ? 'all'
        : follow ? previous.period : '30d';
  const noteType = /credit\s*notes?|क्रेडिट नोट/.test(q) && !/debit\s*notes?|डेबिट नोट/.test(q) ? 'credit'
    : /debit\s*notes?|डेबिट नोट/.test(q) && !/credit\s*notes?|क्रेडिट नोट/.test(q) ? 'debit' : 'all';
  const warehouse = String(question).toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1] || (follow ? previous.warehouse : 'ALL');
  const reference = String(question).match(/\b(?:for|reference|ref)\s+((?:SO|INV|PUR|CN|DN)-[a-z0-9-]+)\b/i)?.[1]
    || String(question).match(/\b(?:for|of)\s+([\p{L}][\p{L}\p{M} .'-]{1,60}?)(?=\s+(?:in|last|today|yesterday|this)\b|[?.,]|$)/iu)?.[1] || '';
  const query = /^(?:all warehouses|all time|this month|last month|today|yesterday|all)$/i.test(reference) ? '' : reference;
  return validateTransactionPlan({ view: balances ? 'balances' : cash ? 'cash' : follow && !notes && !ledger ? previous.view : 'documents',
    period: balances ? 'all' : period, warehouse, side: follow ? previous.side : 'all',
    noteType: follow ? previous.noteType : noteType, query: follow ? previous.query : query });
}

export async function assistantTransactionReport(context, user, input) {
  const plan = validateTransactionPlan(input);
  const scope = transactionScope(user);
  if (!plan) return { error: 'Invalid transaction report parameters.' };
  if (!scope || (scope.warehouse && plan.warehouse !== 'ALL' && plan.warehouse !== scope.warehouse))
    return { error: 'Your role cannot access this transaction report or warehouse.' };
  if (context.dataSource === 'demo') return { error: 'Transaction reports require the connected database.' };
  const filter = { warehouse: plan.warehouse, side: plan.side, noteType: plan.noteType, search: plan.query, page: 1 };
  if (plan.view === 'balances') {
    const result = await loadTransactionBalances(context, scope, filter);
    return { answer: `Outstanding balances: receivable ${money(result.totals.receivable)}, payable ${money(result.totals.payable)}.`,
      rows: Object.entries(result.totals.warehouses).map(([w, t]) => ({ label: w, value: money(t.receivable),
        detail: `${t.count} balances · payable ${money(t.payable)}` })),
      note: result.truncated ? 'Source limit reached; totals may be incomplete.' : 'Current balances across all dates.' };
  }
  if (plan.view === 'links') {
    const warehouse = plan.warehouse === 'ALL' ? scope : { warehouse: plan.warehouse };
    const active = ['created', 'issued', 'partially_paid'];
    const [orders, links] = await Promise.all([
      context.Order.find({ ...warehouse, 'paymentLink.id': { $nin: ['', null] }, 'paymentLink.status': { $in: active } })
        .select('orderNumber customer warehouse paymentLink amountPaid').limit(5001).maxTimeMS(5000).lean(),
      context.PaymentLink.find({ ...warehouse, status: { $in: active } }).limit(5001).maxTimeMS(5000).lean(),
    ]);
    const rows = [
      ...orders.slice(0, 5000).map(o => ({ ref: o.orderNumber, name: o.customer?.name, warehouse: o.warehouse,
        status: o.paymentLink.status, amount: o.paymentLink.amountPaise,
        paid: Math.max(0, Math.round((Number(o.amountPaid || 0) - Number(o.paymentLink.basePaid || 0)) * 100)) })),
      ...links.slice(0, 5000).map(l => ({ ref: l.referenceId, name: l.customer?.name, warehouse: l.warehouse,
        status: l.status, amount: l.amountPaise, paid: l.amountPaidPaise || 0 })),
    ].filter(r => !plan.query || [r.ref, r.name, r.warehouse].some(v => String(v || '').toLowerCase().includes(plan.query.toLowerCase())));
    const due = rows.reduce((n, r) => n + Math.max(0, Number(r.amount || 0) - r.paid), 0);
    return { answer: `${rows.length} active pending links, ${money(due)} outstanding.`,
      rows: rows.slice(0, 20).map(r => ({ label: r.name || r.ref || 'Unknown buyer', value: money(Math.max(0, r.amount - r.paid)),
        detail: [r.ref, r.warehouse, r.status].filter(Boolean).join(' · ') })),
      note: orders.length > 5000 || links.length > 5000 ? 'Source limit reached; totals may be incomplete.' : 'Link creation does not confirm payment.' };
  }
  if (plan.period === 'all') return { error: 'For document and cash reports, choose a period such as the last 30 or 90 days.' };
  const window = assistantWindow(plan.period);
  const range = { from: window.$gte, until: window.$lt || new Date(+window.$lte + 1) };
  const result = await loadTransactions(context, scope, range, plan.view, filter);
  const t = result.totals;
  if (plan.noteType !== 'all' && plan.view === 'documents') {
    return { answer: plan.noteType + ' notes for ' + plan.period + ': ' + t.count + ' entries.',
      rows: result.items.map(r => ({ label: r.reference, value: money(r.amountPaise),
        detail: [r.warehouse, r.party, r.detail, r.reversed ? 'Reversed' : '', r.isReversal ? 'Reversal' : ''].filter(Boolean).join(' · ') })),
      note: result.truncated ? 'Source limit reached; totals may be incomplete.' : t.count > 30 ? 'Showing the 30 most recent notes.' : 'Notes affect reporting only.' };
  }
  return { answer: `${plan.view === 'documents' ? 'Document postings' : 'Cash movements'} for ${plan.period}: ${t.count} entries, credit ${money(t.credit)}, debit ${money(t.debit)}.`,
    rows: Object.entries(t.warehouses).map(([w, v]) => ({ label: w, value: `Cr ${money(v.credit)} · Dr ${money(v.debit)}`,
      detail: `${v.count} entries · ${v.notes.credit} credit notes · ${v.notes.debit} debit notes` })),
    note: result.truncated ? 'Source limit reached; totals may be incomplete.' : plan.view === 'documents'
      ? 'Notes affect reporting only; they do not change invoices, tax, stock or balances.' : 'Recorded receipts and supplier payments are shown separately from documents.' };
}

export function localizeTransactionReport(report, language) {
  if (language === 'en' || report.error) return report;
  const labels = language === 'hi'
    ? [['Outstanding balances:', 'बकाया राशि:'], ['receivable', 'प्राप्य'], ['payable', 'देय'], ['active pending links', 'सक्रिय लंबित लिंक'], ['outstanding.', 'बकाया।'], ['Document postings', 'दस्तावेज़ प्रविष्टियाँ'], ['Cash movements', 'नकद लेनदेन'], ['entries', 'प्रविष्टियाँ'], ['credit notes', 'क्रेडिट नोट'], ['debit notes', 'डेबिट नोट'], ['credit ', 'क्रेडिट '], ['debit ', 'डेबिट ']]
    : [['Outstanding balances:', 'Current dues:'], ['receivable', 'lena hai'], ['payable', 'dena hai'], ['active pending links', 'active pending links'], ['outstanding.', 'outstanding hai.'], ['Document postings', 'Document entries'], ['Cash movements', 'Payment movements']];
  const translate = value => labels.reduce((s, [from, to]) => s.replaceAll(from, to), String(value || ''));
  const notes = {
    'Source limit reached; totals may be incomplete.': ['स्रोत की सीमा पूरी हुई है। कुल राशि अधूरी हो सकती है।', 'Source limit aayi hai. Totals incomplete ho sakte hain.'],
    'Current balances across all dates.': ['सभी तारीखों का वर्तमान बकाया।', 'Sabhi dates ka current balance hai.'],
    'Link creation does not confirm payment.': ['लिंक बनना भुगतान की पुष्टि नहीं है।', 'Link banne se payment confirm nahi hoti.'],
    'Notes affect reporting only.': ['नोट केवल रिपोर्टिंग के लिए हैं।', 'Notes sirf reporting ke liye hain.'],
    'Showing the 30 most recent notes.': ['नवीनतम 30 नोट दिखाए गए हैं।', 'Latest 30 notes dikhaye gaye hain.'],
    'Notes affect reporting only; they do not change invoices, tax, stock or balances.': ['नोट केवल रिपोर्टिंग के लिए हैं। इनसे इनवॉइस, टैक्स, स्टॉक या बकाया नहीं बदलता।', 'Notes reporting ke liye hain. Inse invoice, tax, stock ya balance nahi badalta.'],
    'Recorded receipts and supplier payments are shown separately from documents.': ['दर्ज रसीदें और सप्लायर भुगतान दस्तावेज़ों से अलग दिखाए गए हैं।', 'Recorded receipts aur supplier payments documents se alag dikhaye gaye hain.'],
  };
  return { ...report, answer: translate(report.answer), note: notes[report.note]?.[language === 'hi' ? 0 : 1] || report.note };
}
