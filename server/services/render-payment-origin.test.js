import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPaymentOrigin } from '../../shared/payment-origin.js';
import { paymentHostNames } from '../../shared/public-payment-boundary.js';
import { checkPaymentShareOrigin, resolvePaymentOrigin } from './payment-share-origin.js';

test('Render shares payment pages on its existing service address', async () => {
  const origin = 'https://inventroy-d06m.onrender.com';
  const env = { RENDER_EXTERNAL_URL: origin, PUBLIC_APP_URL: origin,
    PUBLIC_PAYMENT_URL: origin, PAYMENT_TUNNEL_LOG_FILE: 'obsolete.log' };
  assert.equal(renderPaymentOrigin(env), origin);
  assert.equal(await resolvePaymentOrigin({ paymentTunnelUrl: 'https://old.trycloudflare.com' }, env), origin);
  assert.deepEqual(paymentHostNames(env), []);
  const path = '/p/' + 'A'.repeat(22);
  const fetchPage = async url => {
    assert.equal(url, origin + path);
    return new Response('<h1>Direct UPI payment</h1>', { headers: { 'content-type': 'text/html' } });
  };
  assert.equal(await checkPaymentShareOrigin(origin, path, fetchPage, env), origin);
  assert.equal(await checkPaymentShareOrigin(origin, path, async () => new Response('Not found', { status: 404 }), env), '');
  assert.equal(renderPaymentOrigin({ RENDER_EXTERNAL_URL: 'https://evil.onrender.com.example' }), '');
  assert.equal(renderPaymentOrigin({ RENDER_EXTERNAL_URL: 'https://inventroy-d06m.onrender.com/path' }), '');
});
