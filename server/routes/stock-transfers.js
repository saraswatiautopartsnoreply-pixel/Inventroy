import { randomUUID } from 'node:crypto';
import { StockTransfer } from '../models/StockTransfer.js';
import { applyTransferPlan, canActAt, planTransfer, receiptInput, transferFailure, transferInput, transferManager } from '../services/stock-transfers.js';

const view = entry => {
  const data = entry.toObject ? entry.toObject() : entry;
  return { ...data, id: String(data._id || data.id), _id: undefined };
};

export function registerStockTransferRoutes(context) {
  const { app, requireAuth, requireManager, Product, mongoose, invalidateSearchCache } = context;
  const demoTransfers = [], demoLocks = new Set();
  const isMongo = () => context.dataSource === 'mongodb';
  const scope = user => user.role === 'Admin' ? {} : { $or: [{ source: user.warehouse }, { destination: user.warehouse }] };
  const authorize = user => {
    if (!transferManager(user)) throw transferFailure('A warehouse-assigned store manager or admin is required.', 403);
  };
  const findProduct = async (id, session) => {
    if (!isMongo()) return context.demoProductStore.find(p => String(p.id || p._id) === id);
    if (!mongoose.isValidObjectId(id)) return null;
    const query = Product.findById(id);
    if (session) query.session(session);
    return query;
  };
  const findTransfer = async (id, session) => {
    if (!isMongo()) return demoTransfers.find(t => t.id === id);
    if (!mongoose.isValidObjectId(id)) return null;
    const query = StockTransfer.findById(id);
    if (session) query.session(session);
    return query;
  };
  app.get('/api/stock-transfers', requireAuth, requireManager, async (request, response, next) => {
    try {
      authorize(request.user);
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1)), limit = 30;
      const status = ['pending', 'received', 'rejected', 'cancelled'].includes(request.query.status) ? request.query.status : '';
      const direction = ['send', 'receive'].includes(request.query.direction) ? request.query.direction : '';
      const side = direction === 'send' ? 'source' : direction === 'receive' ? 'destination' : '';
      const filter = { ...scope(request.user), ...(side && request.user.role !== 'Admin' ? { [side]: request.user.warehouse } : {}), ...(status ? { status } : {}) };
      let items, total;
      if (isMongo()) {
        [items, total] = await Promise.all([
          StockTransfer.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          StockTransfer.countDocuments(filter),
        ]);
      } else {
        const all = demoTransfers.filter(t => (request.user.role === 'Admin' || [t.source, t.destination].includes(request.user.warehouse))
          && (!side || request.user.role === 'Admin' || t[side] === request.user.warehouse) && (!status || t.status === status));
        total = all.length; items = all.slice((page - 1) * limit, page * limit);
      }
      response.set('Cache-Control', 'private, no-store');
      return response.json({ items: items.map(view), page, total, pages: Math.max(1, Math.ceil(total / limit)) });
    } catch (error) { return next(error); }
  });
  app.post('/api/stock-transfers', requireAuth, requireManager, async (request, response, next) => {
    try {
      const input = transferInput(request.body, request.user);
      const items = [];
      for (const line of input.items) {
        const product = await findProduct(line.productId);
        if (!product) throw transferFailure('A selected product was not found.', 404);
        planTransfer(product, input.source, input.destination, line.quantity);
        items.push({ ...line, sku: product.sku, brand: product.brand, name: product.name || '', unit: product.unit || 'PCS' });
      }
      const entry = { ...input, items, number: 'TR-' + randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase(),
        status: 'pending', createdById: request.user.id, createdByName: request.user.name };
      const saved = isMongo() ? await StockTransfer.create(entry) : { ...entry, id: randomUUID(), createdAt: new Date() };
      if (!isMongo()) demoTransfers.unshift(saved);
      return response.status(201).json({ transfer: view(saved) });
    } catch (error) { return next(error); }
  });
  app.post('/api/stock-transfers/:id/review', requireAuth, requireManager, async (request, response, next) => {
    let locked = false;
    try {
      authorize(request.user);
      const action = request.body?.action;
      if (!['receive', 'reject', 'cancel'].includes(action)) throw transferFailure('Choose a valid action.', 400);
      const note = String(request.body?.note || '').trim().slice(0, 1000);
      if (action === 'reject' && !note) throw transferFailure('Enter a reason for rejecting this transfer.', 400);
      if (!isMongo()) {
        if (demoLocks.has(request.params.id)) throw transferFailure('This transfer is being reviewed.');
        demoLocks.add(request.params.id); locked = true;
      }
      const review = async session => {
        const entry = await findTransfer(request.params.id, session);
        if (!entry) throw transferFailure('Transfer not found.', 404);
        const warehouse = action === 'cancel' ? entry.source : entry.destination;
        if (!canActAt(request.user, warehouse)) throw transferFailure('This warehouse cannot perform that action.', 403);
        if (entry.status !== 'pending') throw transferFailure('This transfer has already been reviewed.');
        if (action === 'receive') {
          const racks = receiptInput(entry, request.body);
          const prepared = [];
          for (const [index, line] of entry.items.entries()) {
            const product = await findProduct(line.productId, session);
            const plan = planTransfer(product, entry.source, entry.destination, line.quantity, racks[index]);
            prepared.push({ product, plan, line });
          }
          for (const { product, plan, line } of prepared) {
            applyTransferPlan(product, plan, line.quantity);
            line.destinationRack = plan.destinationRack;
            line.allocations = plan.allocations.map(({ rack, quantity }) => ({ rack, quantity }));
            if (session) await product.save({ session });
          }
        }
        Object.assign(entry, { status: { receive: 'received', reject: 'rejected', cancel: 'cancelled' }[action],
          reviewNote: note, reviewedById: request.user.id, reviewedByName: request.user.name, reviewedAt: new Date() });
        if (session) await entry.save({ session });
        return view(entry);
      };
      let result;
      if (isMongo()) {
        const session = await mongoose.startSession();
        try { await session.withTransaction(async () => { result = await review(session); }); }
        finally { await session.endSession(); }
      } else result = await review(null);
      if (action === 'receive') await invalidateSearchCache();
      return response.json({ transfer: result });
    } catch (error) { return next(error); }
    finally { if (locked) demoLocks.delete(request.params.id); }
  });
}
