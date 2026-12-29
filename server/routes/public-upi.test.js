import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import helmet from 'helmet';
import { publicUpiOrigin, registerPublicUpiRoutes, renderUpiPaymentPage, upiSharePath, upiTokenFromCode, upiPagePlatform, paymentChromeIntent } from './public-upi.js';
import { demoUpiRequests } from '../services/upi-request-store.js';
import { UpiRequest } from '../models/UpiRequest.js';

const token = 'a'.repeat(48);
const request = { shareToken: token, upiId: 'shop@bank', payeeName: 'Shop <script>', amountPaise: 150000,
  description: 'Car parts', reference: 'REF123', status: 'pending', phone: '9876543210', customerName: 'Private buyer' };

test('customer claims await staff verification and never mark a payment paid', async () => {
  const row = { ...request, shareToken: 'cd'.repeat(16) };
  demoUpiRequests.push(row);
  const app = express(); app.use(express.json());
  registerPublicUpiRoutes({ app, dataSource: 'demo' });
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const path = 'http://127.0.0.1:' + server.address().port + upiSharePath(row.shareToken);
  const claim = suffix => fetch(path + '/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ suffix }) });
  try {
    assert.equal((await claim('12')).status, 400);
    assert.equal((await claim('12345')).status, 200);
    assert.equal(row.status, 'pending');
    assert.equal(row.customerReferenceSuffix, '12345');
    assert.deepEqual(await (await fetch(path + '/status')).json(), { status: 'pending', claimed: true });
    row.status = 'verified';
    assert.equal((await claim('12345')).status, 409);
    assert.match(await (await fetch(path)).text(), /Payment received/);
  } finally {
    demoUpiRequests.splice(demoUpiRequests.indexOf(row), 1);
    await new Promise(resolve => server.close(resolve));
  }
});

test('UPI sharing validates public origins and tokens', () => {
  assert.equal(publicUpiOrigin('https://shop.example'), 'https://shop.example');
  for (const value of ['http://shop.example', 'https://user@shop.example', 'https://shop.example/path', 'invalid'])
    assert.equal(publicUpiOrigin(value), '');
  assert.equal(upiSharePath('bad'), '');
  assert.equal(upiTokenFromCode(upiSharePath(token).slice(3)), token);
  const shortToken = 'ab'.repeat(16);
  assert.equal(upiTokenFromCode(upiSharePath(shortToken).slice(3)), shortToken);
  assert.equal(upiTokenFromCode('A'.repeat(21) + 'B'), '');
  assert.equal(paymentChromeIntent('http://shop.example', token), '');
  assert.match(paymentChromeIntent('https://shop.example', token), /package=com\.android\.chrome;/);
});

test('payment page escapes data and hides private buyer details', async () => {
  const html = await renderUpiPaymentPage(request);
  assert.match(html, /Shop &lt;script&gt;/);
  assert.match(html, /property="og:title" content="Pay ₹1,500"/);
  assert.match(html, /data:image\/png;base64,/);
  assert.match(html, /href="upi:\/\/pay\?/);
  assert.match(html, /href="#upi-apps"/);
  assert.match(html, /href="tez:\/\/upi\/pay\?/);
  assert.match(html, /href="phonepe:\/\/pay\?/);
  assert.match(html, /href="paytmmp:\/\/pay\?/);
  assert.match(html, /am=1500.00/);
  assert.doesNotMatch(html, /Private buyer|9876543210|<script>/);
  const cancelled = await renderUpiPaymentPage({ ...request, status: 'cancelled' });
  assert.doesNotMatch(cancelled, /href="upi:|data:image/);
});

test('Android app choices target the selected package and retain payment details', async () => {
  assert.equal(upiPagePlatform('Mozilla Android WhatsApp'), 'android');
  assert.equal(upiPagePlatform('iPhone Safari'), 'ios');
  const html = await renderUpiPaymentPage(request, { platform: 'android' });
  for (const packageName of ['com.google.android.apps.nbu.paisa.user', 'com.phonepe.app', 'net.one97.paytm'])
    assert.ok(html.includes('package=' + packageName + ';end'));
  assert.match(html, /href="intent:\/\/pay\?pa=shop%40bank&amp;pn=/);
  assert.match(html, /am=1500.00/);
  assert.match(html, /href="upi:\/\/pay\?/);
});

test('public page and QR work without a session and stop after verification', async () => {
  demoUpiRequests.push(request);
  const app = express();
  app.use(helmet({ contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'https:'] } } }));
  registerPublicUpiRoutes({ app, dataSource: 'demo' });
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const page = await fetch(base + upiSharePath(token));
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(await page.text(), /Choose your UPI app/);
    const android = await fetch(base + upiSharePath(token), { headers: { 'User-Agent': 'Mozilla Android WhatsApp' } });
    const androidHtml = await android.text();
    assert.match(androidHtml, /package=com.phonepe.app/);
    assert.match(androidHtml, /Open payment page in Chrome/);
    assert.equal((await fetch(base + '/api/pay/upi/' + token)).status, 200);
    const qr = await fetch(base + upiSharePath(token) + '/qr.png');
    assert.equal(qr.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await qr.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
    request.status = 'verified';
    assert.match(await (await fetch(base + upiSharePath(token))).text(), /Payment confirmed/);
    assert.equal((await fetch(base + upiSharePath(token) + '/qr.png')).status, 404);
    assert.equal((await fetch(base + '/api/pay/upi/invalid')).status, 404);
  } finally {
    request.status = 'pending';
    demoUpiRequests.splice(demoUpiRequests.indexOf(request), 1);
    await new Promise(resolve => server.close(resolve));
  }
});

test('public links use MongoDB after the server finishes connecting', async t => {
  let dataSource = 'demo';
  t.mock.method(UpiRequest, 'findOne', filter => ({ select: () => ({ lean: async () => filter.shareToken === token ? request : null }) }));
  const app = express();
  registerPublicUpiRoutes({ app, get dataSource() { return dataSource; } });
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  try {
    dataSource = 'mongodb';
    const response = await fetch('http://127.0.0.1:' + server.address().port + upiSharePath(token));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Choose your UPI app/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
