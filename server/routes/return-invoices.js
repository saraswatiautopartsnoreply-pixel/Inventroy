import { PartyAccount, PartyPosting } from '../models/PartyAccount.js';
import { accountScope, escapePattern, ACCOUNT_WAREHOUSES } from '../services/party-accounts.js';
import { returnInvoiceView, returnKindFor } from '../services/return-invoices.js';

const validId = value => /^[a-f\d]{24}$/i.test(String(value || ''));

export function registerReturnInvoiceRoutes(context) {
  const { app, requireAuth, requireInquiry, Order, PurchaseEntry } = context;
  const access = (req, res) => {
    const kind = returnKindFor(req.params.type);
    if (!kind) { res.status(404).json({ error: 'Return type not found.' }); return null; }
    if (!accountScope(req.user)) { res.status(403).json({ error: 'Accounts access required.' }); return null; }
    const accountId = String(req.query.accountId || '');
    if (accountId && (!req.params.id || !validId(accountId))) {
      res.status(403).json({ error: 'Invalid account reference.' }); return null;
    }
    const assigned = req.user.role === 'Store Manager' ? req.user.warehouse : null;
    const warehouse = String(req.query.warehouse || assigned || 'ALL');
    if (!accountId && ((assigned && warehouse !== assigned) || (warehouse !== 'ALL' && !ACCOUNT_WAREHOUSES.includes(warehouse))
      || (req.user.role === 'Store Manager' && !ACCOUNT_WAREHOUSES.includes(assigned)))) {
      res.status(403).json({ error: 'Warehouse unavailable.' }); return null;
    }
    return { kind, accountId, filter: { kind, 'returnItem.sourceType': req.params.type,
      ...(accountId ? { accountId } : warehouse === 'ALL' ? {} : { warehouse }) } };
  };
  app.get('/api/return-invoices/:type', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const permission = access(req, res); if (!permission) return;
      const page = Math.min(1000000, Math.max(1, Math.floor(Number(req.query.page) || 1))), size = 30;
      if (context.dataSource !== 'mongodb') return res.json({ items: [], page, pages: 1, count: 0 });
      const filter = { ...permission.filter };
      const search = String(req.query.search || '').trim().slice(0, 100);
      if (search) {
        const pattern = new RegExp(escapePattern(search), 'i');
        const accounts = await PartyAccount.find({ name: pattern }).select('_id').maxTimeMS(8000).lean();
        filter.$or = ['returnInvoiceNumber', 'reference', 'returnItem.sku'].map(key => ({ [key]: pattern }));
        filter.$or.push({ accountId: { $in: accounts.map(a => String(a._id)) } });
        // Older returns have a stable number derived from their posting ID.
        const legacyId = search.match(/^(?:SR|PR)-\d{8}-([a-f\d]{24})$/i)?.[1];
        if (legacyId) filter.$or.push({ _id: legacyId });
        else if (/^(?:SR|PR)-/i.test(search)) filter.$or.push({ $expr: { $regexMatch: {
          input: { $ifNull: ['$returnInvoiceNumber', { $concat: [
            permission.kind === 'sales_return' ? 'SR-' : 'PR-',
            { $dateToString: { format: '%Y%m%d', date: '$date', timezone: 'Asia/Kolkata' } },
            '-', { $toUpper: { $toString: '$_id' } },
          ] }] }, regex: escapePattern(search), options: 'i',
        } } });
      }
      const [postings, count] = await Promise.all([
        PartyPosting.find(filter).sort({ date: -1, _id: -1 }).skip((page - 1) * size).limit(size).maxTimeMS(8000).lean(),
        PartyPosting.countDocuments(filter).maxTimeMS(8000),
      ]);
      const accounts = await PartyAccount.find({ _id: { $in: [...new Set(postings.map(p => p.accountId))].filter(validId) } }).select('name').lean();
      const names = new Map(accounts.map(a => [String(a._id), a.name]));
      const items = postings.map(p => ({ ...returnInvoiceView(p, { name: names.get(p.accountId) }), status: 'Issued',
        secondary: p.reference, party: names.get(p.accountId) || 'Not recorded' }));
      res.set('Cache-Control', 'private, no-store');
      return res.json({ items, page, pages: Math.max(1, Math.ceil(count / size)), count });
    } catch (error) { return next(error); }
  });
  app.get('/api/return-invoices/:type/:id', requireAuth, requireInquiry, async (req, res, next) => {
    try {
      const permission = access(req, res); if (!permission) return;
      if (context.dataSource !== 'mongodb' || !validId(req.params.id)) return res.status(404).json({ error: 'Return invoice not found.' });
      const posting = await PartyPosting.findOne({ _id: req.params.id, ...permission.filter }).lean();
      if (!posting) return res.status(404).json({ error: 'Return invoice not found.' });
      const item = posting.returnItem;
      const model = req.params.type === 'sales' ? Order : PurchaseEntry;
      const [account, source] = await Promise.all([
        validId(posting.accountId) ? PartyAccount.findById(posting.accountId).lean() : null,
        validId(item?.sourceId) ? model.findOne({ _id: item.sourceId,
          [req.params.type === 'sales' ? 'customerAccountId' : 'supplierAccountId']: posting.accountId }).lean() : null,
      ]);
      res.set('Cache-Control', 'private, no-store');
      return res.json({ invoice: { ...returnInvoiceView(posting, account, source), sourceAvailable: Boolean(source) } });
    } catch (error) { return next(error); }
  });
}
