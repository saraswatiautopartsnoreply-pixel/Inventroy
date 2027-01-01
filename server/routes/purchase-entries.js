import { randomUUID } from 'node:crypto';
import { resolvePartyAccount } from '../services/party-account-store.js';
import { purchaseCatalogPricing, purchaseOnlyInput, purchasePaymentInput, purchaseScope, purchaseSettlement, purchaseTermsInput, receivePurchaseStock } from '../services/purchase-entries.js';

const failure = (message, status = 409) => Object.assign(new Error(message), { status });
const sameBrand = (left, right) => String(left || '').trim().toUpperCase() === String(right || '').trim().toUpperCase();
const view = entry => { const data = entry.toObject ? entry.toObject() : entry; return { ...data, id: String(data._id || data.id), _id: undefined, settlement: purchaseSettlement(data) }; };

export function registerPurchaseRoutes(context) {
  const demoReviews = new Set();
  const { app, requireAuth, requireInquiry, Product, ProductCounter, PurchaseEntry, mongoose, findProductBySku,
    reserveProductNumbers, nextDemoProductNumber, validateProduct, invalidateSearchCache } = context;
  const scopeFor = (request, response) => {
    const scope = purchaseScope(request.user);
    if (!scope) response.status(403).json({ error: 'Purchase access required.' });
    return scope;
  };
  const findEntry = async (id, scope, session) => {
    if (context.dataSource === 'mongodb') {
      if (!mongoose.isValidObjectId(id)) return null;
      const query = PurchaseEntry.findOne({ _id: id, ...scope });
      if (session) query.session(session);
      return query;
    }
    return context.demoPurchases.find(entry => entry.id === id && Object.entries(scope).every(([key, value]) => entry[key] === value));
  };
  app.get('/api/purchases', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = scopeFor(request, response); if (!scope) return;
      const status = ['pending', 'received', 'direct_sent', 'rejected'].includes(request.query.status) ? request.query.status : '';
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1)), limit = 30;
      const filter = { ...scope, ...(status ? { status } : {}) };
      let items, total;
      if (context.dataSource === 'mongodb') {
        [items, total] = await Promise.all([PurchaseEntry.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), PurchaseEntry.countDocuments(filter)]);
      } else {
        const all = context.demoPurchases.filter(entry => Object.entries(filter).every(([key, value]) => entry[key] === value)).toSorted((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        total = all.length; items = all.slice((page - 1) * limit, page * limit);
      }
      response.set('Cache-Control', 'private, no-store');
      return response.json({ items: items.map(view), page, pages: Math.max(1, Math.ceil(total / limit)), total });
    } catch (error) { return next(error); }
  });
  app.post('/api/purchases', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      if (!scopeFor(request, response)) return;
      const supplier = await (context.resolvePartyAccount || resolvePartyAccount)(request.body?.supplierAccountId, 'supplier');
      if (!supplier) return response.status(400).json({ error: 'Choose an active supplier from Accounts.' });
      const input = purchaseOnlyInput({ ...request.body, supplier: supplier.name }, request.user);
      if (input.error) return response.status(400).json({ error: input.error });
      const lines = input.value.items || [input.value];
      for (const line of lines) {
        const product = await findProductBySku(line.sku);
        if (product?.active === false) return response.status(409).json({ error: `${line.sku} is inactive. Ask a manager to reactivate it first.` });
        if (product && !sameBrand(product.brand, line.brand)) return response.status(409).json({ error: `${line.sku} belongs to a different brand.` });
        if (product) Object.assign(line, { name: product.name, category: product.category, unit: product.unit });
      }
      const entry = { ...input.value, supplierAccountId: String(supplier._id),
        number: 'PUR-' + randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(), status: 'pending',
        createdById: request.user.id, createdByName: request.user.name };
      const saved = context.dataSource === 'mongodb' ? await PurchaseEntry.create(entry)
        : { ...entry, id: randomUUID(), createdAt: new Date(), updatedAt: new Date() };
      if (context.dataSource !== 'mongodb') context.demoPurchases.unshift(saved);
      return response.status(201).json({ purchase: view(saved) });
    } catch (error) { return next(error); }
  });
  app.post('/api/purchases/:id/review', requireAuth, context.requireManager, async (request, response, next) => {
    let demoLocked = false;
    try {
      const scope = purchaseScope(request.user);
      if (!scope || !['Admin', 'Store Manager'].includes(request.user.role)) return response.status(403).json({ error: 'Manager access required.' });
      const action = request.body?.action;
      if (!['confirm', 'reject'].includes(action)) return response.status(400).json({ error: 'Choose confirm or reject.' });
      const rack = String(request.body?.rack || '').trim().slice(0, 120);
      if ([...rack].some(char => char.charCodeAt(0) < 32 || '<>'.includes(char)) || rack.toUpperCase() === 'BACKORDER') return response.status(400).json({ error: 'Enter a valid rack or leave it blank.' });
      if (context.dataSource !== 'mongodb') {
        if (demoReviews.has(request.params.id)) return response.status(409).json({ error: 'This purchase is being reviewed.' });
        demoReviews.add(request.params.id); demoLocked = true;
      }
      const note = String(request.body?.note || '').trim().slice(0, 1000);
      const initial = await findEntry(request.params.id, scope);
      if (!initial) return response.status(404).json({ error: 'Purchase not found.' });
      if (initial.status !== 'pending') return response.status(409).json({ error: 'This purchase has already been reviewed.' });
      const initialLines = initial.items?.length ? initial.items : [initial];
      let missing = 0;
      if (action === 'confirm') for (const line of initialLines) if (!(await findProductBySku(line.sku))) missing++;
      const numbers = missing ? context.dataSource === 'mongodb' ? await reserveProductNumbers(missing)
        : Array.from({ length: missing }, (_, index) => nextDemoProductNumber() + index) : [];
      const review = async session => {
        const entry = await findEntry(request.params.id, scope, session);
        if (!entry || entry.status !== 'pending') throw failure('This purchase has already been reviewed.');
        let supplierPayment;
        if (action === 'confirm' && request.body?.supplierPayment != null) {
          const input = purchasePaymentInput(request.body.supplierPayment, purchaseSettlement(entry).supplier.duePaise);
          if (input.error) throw failure(input.error, 400);
          supplierPayment = { ...input.value, requestId: randomUUID(), recordedById: request.user.id,
            recordedByName: request.user.name, recordedAt: new Date() };
        }
        if (action === 'confirm') {
          if (session) await ProductCounter.updateOne({ _id: 'purchase-approvals' }, { $inc: { value: 1 } }, { upsert: true, session });
          const lines = entry.items?.length ? entry.items : [entry];
          const prepared = [];
          for (const line of lines) {
            const product = session ? await findProductBySku(line.sku, session) : context.demoProductStore.find(item => item.sku === line.sku);
            if (product?.active === false) throw failure(`${line.sku} is inactive. Reactivate it before confirming.`);
            if (product && !sameBrand(product.brand, line.brand)) throw failure(`${line.sku} belongs to a different brand.`);
            const pricing = entry.items?.length && entry.customerSaleTotal != null
              ? { price: Number(line.customerUnitPrice || 0), priceIncludesGst: true } : purchaseCatalogPricing(entry);
            const data = product ? null : validateProduct({ sku: line.sku, brand: line.brand, name: line.name, category: line.category,
              unit: line.unit, oe: line.oe, gstRate: line.gstRate, ...pricing, cost: line.unitCost, locations: [] });
            prepared.push({ line, product, data });
          }
          let numberIndex = 0;
          for (const part of prepared) {
            const { line } = part;
            let { product, data } = part;
            if (!product) {
              const number = numbers[numberIndex++];
              if (!number) throw failure('The catalog changed. Refresh and try again.');
              product = session ? (await Product.create([{ ...data, productNumber: number }], { session }))[0]
                : { ...data, id: randomUUID(), productNumber: number };
              if (!session) context.demoProductStore.unshift(product);
            }
            const storeQuantity = entry.delivery === 'direct'
              ? Number(line.quantity) - Number(line.customerQuantity ?? line.quantity) : Number(line.quantity);
            if (storeQuantity > 0) receivePurchaseStock(product, { delivery: 'store', warehouse: entry.warehouse, quantity: storeQuantity }, rack);
            if (session) await product.save({ session });
            line.productId = String(product._id || product.id);
          }
          entry.productId = lines[0].productId;
          entry.rack = rack;
          entry.status = entry.delivery === 'store' ? 'received' : 'direct_sent';
          if (supplierPayment) {
            (entry.supplierPayments ||= []).push(supplierPayment);
            entry.settlementVersion = Number(entry.settlementVersion || 0) + 1;
          }
        } else entry.status = 'rejected';
        Object.assign(entry, { reviewedById: request.user.id, reviewedByName: request.user.name, reviewedAt: new Date(), reviewNote: note });
        if (session) await entry.save({ session });
        return view(entry);
      };
      let result;
      if (context.dataSource === 'mongodb') {
        const session = await mongoose.startSession();
        try { await session.withTransaction(async () => { result = await review(session); }); }
        finally { await session.endSession(); }
      } else result = await review(null);
      if (action === 'confirm') await invalidateSearchCache({ productMetadataChanged: true });
      return response.json({ purchase: result });
    } catch (error) { return next(error); }
    finally { if (demoLocked) demoReviews.delete(request.params.id); }
  });
  const versionFilter = entry => Number(entry.settlementVersion || 0) === 0
    ? { $in: [0, null] } : Number(entry.settlementVersion);
  app.patch('/api/purchases/:id/terms', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const scope = scopeFor(request, response); if (!scope) return;
      const input = purchaseTermsInput(request.body);
      if (input.error) return response.status(400).json({ error: input.error });
      if (!input.value.supplier) return response.status(400).json({ error: 'Enter the supplier name.' });
      const entry = await findEntry(request.params.id, scope);
      if (!entry) return response.status(404).json({ error: 'Purchase not found.' });
      if (entry.supplierAccountId && input.value.supplier !== entry.supplier)
        return response.status(409).json({ error: 'The supplier is linked to an account and cannot be changed.' });
      if (entry.status === 'rejected') return response.status(409).json({ error: 'Rejected purchases cannot be changed.' });
      if (!entry.customer && entry.customerSaleTotal == null && (input.value.customer || input.value.customerSaleTotal != null
        || input.value.customerAddress || input.value.customerDueDate))
        return response.status(400).json({ error: 'Customer details belong in a sales order.' });
      if (entry.items?.length) {
        const total = entry.items.reduce((sum, line) => sum + Math.round(Number(line.customerUnitPrice || 0) * 100) * Number(line.customerQuantity || 0), 0);
        input.value.customerSaleTotal = total ? total / 100 : null;
        if (total && !input.value.customer) return response.status(400).json({ error: 'Enter the customer name.' });
      }
      if (entry.delivery === 'direct' && !input.value.customer) return response.status(400).json({ error: 'Enter the direct-delivery customer.' });
      const current = purchaseSettlement(entry);
      if ((current.supplier.paidPaise && input.value.supplier !== (entry.supplier || ''))
        || (current.customer.paidPaise && input.value.customer !== (entry.customer || ''))
        || (current.customer.paidPaise && (input.value.customerSaleTotal == null || Math.round(input.value.customerSaleTotal * 100) < current.customer.paidPaise))) {
        return response.status(409).json({ error: 'Recorded payments prevent changing the party or reducing the customer total below payments received.' });
      }
      let updated;
      if (context.dataSource === 'mongodb') {
        updated = await PurchaseEntry.findOneAndUpdate({ _id: entry._id, ...scope, settlementVersion: versionFilter(entry), status: { $ne: 'rejected' } },
          { $set: input.value, $inc: { settlementVersion: 1 } }, { new: true, runValidators: true }).lean();
        if (!updated) return response.status(409).json({ error: 'Payment details changed. Refresh and try again.' });
      } else {
        Object.assign(entry, input.value, { settlementVersion: Number(entry.settlementVersion || 0) + 1 }); updated = entry;
      }
      return response.json({ purchase: view(updated) });
    } catch (error) { return next(error); }
  });
  app.post('/api/purchases/:id/payments', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const side = request.body?.side;
      if (!['supplier', 'customer'].includes(side)) return response.status(400).json({ error: 'Choose supplier or customer.' });
      const accountId = String(request.body?.accountId || '');
      const accountAccess = ['Admin', 'Store Manager'].includes(request.user.role) && /^[a-f\d]{24}$/i.test(accountId);
      const scope = accountAccess ? {} : scopeFor(request, response); if (!scope) return;
      const entry = await findEntry(request.params.id, accountAccess ? {} : scope);
      if (!entry || (accountAccess && String(entry[side + 'AccountId']) !== accountId)) return response.status(404).json({ error: 'Purchase not found.' });
      if (!['received', 'direct_sent'].includes(entry.status)) return response.status(409).json({ error: 'Confirm the purchase before recording payments.' });
      const requestId = String(request.body?.requestId || '');
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId)) return response.status(400).json({ error: 'A valid payment request ID is required.' });
      const key = side === 'supplier' ? 'supplierPayments' : 'customerPayments';
      const previous = (entry[key] || []).find(payment => payment.requestId === requestId);
      if (previous) {
        const retry = purchasePaymentInput(request.body, previous.amountPaise);
        if (retry.error || retry.value.amountPaise !== previous.amountPaise || retry.value.method !== previous.method || retry.value.reference !== (previous.reference || '')) {
          return response.status(409).json({ error: 'This payment request ID was already used for different details.' });
        }
        return response.json({ purchase: view(entry) });
      }
      const balance = purchaseSettlement(entry)[side];
      if (!entry[side] || balance.duePaise == null) return response.status(400).json({ error: 'Add the party and its total in payment details first.' });
      const input = purchasePaymentInput(request.body, balance.duePaise);
      if (input.error) return response.status(400).json({ error: input.error });
      const payment = { ...input.value, requestId, recordedById: request.user.id, recordedByName: request.user.name, recordedAt: new Date() };
      let updated;
      if (context.dataSource === 'mongodb') {
        updated = await PurchaseEntry.findOneAndUpdate({ _id: entry._id, ...(accountAccess ? { [side + 'AccountId']: accountId } : scope), settlementVersion: versionFilter(entry), status: { $in: ['received', 'direct_sent'] } },
          { $push: { [key]: payment }, $inc: { settlementVersion: 1 } }, { new: true, runValidators: true }).lean();
        if (!updated) return response.status(409).json({ error: 'Payment details changed. Refresh and try again.' });
      } else {
        (entry[key] ||= []).push(payment); entry.settlementVersion = Number(entry.settlementVersion || 0) + 1; updated = entry;
      }
      return response.json({ purchase: view(updated) });
    } catch (error) { return next(error); }
  });
}
