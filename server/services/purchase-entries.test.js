import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { purchaseCatalogPricing, purchaseInput, purchaseOnlyInput, purchasePaymentInput, purchaseScope, purchaseSettlement, purchaseTermsInput, receivePurchaseStock } from './purchase-entries.js';
import { registerPurchaseRoutes } from '../routes/purchase-entries.js';

test('validates purchase scope, quantities and direct customer details', () => {
  const seller = { id: 's1', role: 'Sales Person', warehouse: 'KG' };
  const body = { sku: ' ab-1 ', brand: 'Bosch', name: 'Filter', quantity: 1, unitCost: 100, delivery: 'direct', customer: 'Buyer', supplier: 'Supplier', warehouse: 'BG' };
  assert.deepEqual(purchaseScope(seller), { createdById: 's1' });
  assert.deepEqual(purchaseScope({ role: 'Store Manager', warehouse: 'KG' }), { warehouse: 'KG' });
  assert.equal(purchaseScope({ role: 'Packer' }), null);
  assert.equal(purchaseInput(body, seller).value.warehouse, 'KG');
  assert.equal(purchaseInput(body, seller).value.sku, 'AB-1');
  assert.ok(purchaseInput({ ...body, customer: '' }, seller).error);
  assert.ok(purchaseInput({ ...body, quantity: 1.5 }, seller).error);
  assert.ok(purchaseInput({ ...body, unitCost: -1 }, seller).error);
  const product = { locations: [{ warehouse: 'KG', rack: 'A', qty: 4, reserved: 2 }] };
  receivePurchaseStock(product, { delivery: 'direct', warehouse: 'KG', quantity: 1 }, 'A');
  assert.equal(product.locations[0].qty, 4);
  receivePurchaseStock(product, { delivery: 'store', warehouse: 'KG', quantity: 1 }, 'A');
  assert.deepEqual(product.locations[0], { warehouse: 'KG', rack: 'A', qty: 5, reserved: 2 });
});

test('new catalog prices use the tax-inclusive customer total per unit', () => {
  assert.deepEqual(purchaseCatalogPricing({ customerSaleTotal: 354, quantity: 3 }), { price: 118, priceIncludesGst: true });
  assert.deepEqual(purchaseCatalogPricing({ customerSaleTotal: 100, quantity: 3 }), { price: 33.33, priceIncludesGst: true });
  assert.deepEqual(purchaseCatalogPricing({ customerSaleTotal: null, quantity: 1, sellingPrice: 90 }), { price: 90, priceIncludesGst: false });
  assert.deepEqual(purchaseCatalogPricing({ quantity: 1 }), { price: 0, priceIncludesGst: false });
});

test('multiple products validate buyer allocations and calculate independent totals', () => {
  const user = { role: 'Sales Person', id: 's1', warehouse: 'KG' };
  const body = { supplier: 'Supplier', customer: 'Buyer', delivery: 'direct', items: [
    { sku: 'A', brand: 'Bosch', name: 'Filter', quantity: 4, unitCost: 100, customerQuantity: 2, customerUnitPrice: 150 },
    { sku: 'B', brand: 'Bosch', name: 'Belt', quantity: 3, unitCost: 50, customerQuantity: 0 },
  ] };
  const entry = purchaseInput(body, user).value;
  assert.equal(entry.items.length, 2);
  assert.equal(entry.customerSaleTotal, 300);
  assert.equal(purchaseSettlement(entry).supplier.totalPaise, 55000);
  assert.equal(purchaseSettlement(entry).customer.totalPaise, 30000);
  assert.ok(purchaseInput({ ...body, items: [body.items[0], body.items[0]] }, user).error);
  assert.ok(purchaseInput({ ...body, items: [{ ...body.items[0], customerQuantity: 5 }] }, user).error);
  assert.ok(purchaseInput({ ...body, items: [{ ...body.items[0], customerUnitPrice: '' }] }, user).error);
  assert.ok(purchaseInput({ ...body, customer: '' }, user).error);
});

test('supplier and customer balances are independent and validate payments', () => {
  const entry = { quantity: 2, unitCost: 100, customerSaleTotal: 300, supplierPayments: [{ amountPaise: 20000 }], customerPayments: [] };
  assert.equal(purchaseSettlement(entry).supplier.status, 'paid');
  assert.equal(purchaseSettlement(entry).customer.duePaise, 30000);
  entry.customerPayments.push({ amountPaise: 10000 });
  assert.equal(purchaseSettlement(entry).customer.status, 'partial');
  assert.ok(purchasePaymentInput({ amount: 201, method: 'cash' }, 20000).error);
  assert.ok(purchasePaymentInput({ amount: 1, method: 'credit' }, 20000).error);
  assert.ok(purchaseTermsInput({ customerSaleTotal: 100 }).error);
  assert.ok(purchaseTermsInput({ supplierDueDate: '2026-02-30' }).error);
  assert.equal(purchaseTermsInput({ customer: 'Buyer', customerAddress: '  Delhi\n110001  ' }).value.customerAddress, 'Delhi\n110001');
  assert.ok(purchaseTermsInput({ customerAddress: 'x'.repeat(501) }).error);
});

test('new purchases accept stock receipts only', () => {
  const user = { role: 'Sales Person', id: 's1', warehouse: 'KG' };
  const body = { supplier: 'Supplier', delivery: 'store', items: [{ sku: 'A1', brand: 'Bosch', name: 'Filter', quantity: 2, unitCost: 100 }] };
  const entry = purchaseOnlyInput(body, user).value;
  assert.equal(entry.warehouse, 'KG');
  assert.equal(entry.customerSaleTotal, null);
  assert.equal(purchaseSettlement(entry).supplier.totalPaise, 20000);
  assert.ok(purchaseOnlyInput({ ...body, customer: 'Buyer' }, user).error);
  assert.ok(purchaseOnlyInput({ ...body, delivery: 'direct' }, user).error);
  assert.ok(purchaseOnlyInput({ ...body, items: [{ ...body.items[0], customerQuantity: 1 }] }, user).error);
});

test('store receipt and direct delivery create catalog records without duplicate stock', async () => {
  const handlers = {}, products = [], purchases = [];
  const app = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...chain) => { handlers[method + ' ' + path] = chain.at(-1); }]));
  registerPurchaseRoutes({ app, dataSource: 'demo', demoPurchases: purchases, demoProductStore: products,
    resolvePartyAccount: async id => id === 'supplier-test' ? { _id: id, name: 'Supplier' } : null,
    requireAuth() {}, requireInquiry() {}, requireManager() {}, findProductBySku: async sku => products.find(p => p.sku === sku),
    nextDemoProductNumber: () => products.length + 1, validateProduct: value => ({ ...value, locations: [] }), invalidateSearchCache: async () => {} });
  const response = () => ({ code: 200, set() {}, status(code) { this.code = code; return this; }, json(value) { return value; } });
  const call = (key, request, res = response()) => {
    if (key === 'post /api/purchases') request = { ...request, body: { supplierAccountId: 'supplier-test', ...request.body } };
    return handlers[key](request, res, error => { throw error; });
  };
  const seller = { id: 's1', name: 'Seller', role: 'Sales Person', warehouse: 'KG' };
  const manager = { id: 'm1', name: 'Manager', role: 'Store Manager', warehouse: 'KG' };
  const body = { sku: 'A1', brand: 'Bosch', name: 'Filter', quantity: 1, unitCost: 100, delivery: 'store', supplier: 'Supplier' };
  // Seed historical entries directly to verify that existing customer records remain readable.
  const legacy = body => {
    const parsed = purchaseInput(body, seller);
    assert.ok(parsed.value);
    const entry = { ...parsed.value, id: randomUUID(), number: 'PUR-' + purchases.length, status: 'pending', createdAt: new Date() };
    purchases.push(entry);
    return entry;
  };
  const first = (await call('post /api/purchases', { user: seller, body: { ...body, supplierAccountId: 'supplier-test' } })).purchase;
  assert.equal(products.length, 0);
  const review = (id, user = manager) => call('post /api/purchases/:id/review', { user, params: { id }, body: { action: 'confirm', rack: 'G-12A' } });
  const received = await review(first.id);
  assert.equal(received.purchase.status, 'received');
  assert.equal(products[0].locations[0].qty, 1);
  assert.equal(products[0].price, 0);
  assert.equal(products[0].priceIncludesGst, false);
  const repeat = response(); await call('post /api/purchases/:id/review', { user: manager, params: { id: first.id }, body: { action: 'confirm' } }, repeat);
  assert.equal(repeat.code, 409); assert.equal(products[0].locations[0].qty, 1);
  const pay = (id, side, amount, requestId, user = manager, res = response()) => call('post /api/purchases/:id/payments', {
    user, params: { id }, body: { side, amount, method: 'upi', requestId },
  }, res);
  const id1 = '11111111-1111-4111-8111-111111111111', id2 = '22222222-2222-4222-8222-222222222222';
  const supplierPaid = await pay(first.id, 'supplier', 100, id1);
  assert.equal(supplierPaid.purchase.settlement.supplier.status, 'paid');
  assert.equal(supplierPaid.purchase.settlement.customer.duePaise, null);
  const retry = await pay(first.id, 'supplier', 100, id1);
  assert.equal(retry.purchase.supplierPayments.length, 1);
  const noCustomer = response(); await pay(first.id, 'customer', 50, id2, manager, noCustomer);
  assert.equal(noCustomer.code, 400);
  const forbidden = response(); await pay(first.id, 'customer', 1, '33333333-3333-4333-8333-333333333333', { ...manager, warehouse: 'BG' }, forbidden);
  assert.equal(forbidden.code, 404);
  const changeParty = response();
  await call('patch /api/purchases/:id/terms', { user: manager, params: { id: first.id }, body: { supplier: 'Other' } }, changeParty);
  assert.equal(changeParty.code, 409);
  const second = legacy({ ...body, sku: 'B2', delivery: 'direct', customer: 'Buyer', customerSaleTotal: 150 });
  const direct = await review(second.id);
  assert.equal(direct.purchase.status, 'direct_sent');
  assert.deepEqual(products.find(p => p.sku === 'B2').locations, []);
  const customerFirst = await pay(second.id, 'customer', 150, '44444444-4444-4444-8444-444444444444');
  assert.equal(customerFirst.purchase.settlement.customer.status, 'paid');
  assert.equal(customerFirst.purchase.settlement.supplier.duePaise, 10000);
  const denied = response(); await call('post /api/purchases/:id/review', { user: { ...manager, warehouse: 'BG' }, params: { id: second.id }, body: { action: 'reject' } }, denied);
  assert.equal(denied.code, 404);
  const mixed = legacy({
    supplier: 'Supplier', customer: 'Buyer', customerAddress: 'Delhi 110001', delivery: 'direct', items: [
      { sku: 'C3', brand: 'Bosch', name: 'Filter', quantity: 4, unitCost: 100, customerQuantity: 2, customerUnitPrice: 150 },
      { sku: 'D4', brand: 'Bosch', name: 'Belt', quantity: 3, unitCost: 50, customerQuantity: 0 },
    ],
  });
  const mixedReview = await review(mixed.id);
  assert.equal(mixedReview.purchase.customerAddress, 'Delhi 110001');
  const editedAddress = await call('patch /api/purchases/:id/terms', { user: manager, params: { id: mixed.id },
    body: { supplier: 'Supplier', customer: 'Buyer', customerAddress: 'New Delhi 110002' } });
  assert.equal(editedAddress.purchase.customerAddress, 'New Delhi 110002');
  assert.equal(mixedReview.purchase.settlement.supplier.totalPaise, 55000);
  assert.equal(mixedReview.purchase.settlement.customer.totalPaise, 30000);
  assert.equal(products.find(p => p.sku === 'C3').locations[0].qty, 2);
  assert.equal(products.find(p => p.sku === 'D4').locations[0].qty, 3);
  assert.notEqual(products.find(p => p.sku === 'C3').productNumber, products.find(p => p.sku === 'D4').productNumber);
  const allStore = (await call('post /api/purchases', { user: seller, body: {
    supplier: 'Supplier', delivery: 'store', items: [
      { sku: 'E5', brand: 'Bosch', name: 'Filter', quantity: 2, unitCost: 100 },
      { sku: 'F6', brand: 'Bosch', name: 'Belt', quantity: 3, unitCost: 50 },
    ],
  } })).purchase;
  await review(allStore.id);
  assert.equal(products.find(p => p.sku === 'E5').locations[0].qty, 2);
  assert.equal(products.find(p => p.sku === 'F6').locations[0].qty, 3);
  const unnamed = (await call('post /api/purchases', { user: seller, body: {
    ...body, sku: 'NO-NAME', name: '',
  } })).purchase;
  assert.ok(unnamed);
  await review(unnamed.id);
  assert.equal(products.find(p => p.sku === 'NO-NAME').name, '');
  assert.equal(products.find(p => p.sku === 'NO-NAME').locations[0].qty, 1);
  const cashPurchase = (await call('post /api/purchases', { user: seller, body: {
    ...body, sku: 'CASH-7500', quantity: 3, unitCost: 2500, supplierMethod: 'cash',
  } })).purchase;
  const cashReceipt = await call('post /api/purchases/:id/review', { user: manager, params: { id: cashPurchase.id },
    body: { action: 'confirm', supplierPayment: { amount: 7500, method: 'cash', reference: 'CASH-1' } } });
  assert.equal(cashReceipt.purchase.settlement.supplier.paidPaise, 750000);
  assert.equal(cashReceipt.purchase.settlement.supplier.duePaise, 0);
  assert.equal(cashReceipt.purchase.supplierPayments[0].method, 'cash');
});
