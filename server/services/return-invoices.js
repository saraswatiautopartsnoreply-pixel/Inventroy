export const returnKindFor = type => type === 'sales' ? 'sales_return' : type === 'purchases' ? 'purchase_return' : '';

export function returnInvoiceNumber(posting) {
  if (!['sales_return', 'purchase_return'].includes(posting.kind)) return '';
  if (posting.returnInvoiceNumber) return posting.returnInvoiceNumber;
  const id = String(posting._id || posting.id || '').toUpperCase();
  const date = new Date(posting.date);
  if (!/^[0-9A-F]{24}$/.test(id) || !Number.isFinite(+date)) return '';
  const day = new Date(+date + 330 * 60000).toISOString().slice(0, 10).replaceAll('-', '');
  return (posting.kind === 'sales_return' ? 'SR-' : 'PR-') + day + '-' + id;
}

export function returnInvoiceView(posting, account, source) {
  const item = posting.returnItem || {};
  const lines = source?.items?.length ? source.items : source ? [source] : [];
  const line = lines[item.lineIndex] || {};
  const quantity = Number(item.quantity || 0);
  const total = Number(posting.amountPaise || 0) / 100;
  return {
    id: String(posting._id || posting.id), reference: returnInvoiceNumber(posting),
    sourceReference: posting.reference || source?.invoiceNumber || source?.number || source?.orderNumber || '',
    sourceType: item.sourceType, sourceId: item.sourceId, accountId: posting.accountId,
    party: account?.name || '', warehouse: posting.warehouse, date: posting.date,
    reason: posting.reason, recordedBy: posting.createdByName, total,
    item: { sku: item.sku || line.sku || '', name: line.name || item.sku || line.sku || 'Returned item',
      brand: line.brand || '', quantity, unit: line.sellUnit || line.unit || 'PCS',
      unitPrice: quantity ? total / quantity : 0, lineTotal: total },
  };
}
