import { StockTransfer } from '../models/StockTransfer.js';
import { AdminDeletion } from '../models/AdminDeletion.js';
import { UpiRequest } from '../models/UpiRequest.js';
import { removeReturnStock, applySalesReturnStock } from './party-returns.js';
import { deletionPreview } from './deletion-preview.js';

export const deletionTypes = {
  parties: 'Party accounts', sales: 'Sales / orders / invoices', purchases: 'Purchase invoices',
  notes: 'Credit and debit notes', postings: 'Account entries and returns',
  links: 'Razorpay payment links', orderLinks: 'Order Razorpay links', upi: 'Direct UPI requests', media: 'Packing photos and videos',
  products: 'Products', activity: 'Activity / sales history', salePayments: 'Sale / credit buyer payments', purchasePayments: 'Purchase payments',
};
const fail = (message, status = 409) => Object.assign(new Error(message), { status });
const id = row => String(row._id || row.id);
const activeLink = status => ['created', 'issued', 'partially_paid'].includes(status);
const snapshotOf = row => { const { image: _image, ...rest } = row; return rest; };

export function createAdminDeletionService(context) {
  const { Order, PurchaseEntry, PartyAccount, PartyPosting, TransactionNote, PaymentLink, PackingPhoto,
    Product, mongoose, adjustReservations, restoreDeductedStock, restoreOrderBackorders } = context;
  const models = { parties: PartyAccount, sales: Order, purchases: PurchaseEntry, notes: TransactionNote,
    postings: PartyPosting, links: PaymentLink, orderLinks: Order, upi: UpiRequest, media: PackingPhoto, products: Product, activity: context.ActivityEvent };
  const fields = 'code name type sku brand number orderNumber invoiceNumber customer supplier party reference referenceId description warehouse status total amountPaise amountPaidPaise amountPaid paymentLink orderId productName referenceId createdAt date kind side reason url razorpayId storageProvider storageFileId storageFileName locations creditPayments supplierPayments customerPayments customerAccountId supplierAccountId partyAccountId delivery items stockDeductedAt pendingUpiRequest';
  const label = row => row.invoiceNumber || row.orderNumber || row.number || row.code || row.referenceId || row.reference || row.sku || row.productName || row.name || id(row);
  const validId = value => mongoose.isValidObjectId(value);
  const get = async (model, recordId, session, projection) => {
    if (!validId(recordId)) throw fail('Record not found.', 404);
    const query = model.findById(recordId);
    if (session) query.session(session);
    if (projection) query.select(projection);
    return query.lean();
  };
  async function list(type, { search = '', page = 1 } = {}) {
    const size = 30, pattern = search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
    if (['salePayments', 'purchasePayments'].includes(type)) {
      const sales = type === 'salePayments', model = sales ? Order : PurchaseEntry;
      const arrays = sales ? ['creditPayments'] : ['supplierPayments', 'customerPayments'];
      const branches = arrays.map(field => [
        { $unwind: '$' + field },
        { $project: { parent: '$_id', payment: '$' + field, reference: sales ? '$invoiceNumber' : '$number',
          party: sales ? '$customer.name' : field === 'supplierPayments' ? '$supplier' : '$customer',
          warehouse: 1, side: { $literal: field }, createdAt: '$' + field + (sales ? '.receivedAt' : '.recordedAt') } },
      ]);
      const pipeline = [...branches[0], ...(branches[1] ? [{ $unionWith: { coll: model.collection.name, pipeline: branches[1] } }] : []),
        ...(pattern ? [{ $match: { $or: [{ reference: pattern }, { party: pattern }, { 'payment.reference': pattern }] } }] : []),
        { $sort: { createdAt: -1, parent: -1 } }, { $facet: { rows: [{ $skip: (page - 1) * size }, { $limit: size }], count: [{ $count: 'n' }] } }];
      const [result] = await model.aggregate(pipeline).option({ maxTimeMS: 8000 });
      return { items: result.rows.map(row => ({ id: `${row.parent}:${row.side}:${row.payment._id}`, reference: row.reference,
        party: row.party, warehouse: row.warehouse, amount: sales ? row.payment.amount : row.payment.amountPaise / 100,
        status: row.payment.method, date: row.createdAt })), total: result.count[0]?.n || 0, page };
    }
    const model = models[type];
    if (!model) throw fail('Unknown record type.', 400);
    const filter = { ...(type === 'orderLinks' ? { 'paymentLink.id': { $nin: ['', null] } } : {}),
      ...(pattern ? { $or: ['name', 'code', 'sku', 'number', 'orderNumber', 'invoiceNumber', 'customer.name',
        'supplier', 'party', 'reference', 'referenceId', 'description', 'productName'].map(field => ({ [field]: pattern })) } : {}) };
    const [rows, total] = await Promise.all([model.find(filter).select(fields).sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * size).limit(size).maxTimeMS(8000).lean(), model.countDocuments(filter).maxTimeMS(8000)]);
    return { items: rows.map(row => ({ id: id(row), reference: type === 'parties' ? row.name || label(row) : label(row), party: row.customer?.name || row.supplier || row.party || '',
      warehouse: row.warehouse || '', status: type === 'orderLinks' ? row.paymentLink?.status : row.status || row.kind || row.type || '', date: row.createdAt || row.date,
      amount: row.amountPaise != null ? row.amountPaise / 100 : row.total ?? row.amountPaid })), total, page };
  }

  async function preview(type, recordId) {
    if (!Object.hasOwn(deletionTypes, type)) throw fail('Unknown record type.', 400);
    if (['salePayments', 'purchasePayments'].includes(type)) {
      const [parentId, field, paymentId, extra] = recordId.split(':');
      const sale = type === 'salePayments';
      if (extra || !validId(parentId) || !validId(paymentId) || !(sale ? ['creditPayments'] : ['supplierPayments', 'customerPayments']).includes(field))
        throw fail('Payment not found.', 404);
      const row = await get(sale ? Order : PurchaseEntry, parentId);
      const payment = row?.[field]?.find(p => id(p) === paymentId);
      if (!payment) throw fail('Payment not found.', 404);
      return deletionPreview(type, row, { payment, side: field === 'supplierPayments' ? 'Paid to supplier' : 'Received' });
    }
    const row = await get(models[type], recordId, null, type === 'media' ? '-image' : undefined);
    if (!row) throw fail('Record not found.', 404);
    let extra = {};
    if (type === 'parties') {
      const [sales, purchases, postings, notes] = await Promise.all([
        Order.countDocuments({ customerAccountId: recordId }),
        PurchaseEntry.countDocuments({ $or: [{ supplierAccountId: recordId }, { customerAccountId: recordId }] }),
        PartyPosting.countDocuments({ accountId: recordId }), TransactionNote.countDocuments({ partyAccountId: recordId }),
      ]);
      extra = { sales, purchases, postings, notes };
    }
    if (type === 'sales' || type === 'purchases') {
      const [returns, media, upi] = await Promise.all([
        PartyPosting.countDocuments({ 'returnItem.sourceType': type, 'returnItem.sourceId': recordId }),
        type === 'sales' ? PackingPhoto.countDocuments({ orderId: recordId }) : 0,
        type === 'sales' ? UpiRequest.countDocuments({ orderId: recordId }) : 0,
      ]);
      extra = { returns, media, upi };
    }
    if (type === 'postings' || type === 'notes') {
      const accountId = row.accountId || row.partyAccountId;
      if (accountId && validId(accountId)) {
        const account = await get(PartyAccount, accountId);
        extra.partyName = account?.name || '';
      }
    }
    return deletionPreview(type, row, extra);
  }

  async function confirmDeleteRecord(type, recordId, options, actor) {
    const current = await preview(type, recordId);
    if (!options.previewToken || options.previewToken !== current.token)
      throw fail('This record changed or the preview expired. Reopen the deletion preview and review it again.');
    return deleteRecord(type, recordId, options, actor);
  }

  // Provider cancellation must complete before the local record can be removed.
  async function cancelProviderLink(type, recordId, confirmed) {
    if (!['sales', 'links', 'orderLinks'].includes(type)) return;
    const row = await get(models[type], recordId);
    if (!row) throw fail('Record not found.', 404);
    const orderLink = type !== 'links';
    const link = orderLink ? row.paymentLink : row;
    if (!activeLink(link?.status)) return;
    if (!confirmed) throw fail('Confirm cancellation of the active Razorpay link first.');
    if (link.status === 'partially_paid') throw fail('Reconcile this partially paid Razorpay link before deleting.');
    const { razorpay } = context.getIntegrationConfig();
    if (!razorpay.keyId || !razorpay.keySecret) throw fail('Configure Razorpay to cancel the active link.');
    const providerId = orderLink ? link.id : link.razorpayId;
    if (!/^plink_[A-Za-z0-9]+$/.test(providerId || '')) throw fail('Invalid Razorpay link reference.');
    const response = await fetch(`https://api.razorpay.com/v1/payment_links/${providerId}/cancel`, { method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${razorpay.keyId}:${razorpay.keySecret}`).toString('base64') }, signal: AbortSignal.timeout(20000) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.status !== 'cancelled') throw fail('Razorpay did not confirm cancellation. Refresh its status before deleting.');
    const filter = orderLink ? { _id: recordId, 'paymentLink.id': providerId } : { _id: recordId, razorpayId: providerId };
    await models[type].updateOne(filter, { $set: orderLink ? { 'paymentLink.status': 'cancelled' } : { status: 'cancelled' } });
  }

  async function deleteRecord(type, recordId, options, actor) {
    if (!Object.hasOwn(deletionTypes, type)) throw fail('Unknown record type.', 400);
    const reason = String(options.reason || '').trim();
    options = { restoreStock: options.restoreStock === true, cancelProvider: options.cancelProvider === true };
    if (!reason || reason.length > 500) throw fail('Enter a deletion reason of up to 500 characters.', 400);
    if (type === 'sales') {
      const row = await get(Order, recordId);
      if (!row) throw fail('Record not found.', 404);
      if (await PartyPosting.exists({ 'returnItem.sourceType': 'sales', 'returnItem.sourceId': recordId })
        || await UpiRequest.exists({ orderId: recordId }) || await PackingPhoto.exists({ orderId: recordId }))
        throw fail('Remove linked returns, UPI requests and packing media first.');
      if (row.pendingUpiRequest || await Order.exists({ _id: recordId, 'paymentLinkLock.until': { $gt: new Date() } }))
        throw fail('Resolve active payment requests first.');
    }
    await cancelProviderLink(type, recordId, options.cancelProvider === true);
    const session = await mongoose.startSession();
    let audit, media;
    try {
      await session.withTransaction(async () => {
        if (['salePayments', 'purchasePayments'].includes(type)) {
          const [parentId, field, paymentId, extra] = recordId.split(':');
          const sale = type === 'salePayments';
          if (extra || !validId(parentId) || !validId(paymentId) || !(sale ? ['creditPayments'] : ['supplierPayments', 'customerPayments']).includes(field))
            throw fail('Payment not found.', 404);
          const model = sale ? Order : PurchaseEntry;
          const parent = await get(model, parentId, session);
          const payment = parent?.[field]?.find(p => id(p) === paymentId);
          if (!payment) throw fail('Payment not found.', 404);
          if (sale && activeLink(parent.paymentLink?.status)) throw fail('Cancel or reconcile the active Razorpay link first.');
          if (sale && parent.paymentLink?.id && payment.reference !== parent.paymentLink.id)
            throw fail('Remove the current order link before deleting an earlier payment.');
          const update = { $pull: { [field]: { _id: paymentId } } };
          if (sale) {
            const amountPaid = Math.round((Number(parent.amountPaid || 0) - Number(payment.amount)) * 100) / 100;
            if (amountPaid < 0) throw fail('Payment totals need reconciliation.');
            const balanceDue = Math.round((Number(parent.total) - amountPaid) * 100) / 100;
            update.$set = { amountPaid, balanceDue, paymentStatus: balanceDue === 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'unpaid', creditSale: true };
            if (payment.method === 'razorpay' && payment.reference && payment.reference === parent.paymentLink?.id) update.$set.paymentLink = { id: '', url: '', status: 'cancelled', amountPaise: 0, basePaid: 0 };
          } else update.$inc = { settlementVersion: 1 };
          const changed = await model.updateOne({ _id: parentId, [field + '._id']: paymentId }, update, { session });
          if (!changed.modifiedCount) throw fail('Payment changed. Refresh and try again.');
          [audit] = await AdminDeletion.create([{ type, recordId, reference: label(parent), reason, actorId: actor.id,
            actorName: actor.name, snapshot: payment, options }], { session });
          return;
        }
        const model = models[type], row = await get(model, recordId, session);
        if (!row) throw fail('Record not found.', 404);
        if (type === 'orderLinks') {
          if (!row.paymentLink?.id) throw fail('Order link not found.', 404);
          if (activeLink(row.paymentLink.status)) throw fail('Cancel or reconcile the active link first.');
          [audit] = await AdminDeletion.create([{ type, recordId, reference: label(row), reason, actorId: actor.id,
            actorName: actor.name, snapshot: row.paymentLink, options }], { session });
          await Order.updateOne({ _id: recordId, 'paymentLink.id': row.paymentLink.id },
            { $set: { paymentLink: { id: '', url: '', status: '', amountPaise: 0, basePaid: 0 } } }, { session });
          return;
        }
        if (type === 'parties') {
          if (await Order.exists({ customerAccountId: recordId }).session(session)
            || await PurchaseEntry.exists({ $or: [{ supplierAccountId: recordId }, { customerAccountId: recordId }] }).session(session)
            || await PartyPosting.exists({ accountId: recordId }).session(session)
            || await TransactionNote.exists({ partyAccountId: recordId }).session(session))
            throw fail('This party has linked documents or entries. Remove those records first.');
        }
        if (type === 'sales' || type === 'purchases') {
          const sourceType = type === 'sales' ? 'sales' : 'purchases';
          if (await PartyPosting.exists({ 'returnItem.sourceType': sourceType, 'returnItem.sourceId': recordId }).session(session))
            throw fail('Remove linked return entries first.');
          if (type === 'sales' && await UpiRequest.exists({ orderId: recordId }).session(session)) throw fail('Remove linked UPI requests first.');
          if (type === 'sales' && await PackingPhoto.exists({ orderId: recordId }).session(session)) throw fail('Remove linked packing media first.');
        }
        if (type === 'sales') {
          if (await Order.exists({ _id: recordId, 'paymentLinkLock.until': { $gt: new Date() } }).session(session)) throw fail('A payment link is being created. Try again shortly.');
          if (activeLink(row.paymentLink?.status) || row.pendingUpiRequest) throw fail('Resolve active payment requests first.');
          if (row.status !== 'cancelled') {
            const deducted = Boolean(row.stockDeductedAt) || ['packed', 'shipped', 'completed'].includes(row.status);
            if (deducted && options.restoreStock) {
              await restoreDeductedStock(row, session); await restoreOrderBackorders(row, session);
            } else if (!deducted && ['ready_to_pack', 'accepted', 'packing', 'pending_approval'].includes(row.status)) {
              if (['accepted', 'packing'].includes(row.status)) await adjustReservations(row, -1, session);
              await restoreOrderBackorders(row, session);
            }
          }
          await context.ActivityEvent.deleteMany({ orderId: recordId, type: { $in: ['sale_created', 'order_packed'] } }, { session });
        }
        if (type === 'purchases' && options.restoreStock && ['received', 'direct_sent'].includes(row.status)) {
          for (const line of row.items?.length ? row.items : [row]) {
            const qty = row.delivery === 'direct' ? Number(line.quantity) - Number(line.customerQuantity ?? line.quantity) : Number(line.quantity);
            if (!qty) continue;
            const product = line.productId ? await Product.findById(line.productId).session(session) : await Product.findOne({ sku: line.sku }).session(session);
            const location = product?.locations.find(l => l.warehouse === row.warehouse && (l.rack || '') === (row.rack || ''));
            if (!location || Number(location.qty) - Number(location.reserved || 0) < qty) throw fail(`Received stock for ${line.sku} is no longer available at its original rack.`);
            location.qty -= qty; await product.save({ session });
          }
        }
        if (type === 'products') {
          if (row.locations?.some(l => Number(l.reserved || 0) > 0) || await Order.exists({ 'items.productId': row._id,
            status: { $in: ['pending_approval', 'ready_to_pack', 'accepted', 'packing'] } }).session(session)) throw fail('This product is used by an open order. Resolve that order first.');
          if (await StockTransfer.exists({ status: 'pending', 'items.productId': recordId }).session(session)) throw fail('Resolve pending stock transfers for this product first.');
          if (await PartyPosting.exists({ 'returnItem.sku': row.sku }).session(session)) throw fail('Remove linked return entries first.');
        }
        if (type === 'notes' && await TransactionNote.exists({ reversesId: recordId }).session(session)) throw fail('Remove the reversing note first.');
        if (type === 'postings') {
          if (await PartyPosting.exists({ reversesId: recordId }).session(session)) throw fail('Remove the reversing entry first.');
          if (['sales_return', 'purchase_return'].includes(row.kind) && row.returnItem?.quantity) {
            const product = await Product.findOne({ sku: row.returnItem.sku }).session(session);
            if (!product) throw fail('Return product is missing. Restore it before removing the return.');
            if (row.kind === 'sales_return') {
              if (!removeReturnStock(product, row.warehouse, row.returnItem.quantity)) throw fail('Returned stock is no longer available.');
            } else applySalesReturnStock(product, row.warehouse, row.returnItem.quantity);
            await product.save({ session });
          }
        }
        if (type === 'upi' && row.orderId && validId(row.orderId))
          await Order.updateOne({ _id: row.orderId, pendingUpiRequest: row.reference }, { $set: { pendingUpiRequest: '' } }, { session });
        if (type === 'media') media = row;
        [audit] = await AdminDeletion.create([{ type, recordId, reference: label(row), reason, actorId: actor.id,
          actorName: actor.name, snapshot: snapshotOf(row), options, mediaCleanup: media?.storageProvider === 'backblaze' ? 'pending' : 'none' }], { session });
        const deleted = await model.deleteOne({ _id: recordId }, { session });
        if (!deleted.deletedCount) throw fail('Record changed. Refresh and try again.');
      });
    } finally { await session.endSession(); }
    let cleanupPending = false;
    if (media?.storageProvider === 'backblaze') {
      try { await context.deleteBackblazeMedia(media.storageFileId, media.storageFileName); await AdminDeletion.updateOne({ _id: audit._id }, { mediaCleanup: 'done' }); }
      catch { cleanupPending = true; }
    }
    if (['sales', 'purchases', 'postings', 'products'].includes(type)) await context.invalidateSearchCache({ productMetadataChanged: type === 'products' });
    return { deleted: true, auditId: id(audit), cleanupPending };
  }
  return { list, preview, confirmDeleteRecord, deleteRecord };
}
