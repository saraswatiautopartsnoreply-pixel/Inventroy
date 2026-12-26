import { receivePurchaseStock } from './purchase-entries.js';

const paise = value => Math.round(Number(value || 0) * 100);
export const returnKinds = ['sales_return', 'purchase_return'];
export function returnLines(source, type, previous = []) {
  const raw = type === 'sales' ? source.items || [] : source.items?.length ? source.items : [source];
  const weights = raw.map(line => type === 'sales' ? paise(line.lineTotal) : paise(line.unitCost) * Number(line.quantity || 0));
  const sum = weights.reduce((a, b) => a + b, 0);
  let accumulated = 0;
  return raw.map((line, index) => {
    const before = accumulated;
    accumulated += weights[index];
    const amount = type === 'sales' && sum > 0
      ? Math.round(paise(source.total) * accumulated / sum) - Math.round(paise(source.total) * before / sum)
      : weights[index];
    const quantity = Number(line.quantity || 0);
    const returned = previous.filter(p => p.returnItem?.lineIndex === index).reduce((n, p) => n + Number(p.returnItem.quantity || 0), 0);
    return { index, sku: line.sku, name: line.name || line.sku, productId: String(line.productId || ''),
      quantity, returned, available: Math.max(0, quantity - returned), amountPaise: amount };
  });
}
export function returnAmount(line, quantity) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(line.quantity)
    || quantity > line.available || !Number.isSafeInteger(line.amountPaise) || line.amountPaise <= 0) return 0;
  return Math.round(line.amountPaise * (line.returned + quantity) / line.quantity)
    - Math.round(line.amountPaise * line.returned / line.quantity);
}
export function removeReturnStock(product, warehouse, quantity) {
  const locations = (product.locations || []).filter(l => l.warehouse === warehouse);
  const available = locations.reduce((n, l) => n + Math.max(0, Number(l.qty || 0) - Number(l.reserved || 0)), 0);
  if (available < quantity) return false;
  let remaining = quantity;
  for (const location of locations) {
    const take = Math.min(remaining, Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)));
    location.qty -= take; remaining -= take;
    if (!remaining) break;
  }
  return true;
}
export function applySalesReturnStock(product, warehouse, quantity, rack = '') {
  receivePurchaseStock(product, { delivery: 'store', warehouse, quantity }, rack);
}
