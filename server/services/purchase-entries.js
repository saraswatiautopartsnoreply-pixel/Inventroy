import { hasManagerPermission } from '../../shared/manager-permissions.js';
import { splitOeNumbers } from '../../shared/oe-numbers.js';
import { validCreditDate } from './credit-buyers.js';

export const PURCHASE_WAREHOUSES = ['KG', 'SPB', 'BG', 'PB'];
const clean = (value, max) => String(value || '').trim().slice(0, max);
export const PURCHASE_PAYMENT_METHODS = ['cash', 'upi', 'bank_transfer', 'card'];
const validTerms = value => value === 'credit' || PURCHASE_PAYMENT_METHODS.includes(value);
const toPaise = value => Math.round(Number(value) * 100);
const validMoney = value => value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) >= 0
  && Number(value) <= 1000000000000 && Math.abs(Number(value) * 100 - toPaise(value)) < 0.000001;

export function purchaseTermsInput(body) {
  const supplier = clean(body?.supplier, 160), customer = clean(body?.customer, 160);
  const customerAddress = String(body?.customerAddress || '').trim();
  if (customerAddress.length > 500) return { error: 'Buyer address must be 500 characters or fewer.' };
  const supplierMethod = body?.supplierMethod || 'credit', customerMethod = body?.customerMethod || 'credit';
  const supplierDueDate = body?.supplierDueDate || '', customerDueDate = body?.customerDueDate || '';
  const rawTotal = body?.customerSaleTotal;
  const customerSaleTotal = rawTotal === '' || rawTotal == null ? null : Number(rawTotal);
  if (!validTerms(supplierMethod) || !validTerms(customerMethod)) return { error: 'Choose valid payment methods.' };
  if (!validCreditDate(supplierDueDate) || !validCreditDate(customerDueDate)) return { error: 'Enter valid payment due dates.' };
  if (customerSaleTotal != null && (!validMoney(rawTotal) || customerSaleTotal <= 0 || !customer)) return { error: 'Enter a customer name and a positive customer sale total.' };
  return { value: { supplier, customer, customerAddress, supplierMethod, customerMethod, supplierDueDate, customerDueDate, customerSaleTotal } };
}

export function purchaseSettlement(entry) {
  const supplierTotal = entry.items?.length
    ? entry.items.reduce((sum, item) => sum + toPaise(item.unitCost) * Number(item.quantity || 0), 0)
    : toPaise(entry.unitCost) * Number(entry.quantity || 0);
  const customerTotal = entry.customerSaleTotal == null ? null : toPaise(entry.customerSaleTotal);
  const side = (total, payments = []) => {
    const paid = payments.reduce((sum, item) => sum + Number(item.amountPaise || 0), 0);
    return { totalPaise: total, paidPaise: paid, duePaise: total == null ? null : Math.max(0, total - paid),
      status: total == null ? 'untracked' : paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid' };
  };
  return { supplier: side(supplierTotal, entry.supplierPayments), customer: side(customerTotal, entry.customerPayments) };
}

export function purchasePaymentInput(body, duePaise) {
  if (!validMoney(body?.amount) || toPaise(body.amount) < 1 || toPaise(body.amount) > duePaise) return { error: 'Enter a positive amount no greater than the outstanding balance.' };
  if (!PURCHASE_PAYMENT_METHODS.includes(body?.method)) return { error: 'Choose a payment method.' };
  const reference = String(body?.reference || '').trim();
  if (reference.length > 200) return { error: 'Reference must be 200 characters or fewer.' };
  return { value: { amountPaise: toPaise(body.amount), method: body.method, reference } };
}

export function purchaseScope(user) {
  if (!hasManagerPermission(user, 'purchases')) return null;
  if (user?.role === 'Admin') return {};
  if (user?.role === 'Store Manager' && PURCHASE_WAREHOUSES.includes(user.warehouse)) return { warehouse: user.warehouse };
  if (user?.role === 'Sales Person' && user.id) return { createdById: user.id };
  return null;
}

function singlePurchaseInput(body, user) {
  const sku = clean(body?.sku, 81).toUpperCase();
  const brand = clean(body?.brand, 101);
  const warehouse = user?.role === 'Admin' ? clean(body?.warehouse, 10).toUpperCase() : user?.warehouse;
  const quantity = Number(body?.quantity), unitCost = Number(body?.unitCost);
  const delivery = body?.delivery;
  if (!sku || sku.length > 80 || !brand || brand.length > 100) return { error: 'Enter a valid SKU and brand.' };
  if (!PURCHASE_WAREHOUSES.includes(warehouse)) return { error: 'Choose a warehouse.' };
  if (!['store', 'direct'].includes(delivery)) return { error: 'Choose store receipt or direct delivery.' };
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) return { error: 'Enter a valid whole quantity.' };
  if (body?.unitCost == null || body.unitCost === '' || !Number.isFinite(unitCost) || unitCost < 0 || unitCost > 100000000 || Math.abs(unitCost * 100 - Math.round(unitCost * 100)) > 0.000001) return { error: 'Enter a valid purchase cost with up to two decimal places.' };
  const gstRate = Number(body?.gstRate ?? 18);
  if (![5, 18].includes(gstRate)) return { error: 'Choose 5% or 18% GST.' };
  const terms = purchaseTermsInput(body);
  if (terms.error) return terms;
  if (!terms.value.supplier) return { error: 'Enter the supplier name to track the amount payable.' };
  const { customer } = terms.value;
  if (delivery === 'direct' && !customer) return { error: 'Enter the customer for direct delivery.' };
  return { value: { sku, brand, name: clean(body?.name, 160), category: clean(body?.category, 100) || 'General',
    unit: clean(body?.unit, 20).toUpperCase() || 'PCS', oe: splitOeNumbers(body?.oe).slice(0, 50).map(value => value.toUpperCase().slice(0, 80)), gstRate, quantity, unitCost, warehouse, delivery,
    ...terms.value, supplierReference: clean(body?.supplierReference, 100), notes: clean(body?.notes, 1000) } };
}

export function purchaseInput(body, user) {
  if (!Array.isArray(body?.items)) return singlePurchaseInput(body, user);
  if (!body.items.length || body.items.length > 50) return { error: 'Add between 1 and 50 products.' };
  const items = [], seen = new Set();
  let customerPaise = 0;
  for (const raw of body.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Enter valid product lines.' };
    const result = singlePurchaseInput({ ...body, ...raw, warehouse: body.warehouse, items: undefined, delivery: 'store', customerSaleTotal: '' }, user);
    if (result.error) return result;
    const { sku, brand, name, category, unit, oe, gstRate, quantity, unitCost } = result.value;
    if (seen.has(sku)) return { error: 'Combine duplicate SKUs into one product line.' };
    seen.add(sku);
    const customerQuantity = Number(raw.customerQuantity || 0);
    const customerUnitPrice = customerQuantity ? Number(raw.customerUnitPrice) : 0;
    if (!Number.isSafeInteger(customerQuantity) || customerQuantity < 0 || customerQuantity > quantity)
      return { error: 'Customer quantity must be between zero and the purchased quantity.' };
    if (customerQuantity && (!validMoney(raw.customerUnitPrice) || customerUnitPrice <= 0 || customerUnitPrice > 100000000))
      return { error: 'Enter a valid tax-inclusive customer unit price for allocated products.' };
    customerPaise += toPaise(customerUnitPrice) * customerQuantity;
    if (!Number.isSafeInteger(customerPaise)) return { error: 'Customer total is too large.' };
    items.push({ sku, brand, name, category, unit, oe, gstRate, quantity, unitCost, customerQuantity, customerUnitPrice });
  }
  if (!Number.isSafeInteger(items.reduce((sum, item) => sum + toPaise(item.unitCost) * item.quantity, 0))) return { error: 'Purchase total is too large.' };
  const terms = purchaseTermsInput({ ...body, customerSaleTotal: customerPaise ? customerPaise / 100 : '' });
  if (terms.error) return terms;
  if (!['store', 'direct'].includes(body.delivery)) return { error: 'Choose store receipt or direct delivery.' };
  if (body.delivery === 'direct' && !customerPaise) return { error: 'Select at least one product for direct customer delivery.' };
  const first = items[0];
  return { value: { ...first, items, warehouse: user?.role === 'Admin' ? clean(body.warehouse, 10).toUpperCase() : user?.warehouse,
    delivery: body.delivery, ...terms.value, supplierReference: clean(body.supplierReference, 100), notes: clean(body.notes, 1000) } };
}

// New purchases always enter warehouse stock. Keep the legacy parser for
// existing direct-delivery entries and their settlement records.
export function purchaseOnlyInput(body, user) {
  const hasCustomer = ['customer', 'customerAddress', 'customerSaleTotal', 'customerDueDate'].some(key => String(body?.[key] ?? '').trim() !== '')
    || (body?.customerMethod && body.customerMethod !== 'credit')
    || (Array.isArray(body?.items) && body.items.some(line => Number(line?.customerQuantity || 0) !== 0
      || String(line?.customerUnitPrice ?? '').trim() !== ''));
  if (hasCustomer || (body?.delivery && body.delivery !== 'store'))
    return { error: 'New purchases are for warehouse stock only. Record customer sales through Sell.' };
  return purchaseInput({ ...body, delivery: 'store', customer: '', customerAddress: '', customerSaleTotal: '',
    customerDueDate: '', customerMethod: 'credit', ...(Array.isArray(body?.items) ? {
      items: body.items.map(line => line && typeof line === 'object' ? { ...line, customerQuantity: 0, customerUnitPrice: '' } : line),
    } : {}) }, user);
}

export function purchaseCatalogPricing(entry) {
  if (entry.customerSaleTotal != null && Number(entry.customerSaleTotal) > 0 && Number(entry.quantity) > 0) {
    return { price: Math.round(toPaise(entry.customerSaleTotal) / Number(entry.quantity)) / 100, priceIncludesGst: true };
  }
  // Preserve prices entered on older, still-pending purchase entries.
  return { price: Number(entry.sellingPrice || 0), priceIncludesGst: false };
}

export function receivePurchaseStock(product, purchase, rack = '') {
  if (purchase.delivery !== 'store') return;
  const locations = product.locations || (product.locations = []);
  const location = locations.find(item => item.warehouse === purchase.warehouse && (item.rack || '') === rack);
  if (location) location.qty = Number(location.qty || 0) + purchase.quantity;
  else locations.push({ warehouse: purchase.warehouse, rack, qty: purchase.quantity, reserved: 0 });
}
