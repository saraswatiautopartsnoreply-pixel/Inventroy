import { createHash } from 'node:crypto';

const text = value => value == null ? '' : String(value);
const money = value => Number.isFinite(Number(value)) && value != null ? Math.round(Number(value) * 100) / 100 : null;
const factsOf = entries => entries.filter(([, value]) => value !== '' && value != null)
  .map(([label, value, format]) => ({ label, value: format === 'money' ? money(value) : text(value), format: format || 'text' }));
const sum = (rows, key) => rows.reduce((total, row) => total + Number(row[key] || 0), 0);
const line = (item, purchase = false) => ({ sku: text(item.sku), name: text(item.name || item.brand || item.sku),
  brand: text(item.brand),
  quantity: Number(item.quantity || 0), unit: text(item.unit || 'PCS'),
  unitPrice: money(purchase ? item.unitCost : item.unitPrice),
  amount: money(purchase ? Number(item.unitCost || 0) * Number(item.quantity || 0) : item.lineTotal) });
const payment = (row, side) => ({ side, method: text(row.method), reference: text(row.reference),
  date: row.receivedAt || row.recordedAt || null, amount: row.amountPaise != null ? Number(row.amountPaise) / 100 : money(row.amount) });

export function deletionPreview(type, row, extra = {}) {
  const reference = text(row.invoiceNumber || row.orderNumber || row.number || row.referenceId || row.reference || row.code || row.sku || row.name || row._id);
  let facts = [], items = [], payments = [], locations = [], warnings = [];
  if (type === 'sales') {
    items = (row.items || []).map(item => line(item));
    payments = (row.creditPayments || []).map(p => payment(p, 'Received'));
    facts = factsOf([['Invoice', row.invoiceNumber], ['Order', row.orderNumber], ['Customer', row.customer?.name],
      ['Phone', row.customer?.phone], ['Address', row.customer?.address], ['GSTIN', row.customer?.gstin],
      ['Warehouse', row.warehouse], ['Status', row.status], ['Payment status', row.paymentStatus],
      ['Payment method', row.paymentMethod], ['Total', row.total, 'money'], ['Received', row.amountPaid, 'money'],
      ['Outstanding', row.balanceDue, 'money'], ['Created by', row.createdByName], ['Created', row.createdAt],
      ['Linked returns', extra.returns], ['Packing media', extra.media], ['UPI requests', extra.upi]]);
  } else if (type === 'purchases') {
    items = (row.items?.length ? row.items : [row]).map(item => line(item, true));
    payments = [...(row.supplierPayments || []).map(p => payment(p, 'Paid to supplier')),
      ...(row.customerPayments || []).map(p => payment(p, 'Received from customer'))];
    facts = factsOf([['Purchase', row.number], ['Supplier', row.supplier], ['Customer', row.customer], ['Warehouse', row.warehouse],
      ['Status', row.status], ['Delivery', row.delivery], ['Supplier reference', row.supplierReference], ['Buyer address', row.customerAddress],
      ['Purchase total', sum(items, 'amount'), 'money'], ['Supplier paid', sum(payments.filter(p => p.side === 'Paid to supplier'), 'amount'), 'money'],
      ['Supplier outstanding', Math.max(0, sum(items, 'amount') - sum(payments.filter(p => p.side === 'Paid to supplier'), 'amount')), 'money'],
      ['Customer total', row.customerSaleTotal, 'money'], ['Created', row.createdAt], ['Linked returns', extra.returns]]);
  } else if (['links', 'orderLinks', 'upi'].includes(type)) {
    const link = type === 'orderLinks' ? row.paymentLink || {} : row;
    const amount = type === 'orderLinks' ? Number(link.amountPaise || 0) / 100 : Number(row.amountPaise || 0) / 100;
    const paid = type === 'orderLinks' ? Math.max(0, Number(row.amountPaid || 0) - Number(link.basePaid || 0))
      : type === 'links' ? Number(row.amountPaidPaise || 0) / 100 : row.status === 'verified' ? amount : 0;
    facts = factsOf([['Reference', type === 'orderLinks' ? link.id : row.referenceId || row.reference],
      ['Razorpay ID', type === 'links' ? row.razorpayId : ''],
      ['Customer / party', type === 'orderLinks' ? row.customer?.name : row.customer?.name || row.customerName],
      ['Description', row.description], ['Order', row.orderNumber], ['Warehouse', row.warehouse],
      ['Status', link.status], ['Requested amount', amount, 'money'],
      ['Paid on link', paid, 'money'], ['Remaining', Math.max(0, amount - paid), 'money'],
      ['Phone', row.customer?.phone || row.phone], ['Bank reference', row.bankReference],
      ['Created by', row.createdByName], ['Created', link.createdAt || row.createdAt]]);
    if (type === 'upi' && row.status === 'pending') warnings.push('A shared UPI QR or link cannot be revoked by deleting this record.');
  } else if (type === 'parties') {
    facts = factsOf([['Party', row.name], ['Account code', row.code], ['Type', row.type], ['Phone', row.phone],
      ['Email', row.email], ['GSTIN', row.gstin], ['Address', row.address], ['Active', row.active === false ? 'No' : 'Yes'],
      ['Linked sales', extra.sales], ['Linked purchases', extra.purchases], ['Account entries', extra.postings],
      ['Notes', extra.notes], ['Created', row.createdAt]]);
    if (Object.values(extra).some(Boolean)) warnings.push('This account has linked records. Remove those records before deleting the party.');
  } else if (type === 'products') {
    facts = factsOf([['SKU', row.sku], ['Product', row.name], ['Brand', row.brand], ['Category', row.category],
      ['Unit', row.unit], ['Selling price', row.price, 'money'], ['Cost', row.cost, 'money'], ['GST', row.gstRate == null ? '' : row.gstRate + '%'],
      ['On hand', sum(row.locations || [], 'qty')], ['Reserved', sum(row.locations || [], 'reserved')]]);
    locations = (row.locations || []).map(l => ({ warehouse: text(l.warehouse), rack: text(l.rack), qty: Number(l.qty || 0), reserved: Number(l.reserved || 0) }));
    warnings.push('Deleting a product removes its warehouse stock records.');
  } else if (['salePayments', 'purchasePayments'].includes(type)) {
    const p = extra.payment || {};
    payments = [payment(p, extra.side || 'Received')];
    facts = factsOf([['Document', row.invoiceNumber || row.number], ['Party', extra.side === 'Paid to supplier' ? row.supplier : row.customer?.name || row.customer],
      ['Warehouse', row.warehouse], ['Amount', payments[0].amount, 'money'], ['Method', p.method], ['Reference', p.reference]]);
  } else if (type === 'postings' || type === 'notes') {
    facts = factsOf([['Reference', reference], ['Party', extra.partyName || row.party], ['Type', row.kind || row.type],
      ['Account', row.account], ['Direction', row.side], ['Warehouse', row.warehouse],
      ['Amount', row.amountPaise != null ? row.amountPaise / 100 : null, 'money'], ['Method', row.method],
      ['Product SKU', row.returnItem?.sku], ['Returned quantity', row.returnItem?.quantity],
      ['Source document', row.returnItem?.sourceId], ['Reason', row.reason], ['Recorded by', row.createdByName || row.recordedByName],
      ['Date', row.date || row.createdAt]]);
  } else if (type === 'media') {
    facts = factsOf([['Product', row.productName], ['SKU', row.sku], ['Order', row.orderId], ['Packer', row.packerName],
      ['Warehouse', row.warehouse], ['Media type', row.mediaType], ['Created', row.createdAt]]);
  } else if (type === 'activity') {
    facts = factsOf([['Event', row.type], ['Order', row.orderNumber], ['Customer', row.customerName],
      ['Team member', row.actorName], ['Role', row.actorRole], ['Warehouse', row.warehouse],
      ['Search', row.searchQuery], ['Results', row.resultCount], ['Total', row.total, 'money'], ['Date', row.occurredAt || row.createdAt]]);
    items = (row.items || []).map(item => line(item));
  } else {
    facts = factsOf([['Reference', reference], ['Type', row.kind || row.type], ['Party', row.party || row.customerName],
      ['Warehouse', row.warehouse], ['Amount', row.amountPaise != null ? row.amountPaise / 100 : row.total, 'money'],
      ['Method', row.method], ['Reason', row.reason], ['Actor', row.actorName || row.recordedByName], ['Date', row.date || row.occurredAt || row.createdAt]]);
    items = (row.items || []).map(item => line(item));
  }
  if (['sales', 'purchases'].includes(type) && (extra.returns || extra.media || extra.upi))
    warnings.push('Linked returns, packing media or UPI requests must be removed before this document can be deleted.');
  const preview = { type, reference, facts, items, productCount: items.length,
    totalQuantity: sum(items, 'quantity'), payments, locations, warnings };
  return { ...preview, token: createHash('sha256').update(JSON.stringify(preview)).digest('hex') };
}
