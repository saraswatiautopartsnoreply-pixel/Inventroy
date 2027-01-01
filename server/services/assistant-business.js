import { hasManagerPermission } from '../../shared/manager-permissions.js';
import { assistantWindow, isAssistantPeriod, isLanguageFollowup } from './inventory-assistant.js';
import { creditBalance, creditScope, indiaDate } from './credit-buyers.js';
import { groupCreditOrders, loadCreditOrderMetadata } from './checkout-credit.js';
import { purchaseScope, purchaseSettlement } from './purchase-entries.js';
import { LocalFitment } from '../models/LocalFitment.js';
import { findCompactFitments } from './compact-fitments.js';
import { extraGuides, extraGuidesHi, extraGuidesHinglish } from './assistant-knowledge.js';

const money = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n || 0));
const clean = value => String(value || '').trim().toLowerCase();
const within = (date, window) => !window || (date && +new Date(date) >= +window.$gte && +new Date(date) < +(window.$lt || new Date(+window.$lte + 1)));
const matches = (values, query) => !query || values.some(value => clean(value).includes(clean(query)))
  || (query.replace(/\D/g, '').length >= 10 && values.some(value => String(value || '').replace(/\D/g, '').includes(query.replace(/\D/g, ''))));
const orderScope = user => user?.role === 'Admin' ? {} : user?.role === 'Store Manager' && user.warehouse ? { warehouse: user.warehouse }
  : user?.role === 'Sales Person' && user.id ? { createdById: user.id }
  : user?.role === 'Packer' && user.id && user.warehouse ? { assignedTo: user.id, warehouse: user.warehouse } : null;
const scoped = (entry, scope) => Object.entries(scope).every(([key, value]) => String(entry[key]) === String(value));
const escape = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const statuses = {
  credit: ['all', 'outstanding', 'overdue', 'paid'],
  purchases: ['all', 'pending', 'received', 'direct_sent', 'rejected', 'outstanding', 'overdue', 'paid'],
  orders: ['all', 'pending_approval', 'ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed', 'cancelled', 'rejected'],
};

export function validateBusinessArgs(args) {
  if (!args || !Object.hasOwn(statuses, args.area) || !statuses[args.area].includes(args.status)
    || !isAssistantPeriod(args.period)
    || !['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(args.warehouse) || !['supplier', 'customer', 'both'].includes(args.side)
    || typeof args.query !== 'string' || args.query.length > 80) return null;
  return { ...args, query: args.query.trim() };
}

export async function businessReport(context, user, input) {
  const args = validateBusinessArgs(input);
  if (!args) return { error: 'Invalid business report parameters.' };
  const { area, status, query, warehouse, side } = args;
  if ((area === 'credit' && !hasManagerPermission(user, 'creditBuyers')) || (area === 'purchases' && !hasManagerPermission(user, 'purchases')))
    return { error: 'This report is disabled by your administrator.' };
  const scope = area === 'credit' ? creditScope(user) : area === 'purchases' ? purchaseScope(user) : orderScope(user);
  if (!scope || (warehouse !== 'ALL' && scope.warehouse && scope.warehouse !== warehouse)) return { error: 'Your role cannot access this report or warehouse.' };
  const effective = { ...scope, ...(warehouse !== 'ALL' ? { warehouse } : {}) };
  const window = assistantWindow(args.period);
  const today = indiaDate();
  let entries;
  if (area === 'credit') {
    entries = await loadCreditOrderMetadata(context, effective);
    const groups = groupCreditOrders(entries).filter(group => group.orders.some(order =>
      within(order.createdAt, window) && matches([order.customer?.name, order.customer?.phone, order.customer?.gstin, order.orderNumber, order.invoiceNumber], query)));
    const rows = groups.map(group => {
      const due = group.orders.reduce((sum, order) => sum + creditBalance(order), 0);
      const overdue = group.orders.filter(order => creditBalance(order) > 0 && order.creditDueDate && order.creditDueDate < today).length;
      return { name: group.name, due, overdue, count: group.orders.length };
    }).filter(row => status === 'all' || (status === 'paid' ? row.due === 0 : status === 'overdue' ? row.overdue > 0 : row.due > 0))
      .sort((a, b) => b.due - a.due);
    const due = rows.reduce((sum, row) => sum + row.due, 0);
    return { answer: `Credit buyers: ${rows.length} matching buyers, ${money(due)} outstanding.`,
      rows: rows.slice(0, 20).map(row => ({ label: row.name, value: money(row.due), detail: `${row.count} credit sales · ${row.overdue} overdue` })),
      note: 'Balances reflect current recorded payments on matching buyers’ credit sales.' + (rows.length > 20 ? ' Showing the top 20 by balance.' : '') };
  }
  const model = area === 'purchases' ? context.PurchaseEntry : context.Order;
  if (context.dataSource === 'mongodb') {
    const fields = area === 'purchases' ? ['number', 'supplier', 'customer', 'sku', 'items.sku', 'items.name']
      : ['orderNumber', 'invoiceNumber', 'customer.name', 'customer.phone', 'items.sku', 'items.name'];
    const filter = { ...effective, ...(window ? { createdAt: window } : {}),
      ...(query ? { $or: fields.map(field => ({ [field]: { $regex: escape(query), $options: 'i' } })) } : {}) };
    entries = await model.find(filter).sort({ createdAt: -1 }).limit(5001).maxTimeMS(5000).lean();
  } else {
    entries = (area === 'purchases' ? context.demoPurchases || [] : context.demoOrders || [])
      .filter(entry => scoped(entry, effective) && within(entry.createdAt, window));
  }
  if (entries.length > 5000) return { error: 'Too many records. Specify a shorter period, warehouse or buyer.' };
  if (area === 'purchases') {
    const rows = [];
    let supplierDue = 0, customerDue = 0;
    for (const entry of entries) {
      if (!matches([entry.number, entry.supplier, entry.customer, entry.sku, ...(entry.items || []).flatMap(item => [item.sku, item.name])], query)) continue;
      const settlement = purchaseSettlement(entry);
      const booked = ['received', 'direct_sent'].includes(entry.status);
      const selected = side === 'both' ? Object.values(settlement) : [settlement[side]];
      const overdue = (part, key) => part?.duePaise > 0 && entry[key + 'DueDate'] && entry[key + 'DueDate'] < today;
      if (!booked && ['outstanding', 'overdue', 'paid'].includes(status)) continue;
      if (status === 'outstanding' && !selected.some(part => part?.duePaise > 0)) continue;
      if (status === 'paid' && !selected.every(part => part?.status === 'paid')) continue;
      if (status === 'overdue' && !(side !== 'customer' && overdue(settlement.supplier, 'supplier') || side !== 'supplier' && overdue(settlement.customer, 'customer'))) continue;
      if (!['all', 'outstanding', 'paid', 'overdue'].includes(status) && entry.status !== status) continue;
      if (booked) { supplierDue += settlement.supplier.duePaise || 0; customerDue += settlement.customer.duePaise || 0; }
      rows.push({ label: entry.number, value: entry.status.replaceAll('_', ' '), detail: [entry.supplier, entry.customer, entry.warehouse,
        booked && side !== 'customer' ? 'Supplier due ' + money(settlement.supplier.duePaise / 100) : '',
        booked && side !== 'supplier' && settlement.customer.duePaise != null ? 'Customer due ' + money(settlement.customer.duePaise / 100) : ''].filter(Boolean).join(' · ') });
    }
    return { answer: `Purchases: ${rows.length} matching entries. ` + [side !== 'customer' ? `Supplier due ${money(supplierDue / 100)}.` : '', side !== 'supplier' ? `Customer due ${money(customerDue / 100)}.` : ''].filter(Boolean).join(' '),
      rows: rows.slice(0, 20), note: 'Only confirmed purchases contribute to balances. Supplier and customer payments are tracked independently.' + (rows.length > 20 ? ' Showing 20 most recent entries.' : '') };
  }
  const rows = entries.filter(entry => (status === 'all' || entry.status === status) && matches([entry.orderNumber, entry.invoiceNumber,
    entry.customer?.name, entry.customer?.phone, ...(entry.items || []).flatMap(item => [item.sku, item.name])], query));
  return { answer: `${rows.length} matching orders.`, rows: rows.slice(0, 20).map(entry => ({ label: entry.orderNumber,
    value: entry.status.replaceAll('_', ' '), detail: [entry.customer?.name, entry.warehouse, money(entry.total),
      'Payment ' + (entry.paymentStatus || 'not recorded'), ...(entry.items || []).slice(0, 3).map(item => `${item.sku} × ${item.quantity}`)].filter(Boolean).join(' · ') })),
    note: rows.length > 20 ? 'Showing the 20 most recent orders.' : 'Order status is taken from recorded sales.' };
}

export const systemGuides = {
  ...extraGuides,
  credit: 'Choose Credit / pay later at checkout. When a name, phone or GSTIN matches an outstanding buyer, select Use this buyer to link the sale. Credit Buyer groups orders and shows combined dues. Record payments against the individual sale. Razorpay payments change the balance after verification.',
  purchases: 'Purchase records supplier costs and warehouse receipts. Search inventory to fill product details, enter quantities and costs, and set supplier payment terms. A manager confirms receipt or rejects the entry. Record customer sales separately through Sell. Older direct-delivery entries retain their recorded details.',
  checkout: 'Use New sale / cart or the top cart button. Select the warehouse, customer, products, quantities, prices and GST. Choose a payment method. Salespeople submit for manager approval. Managers assign an approved packer.',
  packing: 'Open Packing to see assigned orders. The packer accepts the order, starts packing and marks it packed. Authorized managers can advance shipping and completion.',
  inventory: 'Search Inventory by SKU, OE, brand or product name. Warehouse availability excludes reserved stock. Use Purchase to receive new stock or record direct delivery. Local Fitment and VIN Decoder help check vehicle applications.',
  payments: 'Credit Buyer tracks unpaid sales and individual payments. Payment Links creates Razorpay links. Creating a link does not mark a payment received. Razorpay verification updates the balance.',
  reports: 'Reports and Sales history show recorded sales. Use the assistant for sales, demand, stock, packing, credit and purchase summaries. Access follows your role and warehouse.',
  fitment: 'Use Local Fitment to search recorded vehicle applications by SKU or vehicle details. AI fitment research checks individual OE numbers. Verify the exact part and vehicle application before confirming fitment.',
  website: 'WooCommerce connects website products and orders to the inventory workflow. Use the WooCommerce menu to review the available website tools. Access depends on your role and system configuration.',
  team: 'Admins can use Team to review accounts and roles and Activity to inspect recorded sessions and actions. Account status and current online status are different.',
  settings: 'System settings contains administrative configuration. Available settings depend on your role. Ask an admin to review settings you cannot access.',
  system: 'Saraswati Inventory includes Inventory, Local Fitment, VIN Decoder, Purchase, Orders, Packing, Sales history, Credit Buyer, Payment Links, Reports, Team and System settings. Available actions depend on your role. The assistant reads authorized records and cannot change them.',
};

export function localBusinessPlan(question, previous = null) {
  const q = String(question || '').toLowerCase();
  if (previous && isLanguageFollowup(question)) return previous;
  if (previous && /^(?:and|what about|how about|aur|uska|uski)\b/.test(q)
    && !/sales|purchase|supplier|credit|orders?|stock|खरीद|बिक्री|उधार/.test(q)) {
    const days = q.match(/\b(7|30|60|90|120|150|180|210)\s*(?:days?|din)\b/);
    const months = q.match(/\b([1-7])\s*(?:months?|mahine)\b/);
    const duration = days ? Number(days[1]) : months ? Number(months[1]) * 30 : 0;
    const period = /yesterday|kal/.test(q) ? 'yesterday' : /today|aaj/.test(q) ? 'today' : /week/.test(q) ? '7d'
      : [30, 60, 90, 120, 150, 180, 210].includes(duration) ? `${duration}d` : '';
    const status = /overdue/.test(q) ? 'overdue' : /outstanding|unpaid|due|baki|baaki/.test(q) ? 'outstanding' : '';
    if (period || (status && statuses[previous.area].includes(status))) return { ...previous, ...(period ? { period } : {}),
      ...(status && statuses[previous.area].includes(status) ? { status } : {}) };
  }
  const topic = /fitment|vin decoder|vehicle fit|फिटमेंट/.test(q) ? 'fitment'
    : /woocommerce|website|web site/.test(q) ? 'website'
    : /\bteam\b|\bactivity\b|\busers?\b/.test(q) ? 'team'
    : /system settings|configuration/.test(q) ? 'settings'
    : /credit|pay.?later|udhaar|उधार|क्रेडिट/.test(q) ? 'credit'
    : /purchas|supplier|vendor|खरीद|सप्लायर/.test(q) ? 'purchases'
    : /razorpay|payment link|भुगतान लिंक/.test(q) ? 'payments'
    : /checkout|new sale|चेकआउट/.test(q) ? 'checkout'
    : /packing|packer|पैकिंग/.test(q) ? 'packing'
    : /inventory|stock|स्टॉक/.test(q) ? 'inventory' : '';
  if (topic && /how (?:do|to|does)|how can|kaise|kaisa|कैसे|किस तरह|where (?:is|can)|steps|guide|what is (?:credit|purchase|razorpay|fitment|woocommerce)/.test(q)) return { guide: topic };
  if (['fitment', 'website', 'team', 'settings'].includes(topic)) return null;
  const buyerBalance = /\b(?:owe|owes|owed|owing|outstanding|unpaid|balance|due|baki|baaki)\b|बकाया|बाकी/i.test(q)
    && /\b(?:buyers?|customers?|credit|owe|owes|owed|owing|balance)\b|ग्राहक|उधार|क्रेडिट|\b(?:ka|ki|ke)\s+(?:due|baki|baaki)\b|(?:का|की|के)\s+(?:बकाया|बाकी)/i.test(q);
  let area = topic === 'purchases' ? 'purchases' : topic === 'credit' || buyerBalance ? 'credit' : '';
  if (!area && /\b(orders?|ऑर्डर)\b/i.test(q) && /status|order no|order number|ऑर्डर.*स्थिति/.test(q)) area = 'orders';
  if (!area) return null;
  const status = /overdue|late|expired|समय.*पार|तारीख.*निकल/.test(q) ? 'overdue'
    : /outstanding|unpaid|due|\bowes?\b|\bowed\b|\bowing\b|\bbalance\b|baki|baaki|बाकी|बकाया|पैसे/.test(q) ? 'outstanding'
    : /pending|approval|लंबित|मंजूरी/.test(q) ? 'pending' : /paid|भुगतान हो/.test(q) ? 'paid' : 'all';
  const validStatus = statuses[area].includes(status) ? status : area === 'orders' && status === 'pending' ? 'pending_approval' : 'all';
  const days = q.match(/\b(\d+)\s*(?:days?|din)\b|(\d+)\s*दिन/);
  const months = q.match(/\b(\d+)\s*(?:months?|mahine)\b|(\d+)\s*महीन/);
  const duration = days ? Number(days[1] || days[2]) : months ? Number(months[1] || months[2]) * 30 : 0;
  const period = /yesterday|कल/.test(q) ? 'yesterday' : /today|आज|aaj/.test(q) ? 'today'
    : isAssistantPeriod(duration + 'd') ? `${duration}d` : /week|hafte/.test(q) ? '7d' : 'all';
  const warehouse = String(question).toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1] || 'ALL';
  const name = (area === 'credit' && question.match(/\b(?:does|did)\s+([\p{L}][\p{L}\p{M} .'-]{1,60}?)\s+(?:owe|owed|still owe)\b/iu)?.[1])
    || question.match(/\b(?:for|of)\s+([\p{L}][\p{L}\p{M} .'-]{1,60}?)(?=\s+(?:today|yesterday|last|in|please)\b|[?.,]|$)/iu)?.[1]
    || question.match(/^(?:mujhe\s+)?([\p{L}][\p{L}\p{M} .'-]{1,60}?)\s+(?:ka|ki|ke|को|का|की|के)\s+(?:kitna|kitne|due|baki|baaki|कितना|कितने|बकाया|बाकी)/iu)?.[1]
    || question.match(/\b(?:SO|INV|PUR)-[a-z0-9-]+\b/i)?.[0] || '';
  const genericName = /^(?:(?:all|everyone|last|today|yesterday|this|the|mujhe|sabhi|sab|credit|buyers?|customers?|purchases?|suppliers?|orders?|ka|ki|ke)\s*)+$/i.test(name);
  return { area, status: validStatus, query: genericName ? '' : name.trim().slice(0, 80), period, warehouse,
    side: /supplier|vendor|सप्लायर/.test(q) ? 'supplier' : /customer|buyer|ग्राहक/.test(q) && area === 'purchases' ? 'customer' : 'both' };
}

export function guideReport(topic) {
  return Object.hasOwn(systemGuides, topic) ? { answer: systemGuides[topic], rows: [] } : { error: 'Choose a supported workflow.' };
}

export function localStockPlan(question) {
  const q = String(question || '').toLowerCase();
  if (!/stock|स्टॉक/.test(q) || !/low|out of|out-of|zero|no stock|kam|khatam|कम|खत्म/.test(q)) return null;
  const warehouse = String(question).toUpperCase().match(/\b(KG|SPB|BG|PB)\b/)?.[1] || 'ALL';
  return { status: /out of|out-of|zero|no stock|khatam|खत्म/.test(q) ? 'out' : 'low', warehouse };
}

export async function fitmentReport(context, user, sku) {
  if (!context.canInquire?.(user)) return { error: 'Your role cannot access fitment records.' };
  if (typeof sku !== 'string' || !sku.trim() || sku.length > 80) return { error: 'Provide an exact SKU.' };
  if (context.dataSource !== 'mongodb') return { error: 'Local fitments require MongoDB.' };
  const result = await findCompactFitments(LocalFitment, sku.trim().toUpperCase());
  return { answer: `${result.total} recorded vehicle applications for ${result.sku}.`,
    rows: result.items.slice(0, 20).map(item => ({ label: [item.make, item.model].filter(Boolean).join(' ') || 'Vehicle application',
      value: item.year || '', detail: [item.chassis, item.kw && item.kw + ' kW', item.hp && item.hp + ' hp', item.ccm && item.ccm + ' cc'].filter(Boolean).join(' · ') })),
    note: 'Local records only. Confirm the exact vehicle and engine before fitment.' + (result.total > 20 ? ' Showing 20 applications.' : '') };
}

export async function stockReport(context, user, args) {
  if (!['Admin', 'Store Manager', 'Sales Person'].includes(user?.role)) return { error: 'Your role cannot access stock reports.' };
  if (!['low', 'out'].includes(args.status) || !['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(args.warehouse)) return { error: 'Invalid stock report parameters.' };
  const { status, warehouse } = args;
  let rows, count;
  if (context.dataSource === 'mongodb') {
    const locations = warehouse === 'ALL' ? { $ifNull: ['$locations', []] } : { $filter: { input: { $ifNull: ['$locations', []] }, as: 'l', cond: { $eq: ['$$l.warehouse', warehouse] } } };
    const result = await context.Product.aggregate([
      { $match: { active: { $ne: false }, ...(warehouse !== 'ALL' ? { 'locations.warehouse': warehouse } : {}) } },
      { $set: { _available: { $sum: { $map: { input: locations, as: 'l', in: { $subtract: [{ $ifNull: ['$$l.qty', 0] }, { $ifNull: ['$$l.reserved', 0] }] } } } },
        _threshold: { $cond: [{ $gt: ['$reorderPoint', 0] }, '$reorderPoint', 5] } } },
      { $match: { $expr: status === 'out' ? { $lte: ['$_available', 0] } : { $lte: ['$_available', '$_threshold'] } } },
      { $facet: { rows: [{ $sort: { _available: 1, sku: 1 } }, { $limit: 20 }], count: [{ $count: 'n' }] } },
    ]).option({ maxTimeMS: 5000 });
    rows = result[0]?.rows || []; count = result[0]?.count?.[0]?.n || 0;
  } else {
    const all = (context.demoProductStore || []).filter(product => product.active !== false && (warehouse === 'ALL' || (product.locations || []).some(l => l.warehouse === warehouse)))
      .map(product => ({ ...product, _available: (product.locations || []).filter(l => warehouse === 'ALL' || l.warehouse === warehouse)
        .reduce((sum, l) => sum + Number(l.qty || 0) - Number(l.reserved || 0), 0), _threshold: Number(product.reorderPoint || 5) }))
      .filter(product => product._available <= (status === 'out' ? 0 : product._threshold)).sort((a, b) => a._available - b._available || a.sku.localeCompare(b.sku));
    count = all.length; rows = all.slice(0, 20);
  }
  return { answer: `${count} ${status === 'out' ? 'out-of-stock' : 'low-stock'} products in ${warehouse === 'ALL' ? 'all warehouses' : warehouse}.`,
    rows: rows.map(product => ({ label: product.name || product.sku, value: `${product._available} available`, detail: `${product.sku} · Reorder point ${product._threshold}` })),
    note: 'Available quantity excludes reservations. Low stock uses the reorder point, or 5 when unset.' + (count > 20 ? ' Showing 20 products.' : '') };
}

const guidesHi = {
  ...extraGuidesHi,
  credit: 'चेकआउट में Credit / pay later चुनें। नाम, फोन या GSTIN मिलने पर Use this buyer से बिक्री जोड़ें। Credit Buyer में कुल बकाया दिखता है। हर बिक्री का भुगतान अलग दर्ज करें। Razorpay की पुष्टि के बाद ही बकाया बदलता है।',
  purchases: 'Purchase में सप्लायर, वेयरहाउस, उत्पाद की मात्रा और लागत भरें। Inventory से उत्पाद खोजकर विवरण भर सकते हैं। मैनेजर माल मिलने की पुष्टि करता है। ग्राहक की बिक्री Sell में अलग दर्ज करें। पुरानी एंट्री का विवरण सुरक्षित रहता है।',
  checkout: 'New sale / cart में ग्राहक, वेयरहाउस, उत्पाद, कीमत और GST भरें। भुगतान का तरीका चुनें। सेल्सपर्सन की बिक्री मैनेजर की मंजूरी के लिए जाती है।',
  packing: 'Packing में असाइन किए गए ऑर्डर खोलें। पैकर ऑर्डर स्वीकार करके पैक होने पर Mark packed चुनता है।',
  inventory: 'Inventory में SKU, OE, ब्रांड या नाम से खोजें। उपलब्ध स्टॉक में आरक्षित मात्रा घटाई जाती है। वाहन की जानकारी Local Fitment और VIN Decoder में देखें।',
  payments: 'Credit Buyer में बकाया और अलग-अलग भुगतान देखें। Payment Links से Razorpay लिंक बनाएँ। भुगतान की पुष्टि के बाद ही बकाया बदलता है।',
  reports: 'Reports और Sales history में बिक्री देखें। असिस्टेंट से स्टॉक, बिक्री, पैकिंग और बकाया पूछ सकते हैं। जानकारी आपकी भूमिका के अनुसार मिलती है।',
  fitment: 'Local Fitment में SKU या वाहन से दर्ज फिटमेंट खोजें। AI research हर OE को अलग जाँचती है। सही पार्ट और वाहन की पुष्टि करें।',
  website: 'WooCommerce मेन्यू में वेबसाइट के उत्पाद और ऑर्डर के उपलब्ध टूल देखें। पहुँच भूमिका और सेटिंग पर निर्भर है।',
  team: 'एडमिन Team में खाते और भूमिकाएँ तथा Activity में दर्ज सत्र और गतिविधि देख सकते हैं।',
  settings: 'System settings में प्रशासनिक सेटिंग मिलती हैं। पहुँच के लिए अपने एडमिन से संपर्क करें।',
  system: 'Saraswati Inventory में स्टॉक, खरीद, बिक्री, पैकिंग, Credit Buyer, भुगतान और रिपोर्ट उपलब्ध हैं। असिस्टेंट केवल अनुमति वाले रिकॉर्ड पढ़ता है।',
};
const guidesHinglish = {
  ...extraGuidesHinglish,
  credit: 'Checkout mein Credit / pay later chunein. Naam, phone ya GSTIN match hone par Use this buyer se sale link karein. Credit Buyer mein combined due dikhega. Har sale ka payment alag record hota hai.',
  purchases: 'Purchase mein supplier, warehouse, product quantity aur cost bharein. Inventory search se product details fill karein. Manager receipt confirm karta hai. Customer ki sale Sell mein alag record karein. Purani entries ke details safe rehte hain.',
  checkout: 'New sale / cart mein customer, warehouse, products, price aur GST bharein. Payment method chunein. Salesperson ki sale manager approval ke liye jaati hai.',
  packing: 'Packing mein assigned order kholein. Packer order accept karke packed hone par Mark packed chunta hai.',
  inventory: 'Inventory mein SKU, OE, brand ya naam se search karein. Available stock mein reserved quantity minus hoti hai. Fitment ke liye Local Fitment ya VIN Decoder dekhein.',
  payments: 'Credit Buyer mein due aur individual payments dekhein. Payment Links se Razorpay link banayein. Verification ke baad hi balance update hota hai.',
  reports: 'Reports aur Sales history mein sales dekhein. Assistant se stock, sales, packing aur dues pooch sakte hain. Access role par depend karta hai.',
  fitment: 'Local Fitment mein SKU ya vehicle se recorded fitment search karein. AI research har OE ko alag check karti hai. Exact part aur vehicle verify karein.',
  website: 'WooCommerce menu mein website products aur orders ke available tools dekhein. Access role aur settings par depend karta hai.',
  team: 'Admin Team mein accounts aur roles, aur Activity mein recorded sessions aur actions dekh sakte hain.',
  settings: 'System settings mein admin configuration milti hai. Access ke liye admin se check karein.',
  system: 'Saraswati Inventory mein stock, purchase, sales, packing, Credit Buyer, payments aur reports hain. Assistant sirf authorized records read karta hai.',
};

export function localizeBusinessReport(report, language, guide) {
  if (language === 'en' || report.error) return report;
  if (guide) return { ...report, answer: (language === 'hi' ? guidesHi : guidesHinglish)[guide] || report.answer };
  const hi = language === 'hi';
  let answer = report.answer;
  const credit = answer.match(/^Credit buyers: (\d+) matching buyers, (.+) outstanding\./);
  const purchase = answer.match(/^Purchases: (\d+) matching entries\./);
  const orders = answer.match(/^(\d+) matching orders\./);
  const stock = answer.match(/^(\d+) (out-of-stock|low-stock) products in (.+)\.$/);
  const fitment = answer.match(/^(\d+) recorded vehicle applications for (.+)\.$/);
  if (credit) answer = hi ? `${credit[1]} क्रेडिट खरीदार मिले। कुल बकाया ${credit[2]} है।` : `${credit[1]} credit buyers mile. Total due ${credit[2]} hai.`;
  else if (purchase) answer = (hi ? `${purchase[1]} खरीद एंट्री मिलीं। ` : `${purchase[1]} purchase entries mili. `)
    + answer.slice(purchase[0].length).trim().replaceAll('Supplier due', hi ? 'सप्लायर का बकाया' : 'Supplier ka due').replaceAll('Customer due', hi ? 'ग्राहक से बकाया' : 'Customer se due');
  else if (orders) answer = hi ? `${orders[1]} ऑर्डर मिले।` : `${orders[1]} orders mile.`;
  else if (stock) answer = hi ? `${stock[3] === 'all warehouses' ? 'सभी वेयरहाउस' : stock[3]} में ${stock[1]} ${stock[2] === 'out-of-stock' ? 'स्टॉक खत्म' : 'कम स्टॉक वाले'} उत्पाद मिले।`
    : `${stock[3]} mein ${stock[1]} ${stock[2] === 'out-of-stock' ? 'out-of-stock' : 'low-stock'} products mile.`;
  else if (fitment) answer = hi ? `${fitment[2]} के ${fitment[1]} वाहन रिकॉर्ड मिले।` : `${fitment[2]} ke ${fitment[1]} vehicle records mile.`;
  const note = report.note ? (hi
    ? (report.note.includes('balances') ? 'बकाया दर्ज भुगतानों के अनुसार है।' : report.note.includes('payments') ? 'दोनों पक्षों के भुगतान अलग दर्ज होते हैं।' : 'जानकारी दर्ज रिकॉर्ड पर आधारित है।')
    : (report.note.includes('balances') ? 'Due recorded payments ke hisaab se hai.' : report.note.includes('payments') ? 'Dono parties ke payments alag track hote hain.' : 'Data recorded records par based hai.')) : undefined;
  const limit = report.note?.match(/(?:Showing|showing) (\d+)/)?.[1];
  return { ...report, answer, note: note && note + (limit ? (hi ? ` पहले ${limit} रिकॉर्ड दिखाए गए हैं।` : ` ${limit} records dikhaye gaye hain.`) : '') };
}
