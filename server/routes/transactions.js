import { loadTransactions, loadTransactionBalances, noteNumber, transactionNoteInput, transactionRange, transactionScope, WAREHOUSES } from '../services/transactions.js';
import { resolvePartyAccount } from '../services/party-account-store.js';

export function registerTransactionRoutes(context) {
  const { app, requireAuth, requireInquiry, TransactionNote, Order, PaymentLink, mongoose } = context;
  const access = (request, response) => {
    const scope = transactionScope(request.user);
    if (!scope) { response.status(403).json({ error: 'Transaction access requires an Admin or Store Manager.' }); return null; }
    const warehouse = String(request.query.warehouse || 'ALL');
    if (!['ALL', 'UNASSIGNED', ...WAREHOUSES].includes(warehouse)
      || (scope.warehouse && !['ALL', scope.warehouse].includes(warehouse))) {
      response.status(403).json({ error: 'This warehouse is unavailable.' }); return null;
    }
    return { scope, warehouse };
  };
  app.get('/api/transactions/balances', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const permission = access(request, response); if (!permission) return;
      const result = await loadTransactionBalances(context, permission.scope, { warehouse: permission.warehouse,
        search: String(request.query.search || '').trim().slice(0, 100), page: request.query.page });
      response.set('Cache-Control', 'private, no-store');
      return response.json(result);
    } catch (error) { return next(error); }
  });
  app.get('/api/transactions', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const permission = access(request, response); if (!permission) return;
      const { scope, warehouse } = permission;
      const range = transactionRange(request.query);
      const view = request.query.view || 'documents', side = request.query.side || 'all';
      if (!range || !['documents', 'cash'].includes(view) || !['all', 'credit', 'debit'].includes(side))
        return response.status(400).json({ error: 'Choose a valid view and date range of at most 366 days.' });
      const result = await loadTransactions(context, scope, range, view, { warehouse, side,
        search: String(request.query.search || '').trim().slice(0, 100), page: request.query.page });
      response.set('Cache-Control', 'private, no-store');
      return response.json({ ...result, range: { start: range.start, end: range.end } });
    } catch (error) { return next(error); }
  });
  app.get('/api/transactions/links', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const permission = access(request, response); if (!permission) return;
      const { scope, warehouse } = permission;
      const filter = warehouse === 'ALL' ? scope : { warehouse: warehouse === 'UNASSIGNED' ? { $in: ['', null] } : warehouse };
      const active = ['created', 'issued', 'partially_paid'];
      const [orders, links] = await Promise.all([
        Order.find({ ...filter, 'paymentLink.id': { $nin: ['', null] }, 'paymentLink.status': { $in: active } })
          .select('orderNumber invoiceNumber customer warehouse paymentLink amountPaid createdAt').sort({ createdAt: -1 }).limit(5001).maxTimeMS(8000).lean(),
        PaymentLink.find({ ...filter, status: { $in: active } }).sort({ createdAt: -1 }).limit(5001).maxTimeMS(8000).lean(),
      ]);
      let items = [
        ...orders.slice(0, 5000).map(o => ({ type: 'order', id: String(o._id), reference: o.orderNumber, party: o.customer?.name,
          warehouse: o.warehouse || 'UNASSIGNED', status: o.paymentLink.status, amountPaise: o.paymentLink.amountPaise,
          paidPaise: Math.max(0, Number(o.amountPaid || 0) * 100 - Number(o.paymentLink.basePaid || 0) * 100), url: o.paymentLink.url, date: o.paymentLink.createdAt || o.createdAt })),
        ...links.slice(0, 5000).map(l => ({ type: 'standalone', id: String(l._id), reference: l.referenceId, party: l.customer?.name,
          warehouse: l.warehouse || 'UNASSIGNED', status: l.status, amountPaise: l.amountPaise, paidPaise: l.amountPaidPaise || 0, url: l.url, date: l.createdAt })),
      ].sort((a, b) => new Date(b.date) - new Date(a.date));
      const search = String(request.query.search || '').trim().toLowerCase().slice(0, 100);
      if (search) items = items.filter(item => [item.reference, item.party, item.warehouse].some(v => String(v || '').toLowerCase().includes(search)));
      const warehouses = {};
      for (const item of items) {
        const w = warehouses[item.warehouse] ||= { count: 0, outstanding: 0 };
        w.count++; w.outstanding += Math.max(0, Number(item.amountPaise || 0) - Number(item.paidPaise || 0));
      }
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      response.set('Cache-Control', 'private, no-store');
      return response.json({ items: items.slice((page - 1) * 30, page * 30), page,
        pages: Math.max(1, Math.ceil(items.length / 30)), total: items.length, warehouses, truncated: orders.length > 5000 || links.length > 5000 });
    } catch (error) { return next(error); }
  });
  app.post('/api/transactions/links/:id/warehouse', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      if (request.user?.role !== 'Admin') return response.status(403).json({ error: 'Only an Admin can assign legacy links.' });
      if (!mongoose.isValidObjectId(request.params.id) || !WAREHOUSES.includes(request.body?.warehouse))
        return response.status(400).json({ error: 'Choose a valid link and warehouse.' });
      const updated = await PaymentLink.findOneAndUpdate({ _id: request.params.id, warehouse: { $in: ['', null] } },
        { $set: { warehouse: request.body.warehouse } }, { new: true });
      if (!updated) return response.status(409).json({ error: 'Link is missing or already assigned.' });
      return response.json({ ok: true });
    } catch (error) { return next(error); }
  });
  app.post('/api/transactions/notes', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = transactionScope(request.user);
      if (!scope) return response.status(403).json({ error: 'Transaction access requires an Admin or Store Manager.' });
      const input = transactionNoteInput(request.body, scope);
      if (!input) return response.status(400).json({ error: 'Enter a valid warehouse, account, note type, amount, reference and reason.' });
      let partyAccountId = '';
      if (request.body?.partyAccountId) {
        const party = await resolvePartyAccount(request.body.partyAccountId, input.account === 'sales' ? 'customer' : 'supplier');
        if (!party) return response.status(400).json({ error: 'Choose an active matching party account.' });
        partyAccountId = String(party._id); input.party = party.name;
      }
      const note = await TransactionNote.create({ ...input, partyAccountId, number: noteNumber(input.type),
        recordedById: request.user.id, recordedByName: request.user.name });
      return response.status(201).json({ note });
    } catch (error) { return next(error); }
  });
  app.post('/api/transactions/notes/:id/reverse', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = transactionScope(request.user);
      if (!scope) return response.status(403).json({ error: 'Transaction access requires an Admin or Store Manager.' });
      if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Note not found.' });
      const reason = String(request.body?.reason || '').trim();
      if (!reason || reason.length > 500) return response.status(400).json({ error: 'Enter a reversal reason up to 500 characters.' });
      const original = await TransactionNote.findOne({ _id: request.params.id, ...scope }).lean();
      if (!original) return response.status(404).json({ error: 'Note not found.' });
      if (original.reversesId || await TransactionNote.exists({ reversesId: String(original._id) }))
        return response.status(409).json({ error: 'This note cannot be reversed again.' });
      const type = original.type === 'credit' ? 'debit' : 'credit';
      const note = await TransactionNote.create({ type, account: original.account, warehouse: original.warehouse,
        amountPaise: original.amountPaise, reference: original.number, party: original.party, partyAccountId: original.partyAccountId, reason,
        number: noteNumber(type), reversesId: String(original._id), recordedById: request.user.id, recordedByName: request.user.name });
      return response.status(201).json({ note });
    } catch (error) { if (error.code === 11000) return response.status(409).json({ error: 'This note was already reversed.' }); return next(error); }
  });
}
