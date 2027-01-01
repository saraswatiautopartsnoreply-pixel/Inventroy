import { randomUUID } from 'node:crypto';
import { indiaDay } from '../../shared/sale-dates.js';
import { canManage } from '../middleware/roles.js';
import { PartyAccount, PartyPosting } from '../models/PartyAccount.js';
import { accountInput, accountScope, exactNamePattern, escapePattern, ledgerRange, partyCode, partyLedgerRows,
  postingInput, summarizeLedger } from '../services/party-accounts.js';

const validId = id => /^[a-f\d]{24}$/i.test(String(id || ''));
const canSelect = user => ['Admin', 'Store Manager', 'Sales Person'].includes(user?.role);
const unlinked = { $in: ['', null] };
const publicAccount = account => {
  const { _id, nameKey: _key, identityKey: _identity, ...rest } = account.toObject ? account.toObject() : account;
  return { ...rest, id: String(_id) };
};

export function registerPartyAccountRoutes(context) {
  const { app, requireAuth, Order, PurchaseEntry, TransactionNote, mongoose } = context;
  const deny = res => res.status(403).json({ error: 'Account access required.' });
  const findAccount = id => validId(id) ? PartyAccount.findById(id).lean() : null;

  app.get('/api/accounts', requireAuth, async (req, res, next) => {
    try {
      if (!canSelect(req.user) || (req.query.select !== '1' && !accountScope(req.user))) return deny(res);
      const type = String(req.query.type || 'all'), search = String(req.query.search || '').trim().slice(0, 160);
      const selection = req.query.select === '1';
      if (!['all', 'customer', 'supplier', 'both', 'other'].includes(type)) return res.status(400).json({ error: 'Invalid party type.' });
      const filter = { ...(selection || req.query.inactive !== '1' ? { active: true } : {}),
        ...(type === 'all' ? {} : { type: selection && ['customer', 'supplier'].includes(type) ? { $in: [type, 'both'] } : type }),
        ...(search ? { $or: [{ nameKey: new RegExp(escapePattern(search.toLowerCase()), 'i') },
          ...['code', 'phone', 'gstin'].map(key => ({ [key]: new RegExp(escapePattern(search), 'i') }))] } : {}) };
      const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query.page) || 1))), limit = 25;
      const [items, total] = await Promise.all([PartyAccount.find(filter).sort({ nameKey: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), PartyAccount.countDocuments(filter)]);
      res.set('Cache-Control', 'private, no-store');
      return res.json({ items: items.map(publicAccount).map(account => selection
        ? Object.fromEntries(['id', 'code', 'name', 'type', 'phone', 'email', 'gstin', 'address'].map(key => [key, account[key]]))
        : account), page, pages: Math.max(1, Math.ceil(total / limit)), total });
    } catch (error) { return next(error); }
  });
  app.post('/api/accounts', requireAuth, async (req, res, next) => {
    try {
      if (!canManage(req.user)) return deny(res);
      const input = accountInput(req.body);
      if (input.error) return res.status(400).json({ error: input.error });
      const account = await PartyAccount.create({ ...input.value, code: partyCode(), createdById: req.user.id });
      return res.status(201).json({ account: publicAccount(account) });
    } catch (error) { return next(error); }
  });
  app.patch('/api/accounts/:id', requireAuth, async (req, res, next) => {
    try {
      if (!canManage(req.user)) return deny(res);
      const input = accountInput(req.body);
      if (input.error) return res.status(400).json({ error: input.error });
      const account = validId(req.params.id) && await PartyAccount.findByIdAndUpdate(req.params.id, { $set: input.value },
        { returnDocument: 'after', runValidators: true }).lean();
      if (!account) return res.status(404).json({ error: 'Account not found.' });
      return res.json({ account: publicAccount(account) });
    } catch (error) { return next(error); }
  });

  app.get('/api/accounts/:id/ledger', requireAuth, async (req, res, next) => {
    try {
      const scope = accountScope(req.user);
      if (!scope) return deny(res);
      const account = await findAccount(req.params.id);
      if (!account) return res.status(404).json({ error: 'Account not found.' });
      const range = ledgerRange(req.query);
      if (!range) return res.status(400).json({ error: 'Choose a valid date range.' });
      const warehouse = String(req.query.warehouse || 'all');
      if (warehouse !== 'all' && (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse) || (scope.warehouse && scope.warehouse !== warehouse)))
        return res.status(403).json({ error: 'Warehouse access denied.' });
      const scoped = warehouse === 'all' ? scope : { warehouse };
      const id = String(account._id), max = 50000;
      const [orders, purchases, postings, notes] = await Promise.all([
        Order.find({ ...scoped, customerAccountId: id, $or: [
          { invoiceIssueDate: { $gt: '', $lt: indiaDay(range.end) } },
          { invoiceIssueDate: { $in: ['', null] }, saleDate: { $gt: '', $lt: indiaDay(range.end) } },
          { invoiceIssueDate: { $in: ['', null] }, saleDate: { $in: ['', null] }, createdAt: { $lt: new Date(range.end) } }
        ],
          status: { $in: ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'] } })
          .select('customerAccountId warehouse status createdAt updatedAt approvedAt saleDate invoiceIssueDate total amountPaid paymentMethod paymentStatus creditPayments invoiceNumber orderNumber').limit(max + 1).lean(),
        PurchaseEntry.find({ ...scoped, $or: [{ supplierAccountId: id }, { customerAccountId: id }],
          createdAt: { $lt: new Date(range.end) }, status: { $in: ['received', 'direct_sent'] } })
          .select('supplierAccountId customerAccountId warehouse status createdAt reviewedAt number supplierReference items.unitCost items.quantity unitCost quantity customerSaleTotal supplierMethod supplierPayments customerPayments').limit(max + 1).lean(),
        PartyPosting.find({ ...scoped, accountId: id, date: { $lt: new Date(range.end) } }).limit(max + 1).lean(),
        TransactionNote.find({ ...scoped, partyAccountId: id, createdAt: { $lt: new Date(range.end) } }).limit(max + 1).lean(),
      ]);
      if ([orders, purchases, postings, notes].some(list => list.length > max))
        return res.status(422).json({ error: 'This account exceeds the ledger processing limit. Contact your administrator.' });
      const rows = partyLedgerRows(id, { orders, purchases, postings, notes }, scoped);
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      res.set('Cache-Control', 'private, no-store');
      return res.json({ account: publicAccount(account), range: { from: range.from, to: range.to },
        ...summarizeLedger(rows, range, page) });
    } catch (error) { return next(error); }
  });

  app.get('/api/accounts/:id/documents/:type/:documentId', requireAuth, async (req, res, next) => {
    try {
      const scope = accountScope(req.user);
      if (!scope) return deny(res);
      const { id, type, documentId } = req.params;
      if (!validId(id) || !validId(documentId) || !['note', 'posting'].includes(type))
        return res.status(404).json({ error: 'Document not found.' });
      const model = type === 'note' ? TransactionNote : PartyPosting;
      const key = type === 'note' ? 'partyAccountId' : 'accountId';
      const document = await model.findOne({ _id: documentId, [key]: id, ...scope }).lean();
      if (!document) return res.status(404).json({ error: 'Document not found or unavailable.' });
      res.set('Cache-Control', 'private, no-store');
      return res.json({ document: { ...document, id: String(document._id) } });
    } catch (error) { return next(error); }
  });

  app.post('/api/accounts/:id/postings', requireAuth, async (req, res, next) => {
    try {
      if (!canManage(req.user)) return deny(res);
      const account = await findAccount(req.params.id);
      if (!account) return res.status(404).json({ error: 'Account not found.' });
      const input = postingInput(req.body, {});
      if (!input) return res.status(400).json({ error: 'Enter a valid date, warehouse, amount, reference and reason.' });
      const prior = await PartyPosting.findOne({ requestId: input.requestId }).lean();
      if (prior) {
        if (prior.accountId !== String(account._id) || Object.entries(input).some(([key, value]) =>
          key === 'date' ? +new Date(prior.date) !== +value : (prior[key] ?? '') !== value))
          return res.status(409).json({ error: 'This request ID was used for a different posting.' });
        return res.json({ posting: prior });
      }
      const posting = await PartyPosting.create({ ...input, accountId: String(account._id), createdById: req.user.id, createdByName: req.user.name });
      return res.status(201).json({ posting });
    } catch (error) { return next(error); }
  });
  app.post('/api/accounts/:id/postings/:postingId/reverse', requireAuth, async (req, res, next) => {
    try {
      if (!canManage(req.user)) return deny(res);
      if (!validId(req.params.id) || !validId(req.params.postingId)) return res.status(404).json({ error: 'Posting not found.' });
      const original = await PartyPosting.findOne({ _id: req.params.postingId, accountId: req.params.id, kind: { $in: ['opening', 'adjustment', 'receipt', 'payment'] } }).lean();
      const reason = String(req.body?.reason || '').trim();
      if (!original) return res.status(404).json({ error: 'Posting not found.' });
      if (!reason || reason.length > 500) return res.status(400).json({ error: 'Enter a reversal reason.' });
      const posting = await PartyPosting.create({ accountId: original.accountId, warehouse: original.warehouse, date: new Date(),
        side: original.side === 'debit' ? 'credit' : 'debit', amountPaise: original.amountPaise, kind: 'reversal',
        reference: original.reference, reason, requestId: randomUUID(), reversesId: String(original._id), reversedKind: original.kind,
        createdById: req.user.id, createdByName: req.user.name });
      return res.status(201).json({ posting });
    } catch (error) { return next(error); }
  });

  // Legacy matching is explicit and confirmed by the operator. Existing snapshots
  // and linked records are never overwritten.
  app.post('/api/accounts/:id/link-history', requireAuth, async (req, res, next) => {
    try {
      if (!canManage(req.user)) return deny(res);
      const account = await findAccount(req.params.id);
      if (!account) return res.status(404).json({ error: 'Account not found.' });
      const match = exactNamePattern(account.name), id = String(account._id);
      if (await PartyAccount.exists({ nameKey: account.nameKey, _id: { $ne: account._id } }))
        return res.status(409).json({ error: 'Multiple accounts share this name. Historical records need manual reconciliation.' });
      const filters = [
        [Order, { 'customer.name': match, customerAccountId: unlinked }, 'customerAccountId', account.type === 'customer' || account.type === 'both'],
        [PurchaseEntry, { supplier: match, supplierAccountId: unlinked }, 'supplierAccountId', account.type === 'supplier' || account.type === 'both'],
        [PurchaseEntry, { customer: match, customerAccountId: unlinked }, 'customerAccountId', account.type === 'customer' || account.type === 'both'],
        [TransactionNote, { party: match, partyAccountId: unlinked, account: account.type === 'both' ? { $in: ['sales', 'purchases'] } : account.type === 'customer' ? 'sales' : 'purchases' }, 'partyAccountId', account.type !== 'other'],
      ].filter(([, , , enabled]) => enabled);
      const counts = { sales: 0, purchases: 0, purchaseCustomers: 0, notes: 0 };
      if (req.body?.confirm === true && (account.type === 'customer' || account.type === 'both')) {
        const session = await mongoose.startSession();
        try {
          await session.withTransaction(async () => {
            const current = await PartyAccount.findOneAndUpdate({ _id: id }, { $inc: { creditVersion: 1 } }, { new: true, session }).lean();
            if (!current) throw Object.assign(new Error('Account no longer exists.'), { status: 404 });
            const salesFilter = filters.find(([model]) => model === Order)[1];
            const legacy = await Order.find({ ...salesFilter, creditLimitPaise: { $type: 'number' } }).select('creditLimitPaise').session(session).lean();
            const limits = [...new Set(legacy.map(order => order.creditLimitPaise))];
            if (current.creditLimitPaise == null && limits.length > 1)
              throw Object.assign(new Error('Historical credit limits differ. Set the account limit before linking.'), { status: 409 });
            if (current.creditLimitPaise == null && limits.length === 1)
              await PartyAccount.updateOne({ _id: id }, { $set: { creditLimitPaise: limits[0] } }, { session });
            const result = await Order.updateMany(salesFilter, { $set: { customerAccountId: id }, $unset: { creditLimitPaise: '' } }, { session });
            counts.sales = result.modifiedCount;
          });
        } finally { await session.endSession(); }
      }
      for (const [model, filter, key] of filters) {
        if (model === Order && req.body?.confirm === true) continue;
        const label = model === Order ? 'sales' : key === 'supplierAccountId' ? 'purchases' : key === 'partyAccountId' ? 'notes' : 'purchaseCustomers';
        if (req.body?.confirm === true) counts[label] = (await model.updateMany(filter, { $set: { [key]: id } })).modifiedCount;
        else counts[label] = await model.countDocuments(filter);
      }
      return res.json({ counts, linked: req.body?.confirm === true });
    } catch (error) { return next(error); }
  });
}
