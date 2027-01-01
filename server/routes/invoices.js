import { canManage, canManageWarehouse } from '../middleware/roles.js';
import { effectiveInvoiceDay, parseSaleDates } from '../../shared/sale-dates.js';
import { purchaseScope, purchaseSettlement, PURCHASE_WAREHOUSES } from '../services/purchase-entries.js';
import { createInvoiceArchive, invoicePublicOrigin } from '../services/invoice-archive.js';
import { invoiceSnapshot } from '../services/invoice-pdf.js';
import { registerReturnInvoiceRoutes } from './return-invoices.js';

const saleScope = user => user?.role === 'Admin' ? {}
  : user?.role === 'Store Manager' && PURCHASE_WAREHOUSES.includes(user.warehouse) ? { warehouse: user.warehouse }
    : user?.role === 'Sales Person' && user.id ? { createdById: user.id } : null;
const saleStatuses = ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'];
const purchaseStatuses = ['received', 'direct_sent'];
const safeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const idOf = entry => String(entry._id || entry.id);
const purchaseView = entry => ({ ...entry, id: idOf(entry), _id: undefined, settlement: purchaseSettlement(entry) });
const saleView = entry => ({ ...entry, id: idOf(entry), _id: undefined, paymentLinkLock: undefined });
const totalPurchase = entry => purchaseSettlement(entry).supplier.totalPaise / 100;

function summary(entry, type) {
  const sale = type === 'sales';
  return { id: idOf(entry), reference: sale ? entry.invoiceNumber : entry.number,
    secondary: sale ? entry.orderNumber : entry.supplierReference || '',
    party: sale ? entry.customer?.name : entry.supplier, warehouse: entry.warehouse,
    date: sale ? effectiveInvoiceDay(entry) : entry.reviewedAt || entry.createdAt,
    status: sale ? entry.paymentStatus || 'unpaid' : purchaseSettlement(entry).supplier.status,
    total: sale ? Number(entry.total || 0) : totalPurchase(entry) };
}

export function registerInvoiceRoutes(context) {
  registerReturnInvoiceRoutes(context);
  const { app, requireAuth, requireInquiry, Order, PurchaseEntry, mongoose } = context;
  app.patch('/api/invoices/sales/:id/issue-date', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      if (!canManage(req.user)) return res.status(403).json({ error: 'Manager access required.' });
      const dates = parseSaleDates({ invoiceIssueDate: req.body?.invoiceIssueDate });
      if (!req.body?.invoiceIssueDate || dates.error) return res.status(400).json({ error: dates.error || 'Enter an invoice issue date.' });
      const scope = saleScope(req.user);
      if (!scope) return res.status(403).json({ error: 'Invoice access required.' });
      const filter = { _id: req.params.id, ...scope, status: { $in: saleStatuses } };
      let entry;
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Invoice not found.' });
        entry = await Order.findOne(filter).lean();
      } else entry = (context.demoOrders || []).find(item => idOf(item) === req.params.id && saleStatuses.includes(item.status)
        && Object.entries(scope).every(([key, value]) => String(item[key]) === String(value)));
      if (!entry || !canManageWarehouse(req.user, entry.warehouse)) return res.status(404).json({ error: 'Invoice not found.' });
      const previous = effectiveInvoiceDay(entry);
      if (previous !== dates.invoiceIssueDate) {
        const change = { previous, date: dates.invoiceIssueDate, changedById: req.user.id, changedByName: req.user.name, changedAt: new Date() };
        if (context.dataSource === 'mongodb') {
          entry = await Order.findOneAndUpdate({ ...filter, invoiceIssueDate: entry.invoiceIssueDate || { $in: ['', null] } },
            { $set: { invoiceIssueDate: dates.invoiceIssueDate }, $push: { invoiceDateChanges: change } }, { new: true }).lean();
          if (!entry) return res.status(409).json({ error: 'The invoice changed. Reopen it and try again.' });
        } else {
          entry.invoiceIssueDate = dates.invoiceIssueDate;
          (entry.invoiceDateChanges ||= []).push(change);
        }
      }
      res.set('Cache-Control', 'private, no-store');
      return res.json({ invoice: saleView(entry) });
    } catch (error) { return next(error); }
  });
  const access = (req, res) => {
    const type = req.params.type;
    if (!['sales', 'purchases'].includes(type)) { res.status(404).json({ error: 'Invoice type not found.' }); return null; }
    const accountId = req.params.id && String(req.query.accountId || '');
    if (accountId && (!canManage(req.user) || !/^[a-f\d]{24}$/i.test(accountId))) {
      res.status(403).json({ error: 'Account access required.' }); return null;
    }
    const linked = accountId ? (type === 'sales' ? { customerAccountId: accountId }
      : { $or: [{ supplierAccountId: accountId }, { customerAccountId: accountId }] }) : {};
    const scope = accountId ? {} : type === 'sales' ? saleScope(req.user) : purchaseScope(req.user);
    if (!scope) { res.status(403).json({ error: 'Invoice access required.' }); return null; }
    const warehouse = String(req.query.warehouse || 'ALL');
    if (warehouse !== 'ALL' && (!PURCHASE_WAREHOUSES.includes(warehouse) || (scope.warehouse && warehouse !== scope.warehouse))) {
      res.status(403).json({ error: 'Warehouse unavailable.' }); return null;
    }
    return { type, linked, accountId, scope: { ...scope, ...(warehouse === 'ALL' ? {} : { warehouse }) },
      model: type === 'sales' ? Order : PurchaseEntry, statuses: type === 'sales' ? saleStatuses : purchaseStatuses,
      demo: type === 'sales' ? context.demoOrders : context.demoPurchases };
  };
  const matches = (entry, permission) => permission.statuses.includes(entry.status)
    && (!permission.accountId || String(entry.customerAccountId) === permission.accountId || (permission.type === 'purchases' && String(entry.supplierAccountId) === permission.accountId))
    && Object.entries(permission.scope).every(([key, value]) => String(entry[key]) === String(value));
  app.post('/api/invoices/:type/:id/archive', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const permission = access(req, res); if (!permission) return;
      if (context.dataSource !== 'mongodb') return res.status(503).json({ error: 'Invoice archives require MongoDB and Backblaze.' });
      const { type, scope, linked, model, statuses } = permission;
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Invoice not found.' });
      const entry = await model.findOne({ _id: req.params.id, ...scope, ...linked, status: { $in: statuses } }).lean();
      if (!entry) return res.status(404).json({ error: 'Invoice not found.' });
      const compact = req.body?.compact === true;
      const catalog = new Map();
      if (compact) {
        const skus = [...new Set((entry.items?.length ? entry.items : [entry]).map(item => item.sku).filter(Boolean))];
        const products = await context.Product.find({ sku: { $in: skus } }).select('sku brand category').lean();
        for (const product of products) catalog.set(product.sku, product);
      }
      const settings = await context.loadSystemSettings();
      const snapshot = invoiceSnapshot(type, entry, settings.invoiceProfile, compact, catalog);
      const origin = invoicePublicOrigin(req, context.production);
      const location = context.invoiceStorageLocation();
      const archive = await createInvoiceArchive({ type, id: req.params.id, snapshot, origin, storage: {
        location, configured: () => location === 'invoice-public' || context.backblazeConfigured(),
        upload: file => context.uploadInvoiceFile(file, location),
        delete: (fileId, name) => context.deleteInvoiceFile(fileId, name, location),
        resolveFileName: (token, reference) => context.resolveInvoiceFileName(token, reference, location),
      } });
      res.set('Cache-Control', 'private, no-store');
      return res.json({ previewUrl: '/i/' + archive.token + '/bill.pdf?inline=1', expiresAt: archive.expiresAt });
    } catch (error) { return next(error); }
  });
  app.get('/api/invoices/:type', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const permission = access(req, res); if (!permission) return;
      const { type, scope, model, statuses } = permission;
      const page = Math.min(1000000, Math.max(1, Math.floor(Number(req.query.page) || 1))), size = 30;
      const search = String(req.query.search || '').trim().slice(0, 100);
      let entries, count;
      if (context.dataSource === 'mongodb') {
        const filter = { ...scope, status: { $in: statuses } };
        const fields = type === 'sales' ? ['invoiceNumber', 'orderNumber', 'customer.name', 'items.sku']
          : ['number', 'supplierReference', 'supplier', 'sku', 'items.sku'];
        if (search) filter.$or = fields.map(field => ({ [field]: { $regex: safeRegex(search), $options: 'i' } }));
        [entries, count] = await Promise.all([model.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).maxTimeMS(8000).lean(),
          model.countDocuments(filter).maxTimeMS(8000)]);
      } else {
        const all = (permission.demo || []).filter(entry => matches(entry, permission)).filter(entry => {
          const fields = type === 'sales' ? [entry.invoiceNumber, entry.orderNumber, entry.customer?.name, ...(entry.items || []).map(l => l.sku)]
            : [entry.number, entry.supplierReference, entry.supplier, entry.sku, ...(entry.items || []).map(l => l.sku)];
          return !search || fields.some(value => String(value || '').toLowerCase().includes(search.toLowerCase()));
        }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        count = all.length; entries = all.slice((page - 1) * size, page * size);
      }
      res.set('Cache-Control', 'private, no-store');
      return res.json({ items: entries.map(entry => summary(entry, type)), page, pages: Math.max(1, Math.ceil(count / size)), count });
    } catch (error) { return next(error); }
  });
  app.get('/api/invoices/:type/:id', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const permission = access(req, res); if (!permission) return;
      const { type, scope, linked, model, statuses } = permission;
      let entry;
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Invoice not found.' });
        entry = await model.findOne({ _id: req.params.id, ...scope, ...linked, status: { $in: statuses } }).lean();
      } else entry = (permission.demo || []).find(item => idOf(item) === req.params.id && matches(item, permission));
      if (!entry) return res.status(404).json({ error: 'Invoice not found.' });
      res.set('Cache-Control', 'private, no-store');
      return res.json({ invoice: type === 'sales' ? saleView(entry) : purchaseView(entry) });
    } catch (error) { return next(error); }
  });
}
