import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateGstTotals, isGstRate, lineGstAmounts, productGstRate } from '../../shared/gst.js';

const line = (price, included, rate) => ({
  ...lineGstAmounts(price, included, rate), gstIncluded: included, gstRate: rate,
});

test('5% and 18% calculate inclusive and exclusive prices', () => {
  assert.deepEqual(lineGstAmounts(100, false, 5), { lineTotal: 100, taxableAmount: 100, gstAmount: 5 });
  assert.deepEqual(lineGstAmounts(105, true, 5), { lineTotal: 105, taxableAmount: 100, gstAmount: 5 });
  assert.deepEqual(lineGstAmounts(118, true, 18), { lineTotal: 118, taxableAmount: 100, gstAmount: 18 });
  assert.equal(calculateGstTotals([line(100, true, 18)]).total, 100);
  assert.equal(productGstRate(undefined), 18);
  assert.equal(isGstRate(12), false);
});

test('mixed rates allocate discounts and preserve shipping', () => {
  const totals = calculateGstTotals([line(100, false, 5), line(118, true, 18)], 20, 10);
  assert.equal(totals.subtotal, 200);
  assert.deepEqual(totals.lineTaxAmounts, [4.5, 16.2]);
  assert.equal(totals.taxAmount, 20.7);
  assert.equal(totals.total, 210.7);
  assert.equal(totals.taxRate, 0);
});

test('a full discount removes GST', () => {
  const totals = calculateGstTotals([line(105, true, 5), line(100, false, 18)], 999);
  assert.equal(totals.discountAmount, 200);
  assert.equal(totals.taxAmount, 0);
  assert.equal(totals.total, 0);
});
