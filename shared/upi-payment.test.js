import test from 'node:test';
import assert from 'node:assert/strict';
import { compactUpiPaymentUri, upiPaymentUri } from './upi-payment.js';

test('short direct UPI links retain payment details and reference', () => {
  const request = { upiId: 'shop@bank', payeeName: 'Saraswati Auto Parts', amountPaise: 150000,
    reference: 'S123456789', description: 'Payment for Car parts' };
  const short = compactUpiPaymentUri(request);
  const params = new URL(short).searchParams;
  assert.equal(params.get('pa'), request.upiId);
  assert.equal(params.get('pn'), request.payeeName);
  assert.equal(params.get('am'), '1500.00');
  assert.equal(params.get('cu'), 'INR');
  assert.equal(params.get('tr'), request.reference);
  assert.equal(params.has('tn'), false);
  assert.ok(short.length < upiPaymentUri(request).length);
});
