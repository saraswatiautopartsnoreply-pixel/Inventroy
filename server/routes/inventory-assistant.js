import { assistantScope, assistantTextRegex, assistantWindow, detectPeriod, isLanguageFollowup, localAssistantPlan, normalizeHindiQuestion, requestedDayCount, validateAssistantPlan } from '../services/inventory-assistant.js';
import { answerLanguage, classifyFinanceQuestion, cleanAgentAnswer, runInventoryAgent, summarizeInventoryReport, validateAgentReport, wantsHindi } from '../services/inventory-gemini-agent.js';
import { businessReport, fitmentReport, guideReport, localBusinessPlan, localStockPlan, localizeBusinessReport, stockReport, validateBusinessArgs } from '../services/assistant-business.js';
import { localPaymentPlan, localizePaymentReport, paymentReport, validatePaymentPlan } from '../services/assistant-payments.js';
import { assistantTransactionReport, localTransactionPlan, localizeTransactionReport, validateTransactionPlan } from '../services/assistant-transactions.js';
import { localPartyBalancePlan, partyBalanceReport, partyRecordedPayments, validatePartyBalancePlan } from '../services/assistant-party-balances.js';
import { explicitPartyQuery, isOutgoingPaymentHistory, verifiedFinanceNarration } from '../services/assistant-party-query.js';
import { isMultiReportQuestion, localGuideTopic, localStockLookup } from '../services/assistant-knowledge.js';
import { productSearchQueryTerms, productSearchTerms } from '../utils/productSearch.js';
import { formatNewTeamMembers, formatTeamActivity, isNewTeamMemberQuestion, isNewTeamProductFollowup, newTeamAnswerOptions, summarizeDemoTeam, teamActivityWindow, teamEventPipeline, teamSessionPipeline, validateNewTeamPlan } from '../services/team-activity.js';

const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const number = value => Number(value || 0).toLocaleString('en-IN');
const periodLabel = { today: 'today', yesterday: 'yesterday', '7d': 'the last 7 days', '30d': 'the last 30 days', '90d': 'the last 90 days', '180d': 'the last 180 days', all: 'all available history' };

function productMatch(product, prefix = '', categorySkus = []) {
  if (!product) return null;
  const match = assistantTextRegex(product);
  return { $or: [{ [prefix + 'sku']: match }, { [prefix + 'name']: match }, ...(categorySkus.length ? [{ [prefix + 'sku']: { $in: categorySkus } }] : [])] };
}

export function formatTransactions(events, orders, packedEvents, plan) {
  const byNumber = new Map(orders.map(order => [order.orderNumber, order]));
  const packedById = new Map(packedEvents.map(event => [event.orderId, event.actorName]));
  const query = String(plan.product || '').toLowerCase();
  const rows = [];
  for (const event of events.slice(0, plan.intent === 'last_sale' ? 1 : 20)) {
    const order = byNumber.get(event.orderNumber);
    const packer = packedById.get(event.orderId) || order?.packedBy
      || order?.statusHistory?.find(entry => entry.status === 'packed')?.userName
      || (order && ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status) ? 'Not packed yet' : 'Not recorded');
    const date = new Date(event.occurredAt);
    const when = Number.isNaN(+date) ? 'Date not recorded' : date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
    for (const item of event.items || []) {
      if (query && !(isPartNumber(query) ? String(item.sku || '').toLowerCase() === query
        : [item.sku, item.name].some(value => String(value || '').toLowerCase().includes(query)))) continue;
      const price = item.unitPrice == null ? 'Price not recorded' : money(item.unitPrice) + ' / ' + (item.unit || 'PCS');
      const gst = item.gstRate == null ? '' : ' · GST ' + item.gstRate + '% ' + (item.gstIncluded ? 'included' : 'added');
      rows.push({ label: item.name || item.sku, value: price,
        detail: [item.sku, event.orderNumber, when, event.warehouse, 'Qty ' + item.quantity,
          'Sold by ' + (event.actorName || 'Not recorded'), 'Packed by ' + packer].filter(Boolean).join(' · ') + gst });
    }
  }
  return { answer: rows.length ? (plan.intent === 'last_sale' ? 'Latest recorded sale for ' : 'Recent sale records for ') + plan.product + '.'
    : 'No matching sale records found for ' + plan.product + '.',
    rows: rows.slice(0, 50), note: events.length > 20 || rows.length > 50 ? 'Showing the most recent matching records. Narrow the date range for more detail.' : 'Prices are recorded unit sale prices.' };
}

function isPartNumber(value) {
  return /^[a-z0-9./-]+$/i.test(value) && /\d/.test(value);
}

function hindiReport(report, plan) {
  if (plan.intent === 'identity') return { ...report, answer: 'मैं Saraswati AI हूँ। मैं बिक्री, उत्पादों, स्टॉक और पैकिंग की जानकारी समझने में आपकी मदद कर सकती हूँ। आप किसी व्यक्ति या उत्पाद के बारे में भी पूछ सकते हैं।' };
  if (plan.intent === 'seller_products') return { ...report,
    answer: report.rows.length ? 'किस सेल्सपर्सन ने कौन से उत्पाद बेचे, उसका विवरण नीचे है।' : 'इस अवधि में बिक्री का कोई रिकॉर्ड नहीं मिला।',
    rows: report.rows.map(row => ({ ...row, detail: row.detail.replace('Sold by ', 'विक्रेता ').replace(' units', ' यूनिट') })) };
  if (plan.intent === 'person') {
    const roles = { Admin: 'एडमिन', 'Store Manager': 'स्टोर मैनेजर', 'Sales Person': 'सेल्सपर्सन', Packer: 'पैकर' };
    return { ...report, answer: report.rows.length ? plan.seller + ' की टीम प्रोफ़ाइल नीचे है।' : plan.seller + ' की प्रोफ़ाइल नहीं मिली।',
      rows: report.rows.map(row => ({ ...row, detail: row.detail.split(' · ').map(part => roles[part] || part).join(' · '),
        value: ({ 'Active account': 'खाता सक्रिय', 'Account inactive': 'खाता निष्क्रिय', 'Pending approval': 'स्वीकृति लंबित' })[row.value] || row.value })),
      note: report.rows.length > 1 ? 'एक से अधिक खाते मिले। वेयरहाउस बताकर सही खाता चुनें।' : 'खाते की स्थिति से ऑनलाइन होने की पुष्टि नहीं होती।' };
  }
  if (plan.intent === 'seller_history') return { ...report,
    answer: report.rows.length ? plan.seller + ' की बिक्री का रिकॉर्ड नीचे दिया गया है।' : plan.seller + ' की इस अवधि में कोई बिक्री दर्ज नहीं है।',
    note: 'राशि ऑर्डर का दर्ज कुल है। समय भारतीय मानक समय में है।' + (report.rows.length >= 20 ? ' हाल के 20 ऑर्डर दिखाए गए हैं।' : '') };
  if (plan.intent === 'sales') {
    const totals = report.answer.match(/ — ([\d,]+) orders, ([\d,]+) units, (₹[\d,.]+)\./);
    if (totals) return { ...report, answer: `${plan.product ? plan.product + ' की ' : ''}${plan.seller ? plan.seller + ' की ' : ''}बिक्री (${periodLabel[plan.period] || plan.period}): ${totals[1]} ऑर्डर, ${totals[2]} यूनिट, ${totals[3]}।`,
      rows: (report.rows || []).map(row => ({ ...row, detail: row.detail?.replaceAll('units', 'यूनिट') })),
      note: 'राशि दर्ज बिक्री के कुल पर आधारित है।' };
  }
  const labels = { 'Sold by ': 'विक्रेता ', 'Packed by ': 'पैकर ', 'Qty ': 'मात्रा ',
    'Last packed ': 'आखिरी पैकिंग ', 'Not packed yet': 'अभी पैक नहीं हुआ', 'Not recorded': 'दर्ज नहीं',
    'Time not recorded': 'समय दर्ज नहीं', 'sales orders': 'बिक्री ऑर्डर', 'orders': 'ऑर्डर',
    'units': 'यूनिट', 'available': 'उपलब्ध' };
  const translate = text => Object.entries(labels).reduce((value, [from, to]) => value.replaceAll(from, to), String(text || ''));
  const subjects = { last_sale: 'नवीनतम बिक्री', transactions: 'बिक्री के रिकॉर्ड', packers: 'पैकिंग गतिविधि',
    unpacked: 'पैकिंग की प्रतीक्षा में ऑर्डर', demand: 'सबसे अधिक बिकने वाले उत्पाद', sellers: 'सेल्सपर्सन की बिक्री',
    items: 'बिके हुए उत्पाद', sales: 'बिक्री का सारांश' };
  return { ...report, answer: (subjects[plan.intent] || 'रिकॉर्ड') + (report.rows?.length ? ' नीचे दिए गए हैं।' : ' के लिए उपलब्ध जानकारी देखें।'),
    rows: (report.rows || []).map(row => ({ ...row, detail: translate(row.detail), value: translate(row.value) })),
    note: report.note ? 'यह जानकारी दर्ज रिकॉर्ड पर आधारित है। समय भारतीय मानक समय में है।' : undefined };
}

function localizedReport(report, plan, question) {
  const language = answerLanguage(question);
  if (language === 'hi') return hindiReport(report, plan);
  if (language !== 'hinglish') return report;
  if (plan.intent === 'seller_products') return { ...report,
    answer: report.rows.length ? 'Kis salesperson ne kaunsa product sell kiya, uska breakdown neeche hai.'
      : 'Is period mein matching sales record nahi mila.',
    rows: report.rows.map(row => ({ ...row, detail: row.detail.replace('Sold by ', 'Seller: ') })) };
  let answer = report.answer;
  const totals = answer.match(/ — ([\d,]+) orders, ([\d,]+) units, (₹[\d,.]+)\./);
  if (plan.intent === 'sales' && totals) {
    const when = ({ today: 'aaj', yesterday: 'kal', all: 'poori history' })[plan.period] || `pichhle ${parseInt(plan.period, 10)} din`;
    answer = `${plan.product ? plan.product + ' ki ' : ''}${plan.seller ? plan.seller + ' ki ' : ''}${when} ki sales: ${totals[1]} orders, ${totals[2]} units, ${totals[3]}.`;
  } else {
    const labels = { 'No sales found': 'Koi sales nahi mili', 'No sales recorded': 'Koi sales record nahi hai',
      'Products sold': 'Bikne wale products', 'Top products by units sold': 'Sabse zyada bike products',
      'Salespeople ranked by sales value': 'Sales value ke hisaab se salespeople',
      'Orders awaiting packing or approval': 'Packing ya approval ka intezar kar rahe orders',
      'No matching orders are waiting for packing': 'Packing ke liye koi matching order nahi mila' };
    answer = Object.entries(labels).reduce((text, [from, to]) => text.replace(from, to), answer);
  }
  return { ...report, answer };
}

export function assistantSalesPipeline(plan, scope, period, categorySkus = []) {
  const match = { type: 'sale_created', ...scope, ...(period ? { occurredAt: period } : {}) };
  if (plan.seller) match.actorName = { $regex: `^${assistantTextRegex(plan.seller).$regex}$`, $options: 'i' };
  const itemMatch = productMatch(plan.product, 'items.', categorySkus);
  if (itemMatch) Object.assign(match, itemMatch);
  const pipeline = [{ $match: match }];
  if (plan.intent === 'seller_products') {
    pipeline.push({ $unwind: '$items' });
    if (itemMatch) pipeline.push({ $match: itemMatch });
    return [...pipeline, { $group: {
      _id: { seller: { $ifNull: ['$actorId', '$actorName'] }, sku: '$items.sku' },
      seller: { $first: '$actorName' }, name: { $first: '$items.name' },
      units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' },
    } }, { $sort: { seller: 1, units: -1, '_id.sku': 1 } }, { $limit: 101 }];
  }
  if (plan.intent === 'sellers') return [...pipeline,
    { $group: { _id: '$actorId', name: { $first: '$actorName' }, orders: { $sum: 1 }, total: { $sum: '$total' } } },
    { $sort: { total: -1, orders: -1, _id: 1 } }, { $limit: 50 }];
  if (plan.intent === 'items') {
    pipeline.push({ $unwind: '$items' });
    if (itemMatch) pipeline.push({ $match: itemMatch });
    return [...pipeline, { $group: { _id: '$items.sku', name: { $first: '$items.name' }, units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
      { $sort: { units: -1, _id: 1 } }, { $limit: 51 }];
  }
  if (plan.intent === 'demand') {
    pipeline.push({ $unwind: '$items' });
    if (itemMatch) pipeline.push({ $match: itemMatch });
    return [...pipeline, { $group: { _id: '$items.sku', name: { $first: '$items.name' }, units: { $sum: '$items.quantity' } } },
      { $sort: { units: -1, _id: 1 } }, { $limit: 10 }];
  }
  if (itemMatch) return [...pipeline, { $unwind: '$items' }, { $match: itemMatch },
    { $facet: {
      summary: [
        { $group: { _id: '$_id', units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
        { $group: { _id: null, orders: { $sum: 1 }, units: { $sum: '$units' }, total: { $sum: '$total' } } },
      ],
      products: [
        { $group: { _id: '$items.sku', name: { $first: '$items.name' }, units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
        { $sort: { units: -1, _id: 1 } }, { $limit: 20 },
      ],
    } }];
  return [...pipeline, { $group: { _id: null, orders: { $sum: 1 }, total: { $sum: '$total' }, units: { $sum: { $sum: '$items.quantity' } } } }];
}

export function assistantPackerPipeline(scope, period) {
  return [
    { $match: { type: 'order_packed', ...scope, ...(period ? { occurredAt: period } : {}) } },
    { $sort: { occurredAt: -1 } },
    { $group: {
      _id: '$actorId', name: { $first: '$actorName' }, orders: { $sum: 1 },
      units: { $sum: { $sum: '$items.quantity' } }, lastPacked: { $first: '$occurredAt' },
      lastOrder: { $first: '$orderNumber' }, warehouse: { $first: '$warehouse' },
      items: { $first: { $slice: ['$items', 3] } },
    } },
    { $sort: { orders: -1, _id: 1 } }, { $limit: 51 },
  ];
}

export function formatPackers(rows, plan, user) {
  const when = periodLabel[plan.period] || 'the last ' + Number.parseInt(plan.period, 10) + ' days';
  const scope = user.role === 'Admin' ? 'all warehouses' : user.warehouse;
  return {
    answer: rows.length ? 'Packing activity for ' + when + ' in ' + scope + '.' : 'No recorded packing events for ' + when + ' in ' + scope + '.',
    rows: rows.slice(0, 50).map(row => {
      if (!row.orders) return { label: row.name || 'Unknown packer', value: '0 orders', detail: 'No recorded packing events in this period.' };
      const date = row.lastPacked ? new Date(row.lastPacked) : null;
      const last = date && !Number.isNaN(+date) ? date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Time not recorded';
      const items = (row.items || []).map(item => (item.sku || item.name || 'Item') + ' × ' + item.quantity).join(', ');
      return { label: row.name || 'Unknown packer', value: number(row.orders) + ' orders',
        detail: number(row.units) + ' units · Last packed ' + last + ' · ' + (row.lastOrder || 'Order not recorded')
          + (row.warehouse ? ' · ' + row.warehouse : '') + (items ? ' · ' + items : '') };
    }),
    note: 'Counts use recorded packing events. Each row shows the most recently packed order in the period. Packer accounts with no recorded events are included.'
      + (rows.length > 50 ? ' Showing up to 50 packers, ordered by recorded orders.' : ''),
  };
}

function formatSales(plan, rows, user) {
  const when = periodLabel[plan.period] || `the last ${Number.parseInt(plan.period, 10)} days`;
  const scope = user.role === 'Admin' ? 'all warehouses' : user.role === 'Store Manager' ? user.warehouse : 'your sales';
  if (plan.intent === 'seller_products') {
    return { answer: rows.length ? 'Products sold by each salesperson for ' + when + ' in ' + scope + '.'
      : 'No matching sales recorded for ' + when + ' in ' + scope + '.',
      rows: rows.slice(0, 100).map(row => ({
        label: row.name || row._id?.sku || 'Unknown product',
        detail: [row._id?.sku, 'Sold by ' + (row.seller || 'Not recorded'), number(row.units) + ' units'].filter(Boolean).join(' · '),
        value: money(row.total),
      })),
      note: 'Values are recorded product line totals.' + (rows.length > 100 ? ' Showing the first 100 seller-product pairs. Narrow the date range.' : '') };
  }
  if (plan.intent === 'items') {
    return { answer: rows.length ? `Products sold${plan.seller ? ` by ${plan.seller}` : ''} for ${when} in ${scope}.` : `No matching sold products found for ${when} in ${scope}.`,
      rows: rows.slice(0, 50).map(row => ({ label: row.name || row._id, detail: `${row._id} · ${number(row.units)} units`, value: money(row.total) })),
      note: rows.length > 50 ? 'Showing the top 50 products by units sold. Narrow the date range for more detail.' : 'Values are matching line totals.' };
  }
  if (plan.intent === 'demand') {
    const ranked = rows.map(row => ({ label: row.name || row._id, detail: row._id, value: `${number(row.units)} units` }));
    return { answer: ranked.length ? `Top products by units sold in ${scope} for ${when}.` : `No matching sales found for ${when} in ${scope}.`, rows: ranked };
  }
  if (plan.intent === 'sellers') {
    const ranked = rows.map(row => ({ label: row.name || 'Unknown seller', detail: `${number(row.orders)} sales orders`, value: money(row.total) }));
    return { answer: ranked.length ? `Salespeople ranked by sales value in ${scope} for ${when}.` : `No sales found for ${when} in ${scope}.`, rows: ranked };
  }
  const row = (plan.product ? rows[0]?.summary?.[0] : rows[0]) || {};
  return { answer: `Sales${plan.product ? ` for ${plan.product}` : ''}${plan.seller ? ` by ${plan.seller}` : ''} for ${when} in ${scope} — ${number(row.orders)} orders, ${number(row.units)} units, ${money(row.total)}.`,
    rows: (rows[0]?.products || []).map(item => ({ label: item.name || item._id, detail: `${item._id} · ${number(item.units)} units`, value: money(item.total) })),
    note: plan.product ? 'Values are matching line totals. Up to 20 products shown.' : 'Value is the recorded order total.' };
}

export function registerInventoryAssistantRoutes(context) {
  const { app, requireAuth, rateLimit, ActivityEvent, Order } = context;
  const categoryCache = new Map();
  async function categorySkus(product) {
    if (!product || context.dataSource !== 'mongodb' || !context.Product) return [];
    const key = product.toLowerCase().replace(/s$/, '');
    const cached = categoryCache.get(key);
    if (cached && cached.until > Date.now()) return cached.skus;
    const escaped = assistantTextRegex(key).$regex;
    const products = await context.Product.find({ category: { $regex: `^${escaped}s?$`, $options: 'i' } })
      .select('sku -_id').limit(5001).maxTimeMS(5000).lean();
    if (products.length > 5000) throw Object.assign(new Error('This category is too broad. Try a specific SKU or product name.'), { assistantCategoryTooBroad: true });
    const skus = products.map(item => item.sku);
    if (categoryCache.size >= 100) categoryCache.clear();
    categoryCache.set(key, { skus, until: Date.now() + 60_000 });
    return skus;
  }
  const limit = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: request => request.user.id, message: { error: 'Too many assistant questions. Please wait a minute.' } });
  function reportError(message, status) { return Object.assign(new Error(message), { assistantStatus: status }); }
  async function newTeamUsers(period) {
    const now = Date.now();
    const window = assistantWindow(period, now);
    const filter = { createdAt: window || { $lte: new Date(now) } };
    return context.dataSource === 'mongodb'
      ? await context.User.find(filter).select('name role warehouse active approved createdAt').sort({ createdAt: -1, _id: -1 }).limit(101).maxTimeMS(5000).lean()
      : (context.demoUserStore || []).filter(user => user.createdAt && +new Date(user.createdAt) <= now
        && (!window?.$gte || +new Date(user.createdAt) >= +window.$gte)
        && (!window?.$lt || +new Date(user.createdAt) < +window.$lt))
        .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).slice(0, 101);
  }
  async function newTeamMembers(question, request) {
    if (request.user.role !== 'Admin') throw reportError('New user reports are available to admins only.', 403);
    const period = detectPeriod(normalizeHindiQuestion(question).toLowerCase()) || '7d';
    const now = Date.now();
    const includeSales = /\b(?:sales?|sold|sell|becha|bechi|bikri)\b|बिक्री|बेचा|बेची/i.test(question);
    const users = await newTeamUsers(period);
    const ids = users.slice(0, 100).map(user => String(user._id || user.id));
    let events = [];
    if (includeSales && ids.length && context.dataSource === 'mongodb') {
      events = await ActivityEvent.aggregate([{ $match: { actorId: { $in: ids }, type: 'sale_created', occurredAt: { $lte: new Date(now) } } },
        { $group: { _id: '$actorId', sales: { $sum: 1 } } }]).option({ maxTimeMS: 5000 });
    } else if (includeSales) {
      events = ids.map(id => ({ _id: id, sales: (context.demoActivityEvents || []).filter(event => String(event.actorId) === id && event.type === 'sale_created' && +new Date(event.occurredAt) <= now).length }));
    }
    const label = periodLabel[period] || 'the last ' + Number.parseInt(period, 10) + ' days';
    return formatNewTeamMembers(users.slice(0, 100), events, label, includeSales, users.length > 100);
  }
  async function newTeamProducts(plan, request) {
    if (request.user.role !== 'Admin') throw reportError('New user reports are available to admins only.', 403);
    const users = await newTeamUsers(plan.period);
    const cohort = new Map(users.slice(0, 100).map(user => [String(user._id || user.id), user.name]));
    const ids = [...cohort.keys()];
    let products = [];
    if (ids.length && context.dataSource === 'mongodb') {
      products = await ActivityEvent.aggregate([
        { $match: { type: 'sale_created', actorId: { $in: ids }, occurredAt: { $lte: new Date() } } },
        { $unwind: '$items' },
        { $group: { _id: { actor: '$actorId', sku: '$items.sku' }, name: { $first: '$items.name' }, units: { $sum: '$items.quantity' }, total: { $sum: '$items.lineTotal' } } },
        { $sort: { units: -1, '_id.actor': 1, '_id.sku': 1 } }, { $limit: 101 },
      ]).option({ maxTimeMS: 5000 });
    } else if (ids.length) {
      const groups = new Map();
      for (const event of context.demoActivityEvents || []) {
        const actor = String(event.actorId);
        if (event.type !== 'sale_created' || !cohort.has(actor) || +new Date(event.occurredAt) > Date.now()) continue;
        for (const item of event.items || []) {
          const key = JSON.stringify([actor, item.sku]);
          const row = groups.get(key) || { _id: { actor, sku: item.sku }, name: item.name, units: 0, total: 0 };
          row.units += Number(item.quantity || 0); row.total += Number(item.lineTotal || 0); groups.set(key, row);
        }
      }
      products = [...groups.values()].sort((a, b) => b.units - a.units).slice(0, 101);
    }
    const label = periodLabel[plan.period] || 'the last ' + Number.parseInt(plan.period, 10) + ' days';
    const language = answerLanguage(request.body.question);
    const sellerCount = new Set(products.map(row => row._id.actor)).size;
    const count = Math.min(products.length, 100);
    const countLabel = products.length > 100 ? count + '+' : String(count);
    const answers = language === 'hinglish' ? [`In users ki recorded sales mein ${countLabel} product entries mili hain. Details neeche hain.`, 'In naye users ki recorded sales ke products neeche hain.']
      : language === 'hi' ? [`इन उपयोगकर्ताओं की दर्ज बिक्री में ${countLabel} उत्पाद प्रविष्टियाँ मिलीं। विवरण नीचे हैं।`, 'इन नए उपयोगकर्ताओं की दर्ज बिक्री के उत्पाद नीचे हैं।']
        : [`${countLabel} product entries appear in recorded sales by ${sellerCount} new user${sellerCount === 1 ? '' : 's'}. Details are below.`, 'These products appear in the new users’ recorded sales.'];
    const fallback = 'No product lines found in the retained sales records for these new users.';
    const narrated = products.length ? await summarizeInventoryReport({ question: request.body.question, allowedAnswers: answers,
      report: { answer: answers[0], rows: [], note: `Selected accounts: ${cohort.size}. Product entries: ${products.length}. Sellers with matching products: ${sellerCount}. Only retained sales are included.` } }) : null;
    const verified = answers.includes(narrated?.answer);
    return { answer: products.length ? (verified ? narrated.answer : answers[0]) : fallback,
      rows: products.slice(0, 100).map(row => ({ label: row.name || row._id.sku || 'Unknown product',
        detail: [row._id.sku, cohort.get(row._id.actor) || 'Unknown user', money(row.total)].filter(Boolean).join(' · '),
        value: number(row.units) + (row.units === 1 ? ' unit' : ' units') })),
      note: 'Only retained sales activity for the selected new accounts is included.' + (products.length > 100 || users.length > 100 ? ' Results are limited to 100 accounts and 100 product rows.' : ''),
      newTeamPlan: plan, source: verified ? 'gemini' : 'records' };
  }
  async function teamActivity(plan, request) {
    if (request.user.role !== 'Admin') throw reportError('Team activity is available to admins only.', 403);
    const window = teamActivityWindow(plan.period, Date.now(), context.auditRetentionMs);
    const users = context.dataSource === 'mongodb'
      ? await context.User.find({}).select('name role warehouse active approved').sort({ name: 1, _id: 1 }).limit(501).maxTimeMS(5000).lean()
      : [...(context.demoUserStore || [])].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 501);
    const ids = users.slice(0, 500).map(user => String(user._id || user.id));
    let sessions = [], events = [];
    if (ids.length && context.dataSource === 'mongodb') {
      [sessions, events] = await Promise.all([
        context.UserSession.aggregate(teamSessionPipeline(ids, window)).option({ maxTimeMS: 5000 }),
        ActivityEvent.aggregate(teamEventPipeline(ids, window)).option({ maxTimeMS: 5000 }),
      ]);
    } else if (ids.length) {
      [sessions, events] = summarizeDemoTeam(context.demoUserSessions || [], context.demoActivityEvents || [], ids, window);
    }
    const label = periodLabel[plan.period] || 'the last ' + Number.parseInt(plan.period, 10) + ' days';
    return { ...formatTeamActivity(users.slice(0, 500), sessions, events, label, users.length > 500, wantsHindi(request.body.question)), plan };
  }
  async function listSalespeople(request) {
    if (request.user.role !== 'Admin') throw reportError('The team directory is available to admins.', 403);
    const users = context.dataSource === 'mongodb'
      ? await context.User.find({ role: 'Sales Person', active: true, approved: { $ne: false } }).select('name warehouse -_id').sort({ name: 1 }).limit(101).maxTimeMS(5000).lean()
      : (context.demoUserStore || []).filter(user => user.role === 'Sales Person' && user.active !== false && user.approved !== false).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 101);
    return { answer: users.length ? 'Active, approved salespeople in the team directory.' : 'No active, approved salespeople found.',
      rows: users.slice(0, 100).map(user => ({ label: user.name, detail: user.warehouse || '', value: '' })),
      note: users.length > 100 ? 'Showing the first 100 names.' : 'Includes salespeople with no recorded sales.' };
  }
  async function personReport(plan, request) {
    const user = request.user;
    if (!['Admin', 'Store Manager', 'Sales Person'].includes(user.role)
      || (user.role === 'Store Manager' && !user.warehouse)
      || (user.role === 'Sales Person' && String(user.name || '').toLowerCase() !== plan.seller.toLowerCase())) {
      throw reportError('Your role cannot access this team profile.', 403);
    }
    const filter = { name: { $regex: '^' + assistantTextRegex(plan.seller).$regex + '$', $options: 'i' },
      ...(user.role === 'Store Manager' ? { warehouse: user.warehouse } : {}),
      ...(user.role === 'Sales Person' ? { _id: user.id } : {}) };
    const users = context.dataSource === 'mongodb'
      ? await context.User.find(filter).select('name role warehouse active approved').limit(6).maxTimeMS(5000).lean()
      : (context.demoUserStore || []).filter(person => person.name?.toLowerCase() === plan.seller.toLowerCase()
        && (user.role !== 'Sales Person' || String(person._id || person.id) === String(user.id))
        && (!filter.warehouse || person.warehouse === filter.warehouse)).slice(0, 6);
    return { answer: users.length ? 'Team directory profile for ' + plan.seller + '.' : 'No matching team profile found for ' + plan.seller + '.',
      rows: users.map(person => ({ label: person.name, detail: [person.role, person.warehouse].filter(Boolean).join(' · '),
        value: person.active === false ? 'Account inactive' : person.approved === false ? 'Pending approval' : 'Active account' })),
      note: users.length > 1 ? 'Multiple matching accounts. Specify the warehouse to distinguish them.' : 'Account status does not indicate whether the person is online.' };
  }
  async function sellerHistory(plan, request, scope, period) {
    if (!plan.seller) return { answer: 'Please provide the salesperson’s name.', rows: [] };
    const match = { type: 'sale_created', ...scope,
      actorName: { $regex: '^' + assistantTextRegex(plan.seller).$regex + '$', $options: 'i' },
      ...(period ? { occurredAt: period } : {}) };
    let summary, events;
    if (context.dataSource === 'mongodb') {
      const result = await ActivityEvent.aggregate([{ $match: match }, { $facet: {
        summary: [{ $group: { _id: null, orders: { $sum: 1 }, total: { $sum: '$total' }, units: { $sum: { $sum: '$items.quantity' } } } }],
        recent: [{ $sort: { occurredAt: -1, _id: -1 } }, { $limit: 20 },
          { $project: { orderNumber: 1, occurredAt: 1, warehouse: 1, items: 1, total: 1 } }],
      } }]).option({ maxTimeMS: 5000 });
      summary = result[0]?.summary?.[0] || {};
      events = result[0]?.recent || [];
    } else {
      events = (context.demoActivityEvents || []).filter(event => event.type === 'sale_created'
        && Object.entries(scope).every(([key, value]) => event[key] === value)
        && String(event.actorName || '').toLowerCase() === plan.seller.toLowerCase()
        && (!period || +new Date(event.occurredAt) >= +period.$gte && +new Date(event.occurredAt) <= +(period.$lte || period.$lt)))
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
      summary = { orders: events.length, total: events.reduce((sum, event) => sum + Number(event.total || 0), 0),
        units: events.reduce((sum, event) => sum + (event.items || []).reduce((n, item) => n + Number(item.quantity || 0), 0), 0) };
    }
    const when = periodLabel[plan.period] || 'the last ' + Number.parseInt(plan.period, 10) + ' days';
    return { answer: summary.orders ? `${plan.seller} recorded ${number(summary.orders)} sales orders, ${number(summary.units)} units and ${money(summary.total)} for ${when}.`
      : `No sales recorded for ${plan.seller} for ${when}.`,
      rows: events.slice(0, 20).map(event => ({ label: event.orderNumber || 'Order not recorded',
        detail: [new Date(event.occurredAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
          event.warehouse, ...(event.items || []).map(item => (item.name || item.sku) + ' [' + item.sku + '] × ' + item.quantity)].filter(Boolean).join(' · '),
        value: money(event.total) })),
      note: summary.orders > 20 ? 'Showing the 20 most recent orders.' : 'Values are recorded order totals. Times are India time.' };
  }
  async function lookupStock(args, request) {
    if (!context.canInquire?.(request.user)) throw reportError('Your role cannot access inventory stock.', 403);
    const query = typeof args.query === 'string' ? args.query.trim().slice(0, 80) : '';
    const terms = productSearchQueryTerms(query);
    const warehouse = args.warehouse || 'ALL';
    if (!terms.length || !['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return { error: 'Provide a product search and valid warehouse.' };
    const filter = { active: { $ne: false }, searchTerms: { $all: terms.map(term => new RegExp('^' + term)) } };
    const products = context.dataSource === 'mongodb'
      ? await context.Product.find(filter).select('sku name brand category locations -_id').sort({ sku: 1 }).limit(21).maxTimeMS(5000).lean()
      : (context.demoProductStore || []).filter(product => {
        if (product.active === false) return false;
        const indexed = productSearchTerms(product);
        return terms.every(term => indexed.some(value => value.startsWith(term)));
      }).slice(0, 21);
    const rows = products.slice(0, 20).map(product => {
      const stock = new Map();
      for (const location of product.locations || []) {
        if (warehouse !== 'ALL' && location.warehouse !== warehouse) continue;
        stock.set(location.warehouse, (stock.get(location.warehouse) || 0) + Number(location.qty || 0) - Number(location.reserved || 0));
      }
      return { label: product.name || [product.brand, product.sku].join(' '), detail: product.sku,
        value: [...stock].map(([code, qty]) => code + ' ' + qty).join(' · ') || '0 available' };
    });
    return { answer: rows.length ? 'Matching products and available stock.' : 'No matching products found.', rows,
      note: products.length > 20 ? 'Showing the first 20 matches. Narrow your search for more.' : 'Available stock excludes reservations.' };
  }
  async function executePlan(plan, request) {
    const reply = body => ({ ...body, plan });
  if (plan.intent === 'person') return reply(await personReport(plan, request));
  if (plan.intent === 'team_activity') return await teamActivity(plan, request);
  if (plan.intent === 'packers') {
    if (!['Admin', 'Store Manager'].includes(request.user.role) || (request.user.role === 'Store Manager' && !request.user.warehouse)) {
      throw reportError('Packer reports are available to admins and store managers.', 403);
    }
    const scope = request.user.role === 'Admin' ? {} : { warehouse: request.user.warehouse };
    const period = assistantWindow(plan.period);
    let rows;
    let packerAccounts;
    if (context.dataSource === 'mongodb') {
      [rows, packerAccounts] = await Promise.all([
        ActivityEvent.aggregate(assistantPackerPipeline(scope, period)).option({ maxTimeMS: 5000 }),
        context.User.find({ role: 'Packer', ...(scope.warehouse ? { warehouse: scope.warehouse } : {}) })
          .select('name').sort({ name: 1 }).limit(51).maxTimeMS(5000).lean(),
      ]);
    } else {
      const groups = new Map();
      const events = (context.demoActivityEvents || []).filter(event => event.type === 'order_packed'
        && (!scope.warehouse || event.warehouse === scope.warehouse)
        && (!period || +new Date(event.occurredAt) >= +period.$gte && +new Date(event.occurredAt) <= +(period.$lte || period.$lt)))
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
      for (const event of events) {
        const row = groups.get(event.actorId) || { _id: event.actorId, name: event.actorName, orders: 0, units: 0,
          lastPacked: event.occurredAt, lastOrder: event.orderNumber, warehouse: event.warehouse, items: (event.items || []).slice(0, 3) };
        row.orders++;
        row.units += (event.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        groups.set(event.actorId, row);
      }
      rows = [...groups.values()].sort((a, b) => b.orders - a.orders || String(a._id).localeCompare(String(b._id))).slice(0, 51);
      packerAccounts = (context.demoUserStore || []).filter(user => user.role === 'Packer' && (!scope.warehouse || user.warehouse === scope.warehouse))
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 51);
    }
    // A truncated event ranking cannot establish that an account has zero events.
    if (rows.length < 51) {
      const recordedIds = new Set(rows.map(row => String(row._id)));
      for (const account of packerAccounts) {
        const id = String(account._id || account.id);
        if (!recordedIds.has(id)) rows.push({ _id: id, name: account.name, orders: 0, units: 0 });
      }
    }
    return reply(formatPackers(rows, plan, request.user));
  }
  if (plan.intent === 'identity') return reply({ answer: 'I’m Saraswati AI, your Inventory Assistant. I can report sales, products sold, top salespeople, demand and orders waiting for packing. Ask me a follow-up to refine a report.', rows: [] });
  if (plan.intent === 'unsupported') return reply({ answer: 'I can help with sales, products sold, top salespeople and packing. Try “Show products Vinod Sir sold in the last 3 months.”', rows: [] });
  if (plan.intent === 'sellers' && !['Admin', 'Store Manager'].includes(request.user.role)) {
    throw reportError('Salesperson rankings are available to admins and store managers.', 403);
  }
  if (plan.intent === 'sellers' && plan.product) return reply({ answer: 'Ask for overall salesperson rankings without a product filter.', rows: [] });
  if (plan.intent === 'seller_products' && request.user.role === 'Sales Person' && !request.user.id) {
    throw reportError('Your account cannot access sales records.', 403);
  }
  if (plan.seller && request.user.role === 'Sales Person' && plan.seller.toLowerCase() !== String(request.user.name || '').toLowerCase()) {
    throw reportError('You can only view your own sales.', 403);
  }
  if (plan.seller && !['Admin', 'Store Manager', 'Sales Person'].includes(request.user.role)) throw reportError('Your role cannot access this information.', 403);
  const scope = assistantScope(request.user, plan.intent);
  if (!scope) throw reportError('Your role cannot access this information.', 403);
  const period = assistantWindow(plan.period);
  if (plan.intent === 'seller_history') return reply(await sellerHistory(plan, request, scope, period));
  if (['last_sale', 'transactions'].includes(plan.intent)) {
    if (!plan.product) return reply({ answer: 'Please enter the product SKU or name to check its sale price, seller and packer.', rows: [] });
    const partMatch = isPartNumber(plan.product)
      ? { 'items.sku': { $regex: '^' + assistantTextRegex(plan.product).$regex + '$', $options: 'i' } }
      : productMatch(plan.product, 'items.');
    const filter = { type: 'sale_created', ...scope, ...(period ? { occurredAt: period } : {}), ...partMatch };
    if (plan.seller) filter.actorName = { $regex: '^' + assistantTextRegex(plan.seller).$regex + '$', $options: 'i' };
    const limit = plan.intent === 'last_sale' ? 1 : 21;
    let events, orders, packed;
    if (context.dataSource === 'mongodb') {
      events = await ActivityEvent.find(filter).select('orderId orderNumber actorName warehouse occurredAt items')
        .sort({ occurredAt: -1, _id: -1 }).limit(limit).maxTimeMS(5000).lean();
      const ids = events.map(event => event.orderId).filter(Boolean);
      const numbers = events.map(event => event.orderNumber).filter(Boolean);
      [orders, packed] = await Promise.all([
        numbers.length ? Order.find({ orderNumber: { $in: numbers } }).select('orderNumber packedBy status statusHistory').limit(limit).maxTimeMS(5000).lean() : [],
        ids.length ? ActivityEvent.find({ type: 'order_packed', orderId: { $in: ids } }).select('orderId actorName')
          .sort({ occurredAt: -1 }).limit(limit).maxTimeMS(5000).lean() : [],
      ]);
    } else {
      const matches = value => isPartNumber(plan.product) ? String(value || '').toLowerCase() === plan.product.toLowerCase()
        : String(value || '').toLowerCase().includes(plan.product.toLowerCase());
      events = (context.demoActivityEvents || []).filter(event => event.type === 'sale_created'
        && Object.entries(scope).every(([key, value]) => event[key] === value)
        && (!plan.seller || String(event.actorName).toLowerCase() === plan.seller.toLowerCase())
        && (!period || new Date(event.occurredAt) >= period.$gte && new Date(event.occurredAt) <= (period.$lte || period.$lt))
        && (event.items || []).some(item => matches(item.sku) || matches(item.name)))
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt)).slice(0, limit);
      orders = (context.demoOrders || []).filter(order => events.some(event => event.orderNumber === order.orderNumber));
      packed = (context.demoActivityEvents || []).filter(event => event.type === 'order_packed' && events.some(sale => sale.orderId === event.orderId));
    }
    return reply(formatTransactions(events, orders, packed, plan));
  }
  if (plan.intent === 'unpacked') {
    const filter = { ...scope, status: { $in: ['pending_approval', 'ready_to_pack', 'accepted', 'packing'] } };
    if (period) filter.createdAt = period;
    const match = productMatch(plan.product, 'items.');
    if (match) Object.assign(filter, match);
    let orders;
    if (context.dataSource === 'mongodb') {
      orders = await Order.find(filter).select('orderNumber warehouse status assignedName items.sku items.name items.quantity')
        .sort({ createdAt: -1 }).limit(21).maxTimeMS(5000).lean();
    } else {
      orders = context.demoOrders.filter(order => Object.entries(scope).every(([key, value]) => order[key] === value)
        && filter.status.$in.includes(order.status) && (!period || new Date(order.createdAt) >= period.$gte && new Date(order.createdAt) < (period.$lt || new Date(+period.$lte + 1)))
        && (!plan.product || (order.items || []).some(item => [item.sku, item.name].some(value => String(value || '').toLowerCase().includes(plan.product.toLowerCase())))))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 21);
    }
    return reply({ answer: orders.length ? `Orders awaiting packing or approval${period ? ` for ${periodLabel[plan.period]}` : ''}.` : 'No matching orders are waiting for packing.',
      rows: orders.slice(0, 20).map(order => {
        const items = (order.items || []).filter(item => !plan.product || [item.sku, item.name].some(value => String(value || '').toLowerCase().includes(plan.product.toLowerCase())));
        const parts = items.slice(0, 3).map(item => `${item.sku} × ${item.quantity}`).join(', ');
        return { label: order.orderNumber, detail: `${order.warehouse} · ${order.assignedName || 'Unassigned'}${parts ? ` · ${parts}` : ''}${items.length > 3 ? ` +${items.length - 3} more` : ''}`, value: order.status.replaceAll('_', ' ') };
      }),
      note: `Order-level packing status.${orders.length > 20 ? ' Showing the 20 most recent matching orders.' : ''}` });
  }
  let rows;
  // A follow-up about "these people" refers to the previous top-50 ranking.
  // Recompute that cohort within the caller's authorized scope.
  let cohortIds = null;
  if (plan.intent === 'seller_products' && plan.sellerCohort) {
    if (!['Admin', 'Store Manager'].includes(request.user.role)) {
      throw reportError('Salesperson rankings are available to admins and store managers.', 403);
    }
    if (context.dataSource === 'mongodb') {
      const ranked = await ActivityEvent.aggregate(assistantSalesPipeline({ intent: 'sellers' }, scope, period)).option({ maxTimeMS: 5000 });
      cohortIds = ranked.map(row => row._id).filter(Boolean);
    } else {
      const ranked = new Map();
      for (const event of context.demoActivityEvents || []) {
        const date = +new Date(event.occurredAt);
        if (event.type !== 'sale_created' || !event.actorId || !Object.entries(scope).every(([key, value]) => event[key] === value)
          || !Number.isFinite(date) || (period && (date < +period.$gte || (period.$lt ? date >= +period.$lt : date > +period.$lte)))) continue;
        const row = ranked.get(event.actorId) || { id: event.actorId, total: 0, orders: 0 };
        row.total += Number(event.total || 0);
        row.orders++;
        ranked.set(event.actorId, row);
      }
      cohortIds = [...ranked.values()].sort((a, b) => b.total - a.total || b.orders - a.orders || String(a.id).localeCompare(String(b.id)))
        .slice(0, 50).map(row => row.id);
    }
  }
  if (context.dataSource === 'mongodb') {
    const skus = await categorySkus(plan.product);
    const salesScope = cohortIds ? { ...scope, actorId: { $in: cohortIds } } : scope;
    rows = await ActivityEvent.aggregate(assistantSalesPipeline(plan, salesScope, period, skus)).option({ maxTimeMS: 5000 });
  } else if (plan.intent === 'seller_products') {
    const groups = new Map();
    for (const event of context.demoActivityEvents || []) {
      const date = +new Date(event.occurredAt);
      if (event.type !== 'sale_created' || !Object.entries(scope).every(([key, value]) => event[key] === value)
        || (cohortIds && !cohortIds.includes(event.actorId))
        || !Number.isFinite(date) || (period && (date < +period.$gte || (period.$lt ? date >= +period.$lt : date > +period.$lte)))
        || (plan.seller && String(event.actorName || '').toLowerCase() !== plan.seller.toLowerCase())) continue;
      for (const item of event.items || []) {
        if (plan.product && ![item.sku, item.name].some(value => String(value || '').toLowerCase().includes(plan.product.toLowerCase()))) continue;
        const seller = event.actorId || event.actorName || '';
        const key = JSON.stringify([seller, item.sku]);
        const row = groups.get(key) || { _id: { seller, sku: item.sku }, seller: event.actorName, name: item.name, units: 0, total: 0 };
        row.units += Number(item.quantity || 0);
        row.total += Number(item.lineTotal || 0);
        groups.set(key, row);
      }
    }
    rows = [...groups.values()].sort((a, b) => String(a.seller || '').localeCompare(String(b.seller || '')) || b.units - a.units || String(a._id.sku).localeCompare(String(b._id.sku))).slice(0, 101);
  } else {
    // Demo mode has no sales event database.
    rows = [];
  }
  return reply(formatSales(plan, rows, request.user));
  }
  async function executeTool(name, args, request) {
    try {
      if (name === 'list_salespeople') return await listSalespeople(request);
      if (name === 'inventory_lookup') return await lookupStock(args, request);
      if (name === 'stock_report') return await stockReport(context, request.user, args);
      if (name === 'fitment_report') {
        const sku = typeof args.sku === 'string' ? args.sku.trim() : '';
        const source = [request.body?.question, ...(Array.isArray(request.body?.history) ? request.body.history.slice(-6).map(t => t?.text) : [])].join(' ').toLowerCase();
        if (!sku || !source.includes(sku.toLowerCase())) return { error: 'Please provide the exact SKU.' };
        return await fitmentReport(context, request.user, sku);
      }
      if (name === 'system_guide') return { ...guideReport(args.topic), guide: args.topic };
      if (name === 'transaction_report') {
        const plan = validateTransactionPlan(args);
        if (!plan) return { error: 'Invalid transaction report parameters.' };
        const source = [request.body?.question, ...(Array.isArray(request.body?.history) ? request.body.history.slice(-6).map(t => t?.text) : [])].join(' ').toLowerCase();
        if (plan.query && !source.includes(plan.query.toLowerCase())) return { error: 'Please provide the exact reference or party.' };
        return { ...await assistantTransactionReport(context, request.user, plan), transactionPlan: plan };
      }
      if (name === 'party_balance_report') {
        const plan = validatePartyBalancePlan(args);
        if (!plan) return { error: 'Invalid party balance request.' };
        const source = [request.body?.question, ...(Array.isArray(request.body?.history) ? request.body.history.slice(-6).map(t => t?.text) : [])].join(' ').toLowerCase();
        if (plan.query && !source.includes(plan.query.toLowerCase())) return { error: 'Please provide the exact party name.' };
        return { ...await partyBalanceReport(context, request.user, plan, answerLanguage(request.body?.question || '')), partyBalancePlan: plan };
      }
      if (name === 'payment_report') {
        const plan = validatePaymentPlan(args);
        if (!plan) return { error: 'Invalid payment report parameters.' };
        const source = [request.body?.question, ...(Array.isArray(request.body?.history) ? request.body.history.slice(-6).map(t => t?.text) : [])].join(' ').toLowerCase();
        if (plan.query && !source.includes(plan.query.toLowerCase())) return { error: 'Please provide the exact buyer or reference.' };
        return { ...await paymentReport(context, request.user, plan), paymentPlan: plan };
      }
      if (name === 'business_records') {
        const plan = validateBusinessArgs(args);
        if (!plan) return { error: 'Invalid business report parameters.' };
        const source = [request.body?.question, ...(Array.isArray(request.body?.history) ? request.body.history.slice(-6).map(t => t?.text) : [])].join(' ').toLowerCase();
        if (plan.query && !source.includes(plan.query.toLowerCase())) return { error: 'Please provide the exact buyer, supplier, SKU or order reference.' };
        return { ...await businessReport(context, request.user, plan), businessPlan: plan };
      }
      if (name !== 'inventory_report') return { error: 'Unknown report tool.' };
      const plan = validateAgentReport(args);
      if (!plan) return { error: 'Invalid report parameters.' };
      return await executePlan(plan, request);
    } catch (error) {
      if (error.assistantStatus || error.assistantCategoryTooBroad) return { error: error.message };
      if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') return { error: 'Report timed out. Try a shorter date range.' };
      throw error;
    }
  }
  app.post('/api/inventory-assistant', requireAuth, limit, async (request, response, next) => {
    try {
      response.set('Cache-Control', 'private, no-store');
      const question = typeof request.body?.question === 'string' ? request.body.question.trim() : '';
      if (!question || question.length > 300) return response.status(400).json({ error: 'Enter a question of up to 300 characters.' });
      const requestedDays = requestedDayCount(normalizeHindiQuestion(question));
      if (requestedDays !== null && (!Number.isSafeInteger(requestedDays) || requestedDays < 1 || requestedDays > 3650)) {
        return response.json({ answer: 'Please specify a day range between 1 and 3650 days.', rows: [], source: 'records' });
      }
      const previousNewTeam = validateNewTeamPlan(request.body?.previousNewTeam);
      const newTeamQuestion = isNewTeamMemberQuestion(question);
      if (isNewTeamProductFollowup(question) && (newTeamQuestion || previousNewTeam)) {
        const plan = newTeamQuestion ? validateNewTeamPlan({ period: detectPeriod(normalizeHindiQuestion(question).toLowerCase()) || '7d' }) : previousNewTeam;
        return response.json(await newTeamProducts(plan, request));
      }
      if (newTeamQuestion) {
        const report = await newTeamMembers(question, request);
        const period = detectPeriod(normalizeHindiQuestion(question).toLowerCase()) || '7d';
        const label = periodLabel[period] || 'the last ' + Number.parseInt(period, 10) + ' days';
        const allowedAnswers = newTeamAnswerOptions(report, answerLanguage(question), label);
        // Gemini may select a phrasing. Only server-generated, verified facts can be displayed.
        const narrated = await summarizeInventoryReport({ question, allowedAnswers,
          report: { answer: allowedAnswers[0], note: report.note, rows: [] } });
        const verified = allowedAnswers.includes(narrated.answer);
        return response.json({ ...report, answer: verified ? narrated.answer : allowedAnswers[0], source: verified ? 'gemini' : 'records', newTeamPlan: { period } });
      }
      const supplied = request.body?.previous;
      const previous = supplied && typeof supplied === 'object' ? validateAssistantPlan(supplied, [supplied.product || '', supplied.seller || ''].join(' ')) : null;
      const previousBusiness = validateBusinessArgs(request.body?.previousBusiness);
      const previousPayment = validatePaymentPlan(request.body?.previousPayment);
      const business = localBusinessPlan(question, previousBusiness);
      const localQuestion = normalizeHindiQuestion(question);
      const direct = validateAssistantPlan(localAssistantPlan(localQuestion, previous), localQuestion, previous);
      const history = Array.isArray(request.body?.history) ? request.body.history : [];
      const partyCorrection = /\b(?:nahi|nahin|no|actually)\b.*party|नहीं.*पार्टी|^(?:party ki baat|पार्टी की बात)/i.test(question);
      const lastUserQuestion = history.findLast(turn => turn?.role === 'user' && typeof turn.text === 'string')?.text || '';
      const previousParty = validatePartyBalancePlan(request.body?.previousPartyBalance);
      const correctionQuery = partyCorrection ? previousParty?.query || previousPayment?.query || explicitPartyQuery(lastUserQuestion) : '';
      if (partyCorrection && !correctionQuery) return response.json({ answer: answerLanguage(question) === 'en'
        ? 'Which party should I check, and do you want the amount owed or a payment history?'
        : 'Kaunsi party ka balance dekhna hai? Party ka naam bataiye.', rows: [], source: 'records' });
      if (/\bparty\b.*\bpayment\b|\bpayment\b.*\bparty\b|पार्टी.*(?:पेमेंट|भुगतान)/i.test(question)
        && !explicitPartyQuery(question) && !/\b(?:all|each|who|which|kis|kaun|sab|sabhi|pending|received|paid|due|owe|deni|dena|leni|lena)\b|किस|कौन|सभी|बकाया|देनी|लेनी/i.test(question))
        return response.json({ answer: 'Which party and which details do you need? Please specify the name and whether you mean the balance or recorded payments.', rows: [], source: 'records' });
      if (/^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,60}\s+(?:(?:ka|ki)\s+)?(?:payment|पेमेंट|भुगतान)[?\s]*$/iu.test(question))
        return response.json({ answer: 'Do you mean the amount due, or payments already recorded? Please specify the party and direction.', rows: [], source: 'records' });
      const correctedPlan = correctionQuery ? { side: 'all', warehouse: previousParty?.warehouse || 'ALL', query: correctionQuery } : null;
      const sendFocusedReport = async (report, extra) => {
        // Gemini receives only the authorized, already filtered report.
        const narrated = await summarizeInventoryReport({ question, report, history });
        return response.json({ ...report, ...extra, ...(verifiedFinanceNarration(report, narrated, extra.partyBalancePlan || extra.partyPaymentPlan) || { source: 'records' }) });
      };
      const previousPartyPayment = request.body?.previousPartyPayment;
      const paymentFollowup = isLanguageFollowup(question) && previousPartyPayment
        && typeof previousPartyPayment.query === 'string' && previousPartyPayment.query.length > 0 && previousPartyPayment.query.length <= 80
        && ['in', 'out'].includes(previousPartyPayment.direction)
        && validatePaymentPlan({ mode: 'received', ...previousPartyPayment });
      if (isOutgoingPaymentHistory(question) || paymentFollowup) {
        const query = paymentFollowup ? previousPartyPayment.query : explicitPartyQuery(question);
        if (!query) return response.json({ answer: 'Which party’s outgoing payments should I check? Please provide the party name.', rows: [], source: 'records' });
        const paymentPlan = localPaymentPlan(question);
        const period = paymentFollowup ? previousPartyPayment.period : paymentPlan?.period || 'all';
        const warehouse = paymentFollowup ? previousPartyPayment.warehouse : paymentPlan?.warehouse || 'ALL';
        const direction = paymentFollowup ? previousPartyPayment.direction : 'out';
        const report = await partyRecordedPayments(context, request.user, query, period, answerLanguage(question), warehouse, direction);
        if (report.error) return response.status(403).json({ error: report.error });
        return sendFocusedReport(report, { partyPaymentPlan: { query, period, warehouse, direction } });
      }
      const localParty = correctedPlan || localPartyBalancePlan(question, previousParty);
      const localPayment = localPaymentPlan(question, previousPayment);
      // Ask Gemini to interpret unfamiliar financial phrasing before any broad report runs.
      const interpretation = !localParty && !localPayment && !isMultiReportQuestion(question)
        ? await classifyFinanceQuestion({ question }) : null;
      const namedInterpretation = interpretation?.query && !/^(?:all|any|who|which|party|parties|payment|we|us)$/i.test(interpretation.query);
      const explicitlyAll = /\b(?:all parties|which parties|who owes|whom do we owe|sabhi parties|sab parties)\b|सभी पार्ट|किस पार्टी/.test(question.toLowerCase());
      const interpretedParty = interpretation?.kind === 'balance' && !/how (?:do|to|can)|kaise|कैसे|link|razorpay/i.test(question)
        && (namedInterpretation || (!interpretation.query && explicitlyAll))
        ? validatePartyBalancePlan({ side: interpretation.side, query: explicitPartyQuery(question) || interpretation.query,
          warehouse: question.toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1] || 'ALL' }) : null;
      let agent;
      if (isMultiReportQuestion(question)) {
        agent = await runInventoryAgent({ question, history: request.body?.history, executeTool: (name, args) => executeTool(name, args, request) });
      }
      const combined = agent && !agent.unavailable && agent.reports.filter(report => !report.error).length >= 2;
      if (!combined) {
        const partyBalance = localParty || interpretedParty;
        if (partyBalance && context.dataSource !== 'demo') {
          if (!partyBalance.query && /\b(?:deni|dena|chukani)\b|देनी|देना/.test(question.toLowerCase())
            && !/\b(?:all|each|which|who|whom|kis|kaun|sab|sabhi)\b|किस|कौन|सभी/.test(question.toLowerCase()))
            return response.json({ answer: 'Which party should I check? Please share the party name.', rows: [], source: 'records' });
          const report = await partyBalanceReport(context, request.user, partyBalance, answerLanguage(question));
          if (report.error) return response.status(403).json({ error: report.error });
          return sendFocusedReport(report, { partyBalancePlan: partyBalance });
        }
        const guide = localGuideTopic(question);
        if (guide) {
          const report = localizeBusinessReport(guideReport(guide), answerLanguage(question), guide);
          const narrated = await summarizeInventoryReport({ question, report, history });
          return response.json({ ...report, ...(narrated.unavailable ? { source: 'records' } : narrated) });
        }
        const previousTransactions = validateTransactionPlan(request.body?.previousTransactions);
        const transaction = localTransactionPlan(question, previousTransactions);
        if (transaction) {
          const report = await assistantTransactionReport(context, request.user, transaction);
          if (report.error) return response.status(403).json({ error: report.error });
          const narrated = await summarizeInventoryReport({ question, report, history: request.body?.history });
          return response.json({ ...localizeTransactionReport(report, answerLanguage(question)), transactionPlan: transaction,
            ...(narrated.unavailable ? { source: 'records' } : narrated) });
        }
        const payment = localPayment;
        if (payment) {
          if (payment.mode === 'received' && payment.query && explicitPartyQuery(question)
            && context.dataSource === 'mongodb' && ['Admin', 'Store Manager'].includes(request.user?.role)) {
            const partyReport = await partyRecordedPayments(context, request.user, payment.query, payment.period, answerLanguage(question), payment.warehouse, 'in');
            if (partyReport.error) return response.status(403).json({ error: partyReport.error });
            if (!partyReport.unmatched) return sendFocusedReport(partyReport, { partyPaymentPlan: { query: payment.query, period: payment.period, warehouse: payment.warehouse, direction: 'in' }, paymentPlan: payment });
          }
          const report = await paymentReport(context, request.user, payment);
          if (report.error) return response.status(403).json({ error: report.error });
          return sendFocusedReport(localizePaymentReport(report, payment, answerLanguage(question)), { paymentPlan: payment });
        }
        const stockLookup = localStockLookup(question, request.body?.previousStock);
        if (stockLookup) {
          const report = await lookupStock(stockLookup, request);
          const language = answerLanguage(question);
          if (language !== 'en') {
            report.answer = report.rows.length
              ? (language === 'hi' ? 'मिलते हुए उत्पादों का उपलब्ध स्टॉक नीचे है।' : 'Matching products ka available stock neeche hai.')
              : (language === 'hi' ? 'कोई मिलता हुआ उत्पाद नहीं मिला।' : 'Matching product nahi mila.');
            report.note = language === 'hi' ? 'उपलब्ध स्टॉक में आरक्षित मात्रा शामिल नहीं है।' : 'Available stock mein reserved quantity shamil nahi hai.';
          }
          const narrated = await summarizeInventoryReport({ question, report, history: request.body?.history });
          return response.json({ ...report, stockPlan: stockLookup, ...(narrated.unavailable ? { source: 'records' } : narrated) });
        }
        if (previousBusiness && business?.area && (isLanguageFollowup(question) || /^(?:and|what about|how about|aur|uska|uski)\b/i.test(question))) {
          const report = await businessReport(context, request.user, business);
          if (report.error) return response.status(403).json({ error: report.error });
          const narrated = await summarizeInventoryReport({ question, report, history: request.body?.history });
          return response.json({ ...localizeBusinessReport(report, answerLanguage(question)), businessPlan: business,
            ...(narrated.unavailable ? { source: 'records' } : narrated) });
        }
        const directory = /\b(salespeople|salespersons?|sales persons?|sales reps?|sales representatives?)\b/i.test(question)
          && /\b(names?|list|directory|all|who are)\b/i.test(question) && !/\b(highest|top|most|sales this|sales last|sold|sell|becha)\b/i.test(question);
        if (directory) return response.json({ ...await listSalespeople(request), source: 'local' });
        // Resolve explicit names and transaction questions against authorized records first.
        if (!business && direct && (['identity', 'team_activity', 'packers', 'person', 'seller_history', 'sellers', 'seller_products'].includes(direct.intent)
          || (direct.intent === 'sales' && requestedDays !== null && direct.period === requestedDays + 'd')
          || (direct.intent === 'items' && direct.seller && !direct.product)
          || (['last_sale', 'transactions'].includes(direct.intent) && direct.product)
          || (previous && isLanguageFollowup(question)))) {
          const report = await executePlan(direct, request);
          if (['seller_products', 'sellers'].includes(direct.intent)) {
            const localized = localizedReport(report, direct, question);
            const narrated = await summarizeInventoryReport({ question, report: localized, allowedAnswers: [localized.answer] });
            return response.json({ ...localized, source: narrated.answer === localized.answer ? 'gemini' : 'records' });
          }
          // Session details remain on the server.
          if (direct.intent === 'team_activity') return response.json({ ...report, source: 'records' });
          if (direct.intent === 'sales' && requestedDays !== null) {
            const localized = localizedReport(report, direct, question);
            // The requested window and totals come from the server. Allow only
            // the verified wording so a model cannot substitute all history.
            const narrated = await summarizeInventoryReport({ question, report: localized, allowedAnswers: [localized.answer] });
            const verified = narrated.answer === localized.answer;
            return response.json({ ...localized, source: verified ? 'gemini' : 'records' });
          }
          const narrated = await summarizeInventoryReport({ question, report, history: request.body?.history });
          return response.json({ ...localizedReport(report, direct, question),
            ...(narrated.unavailable ? { source: 'records' } : narrated) });
        }
      }
      agent ||= await runInventoryAgent({ question, history: request.body?.history, executeTool: (name, args) => executeTool(name, args, request) });
      if (!agent.unavailable) {
        const reports = agent.reports.filter(report => !report.error);
        const denied = agent.reports.find(report => report.error);
        if (denied && !reports.length) return response.status(403).json({ error: denied.error });
        const answer = cleanAgentAnswer(agent.answer);
        const displayReports = reports.map(report => wantsHindi(question) && report.plan && report.plan.intent !== 'team_activity'
          ? hindiReport(report, report.plan) : report);
        return response.json({ answer, rows: displayReports.length === 1 ? displayReports[0].rows || [] : [],
          ...(displayReports.length > 1 ? { reports: displayReports.map(({ answer, rows, note }) => ({ answer, rows, note })) } : {}),
          ...(displayReports.length === 1 ? { note: displayReports[0].note } : {}), plan: reports.findLast(report => report.plan)?.plan,
          businessPlan: reports.findLast(report => report.businessPlan)?.businessPlan,
          transactionPlan: reports.findLast(report => report.transactionPlan)?.transactionPlan,
          paymentPlan: reports.findLast(report => report.paymentPlan)?.paymentPlan,
          partyBalancePlan: reports.findLast(report => report.partyBalancePlan)?.partyBalancePlan, source: agent.source || 'gemini' });
      }
      if (agent.reports?.length) {
        const report = agent.reports.find(item => !item.error);
        if (report) return response.json({ ...(report.partyBalancePlan ? report : report.transactionPlan ? localizeTransactionReport(report, answerLanguage(question))
          : report.paymentPlan ? localizePaymentReport(report, report.paymentPlan, answerLanguage(question))
          : report.plan ? localizedReport(report, report.plan, question)
          : localizeBusinessReport(report, answerLanguage(question), report.guide)), source: 'local' });
        if (agent.reports[0]?.error) return response.status(403).json({ error: agent.reports[0].error });
      }
      if (business?.guide) return response.json({ ...localizeBusinessReport(guideReport(business.guide), answerLanguage(question), business.guide), source: 'records' });
      if (business) {
        const report = await businessReport(context, request.user, business);
        if (report.error) return response.status(403).json({ error: report.error });
        return response.json({ ...localizeBusinessReport(report, answerLanguage(question)), businessPlan: business, source: 'records' });
      }
      if (/fitment|vehicle application|फिटमेंट/i.test(question)) {
        const sku = question.match(/\b(?=[a-z0-9./-]*\d)(?=[a-z0-9./-]*[a-z])[a-z0-9]+(?:[-./][a-z0-9]+)+\b/i)?.[0]
          || question.match(/\b(?:sku)\s*[:#]?\s*([a-z0-9./-]*\d[a-z0-9./-]*)/i)?.[1];
        if (sku) {
          const report = await fitmentReport(context, request.user, sku);
          return response.status(report.error ? 403 : 200).json({ ...report, source: 'records' });
        }
      }
      const stock = localStockPlan(question);
      if (stock) {
        const report = await stockReport(context, request.user, stock);
        if (report.error) return response.status(403).json({ error: report.error });
        return response.json({ ...localizeBusinessReport(report, answerLanguage(question)), source: 'records' });
      }
      const plan = validateAssistantPlan(localAssistantPlan(localQuestion, previous), localQuestion, previous);
      if (!plan || plan.intent === 'unsupported') return response.json({ answer: wantsHindi(question)
        ? 'आप किसकी बिक्री, किस उत्पाद या किस अवधि की जानकारी चाहते हैं? कृपया थोड़ा स्पष्ट करें।'
        : 'Which person, product or period would you like to check? Please add a little detail.', rows: [], source: 'records' });
      const report = await executePlan(plan, request);
      return response.json({ ...localizedReport(report, plan, question), source: 'records' });
    } catch (error) {
      if (error.assistantStatus) return response.status(error.assistantStatus).json({ error: error.message });
      if (error.assistantCategoryTooBroad) return response.status(400).json({ error: error.message });
      if (error?.code === 50 || error?.codeName === 'MaxTimeMSExpired') return response.status(503).json({ error: 'This report took too long. Try a shorter date range.' });
      return next(error);
    }
  });
}
