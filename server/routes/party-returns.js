import { canManage } from '../middleware/roles.js';
import { PartyAccount, PartyPosting } from '../models/PartyAccount.js';
import { applySalesReturnStock, removeReturnStock, returnAmount, returnLines } from '../services/party-returns.js';
import { escapePattern } from '../services/party-accounts.js';
import { returnInvoiceNumber } from '../services/return-invoices.js';

const validId = v => /^[a-f\d]{24}$/i.test(String(v || ''));
const uuid = v => /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(String(v || ''));
const fail = (message, status = 409) => Object.assign(new Error(message), { status });

export function registerPartyReturnRoutes(context) {
  const { app, requireAuth, Order, PurchaseEntry, Product, mongoose } = context;
  const filterFor = (account, type) => type === 'sales'
    ? { customerAccountId: account, status: { $in: ['packed', 'shipped', 'completed'] }, stockDeductedAt: { $ne: null } }
    : { supplierAccountId: account, status: 'received', delivery: 'store' };
  const modelFor = type => type === 'sales' ? Order : PurchaseEntry;
  const allowed = (req, res) => {
    if (!canManage(req.user)) { res.status(403).json({ error: 'Manager access required.' }); return false; }
    if (context.dataSource !== 'mongodb') { res.status(503).json({ error: 'Returns require a transactional MongoDB connection.' }); return false; }
    return true;
  };
  app.get('/api/accounts/:id/return-sources', requireAuth, async (req, res, next) => {
    try {
      if (!allowed(req, res)) return;
      const type = req.query.type;
      if (!validId(req.params.id) || !['sales', 'purchases'].includes(type)) return res.status(400).json({ error: 'Choose a valid account and return type.' });
      const search = String(req.query.search || '').trim().slice(0, 100);
      const pattern = search && new RegExp(escapePattern(search), 'i');
      const sources = await modelFor(type).find({ ...filterFor(req.params.id, type),
        ...(pattern ? { $or: (type === 'sales' ? ['invoiceNumber', 'orderNumber', 'items.sku'] : ['number', 'sku', 'items.sku']).map(key => ({ [key]: pattern })) } : {}) })
        .sort({ createdAt: -1 }).limit(100).lean();
      const postings = await PartyPosting.find({ accountId: req.params.id, 'returnItem.sourceType': type,
        'returnItem.sourceId': { $in: sources.map(s => String(s._id)) } }).lean();
      return res.json({ items: sources.map(s => ({ id: String(s._id), reference: s.invoiceNumber || s.number || s.orderNumber,
        warehouse: s.warehouse, date: s.approvedAt || s.reviewedAt || s.createdAt,
        lines: returnLines(s, type, postings.filter(p => p.returnItem?.sourceId === String(s._id))) })) });
    } catch (error) { return next(error); }
  });
  app.post('/api/accounts/:id/returns', requireAuth, async (req, res, next) => {
    if (!allowed(req, res)) return;
    const { sourceType, sourceId, lineIndex, quantity, requestId } = req.body || {};
    const reason = String(req.body?.reason || '').trim(), rack = String(req.body?.rack || '').trim();
    if (!validId(req.params.id) || !validId(sourceId) || !['sales', 'purchases'].includes(sourceType)
      || !Number.isSafeInteger(lineIndex) || lineIndex < 0 || !Number.isSafeInteger(quantity) || quantity < 1
      || !uuid(requestId) || !reason || reason.length > 500 || rack.length > 120)
      return res.status(400).json({ error: 'Choose a document, item, quantity and reason.' });
    const session = await mongoose.startSession();
    try {
      let posting;
      await session.withTransaction(async () => {
        const prior = await PartyPosting.findOne({ requestId }).session(session).lean();
        if (prior) {
          if (prior.accountId !== req.params.id || prior.returnItem?.sourceType !== sourceType
            || prior.returnItem?.sourceId !== sourceId || prior.returnItem?.lineIndex !== lineIndex
            || prior.returnItem?.quantity !== quantity || prior.reason !== reason) throw fail('Request ID already used.');
          posting = prior; return;
        }
        if (!await PartyAccount.exists({ _id: req.params.id }).session(session)) throw fail('Account not found.', 404);
        // Writing the source serializes concurrent returns against the same document.
        const source = await modelFor(sourceType).findOneAndUpdate({ _id: sourceId, ...filterFor(req.params.id, sourceType) },
          { $inc: { returnVersion: 1 } }, { new: true, session }).lean();
        if (!source) throw fail('Document is unavailable or does not belong to this party.');
        const previous = await PartyPosting.find({ accountId: req.params.id, 'returnItem.sourceType': sourceType,
          'returnItem.sourceId': sourceId }).session(session).lean();
        const line = returnLines(source, sourceType, previous)[lineIndex];
        const amountPaise = line && returnAmount(line, quantity);
        if (!amountPaise) throw fail('Quantity exceeds the remaining returnable amount or the item has no value.');
        const raw = source.items?.length ? source.items[lineIndex] : source;
        const product = await Product.findOne(line.productId && validId(line.productId)
          ? { _id: line.productId } : { sku: line.sku, ...(raw.brand ? { brand: raw.brand } : {}) }).session(session);
        if (!product) throw fail('Product not found in inventory.');
        if (sourceType === 'sales') applySalesReturnStock(product, source.warehouse, quantity, rack);
        else if (!removeReturnStock(product, source.warehouse, quantity)) throw fail('Insufficient unreserved stock in this warehouse.');
        await product.save({ session });
        const id = new mongoose.Types.ObjectId(), date = new Date();
        const kind = sourceType === 'sales' ? 'sales_return' : 'purchase_return';
        [posting] = await PartyPosting.create([{
          _id: id, returnInvoiceNumber: returnInvoiceNumber({ _id: id, date, kind }),
          accountId: req.params.id, warehouse: source.warehouse, date, kind,
          side: sourceType === 'sales' ? 'credit' : 'debit', amountPaise,
          reference: source.invoiceNumber || source.number || source.orderNumber, reason, requestId,
          returnItem: { sourceType, sourceId, lineIndex, sku: line.sku, quantity },
          createdById: req.user.id, createdByName: req.user.name,
        }], { session });
      });
      await context.invalidateSearchCache({ productMetadataChanged: true }).catch(() => {});
      return res.status(201).json({ posting });
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'This return request was already recorded. Refresh the ledger.' });
      return next(error);
    } finally { await session.endSession(); }
  });
}
