import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPaymentShareOrigin, resolvePaymentOrigin } from './payment-share-origin.js';
import { paymentTunnelInputError, paymentTunnelOrigin } from '../../shared/payment-origin.js';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const path = '/p/' + 'A'.repeat(22);
test('payment sharing only returns a reachable payment page on the configured origin', async () => {
  const ok = async (url, options) => {
    if (url === 'https://pay.example.com') return new Response('', { status: 404 });
    assert.equal(url, 'https://pay.example.com' + path);
    assert.equal(options.redirect, 'error');
    return new Response('<h1>Direct UPI payment</h1>', { headers: { 'content-type': 'text/html' } });
  };
  assert.equal(await checkPaymentShareOrigin('https://pay.example.com', path, ok), 'https://pay.example.com');
  assert.equal(await checkPaymentShareOrigin('https://pay.example.com', path, async () => new Response('', { status: 530 })), '');
  assert.equal(await checkPaymentShareOrigin('https://pay.example.com', path, async () => new Response('<html>Login</html>', { headers: { 'content-type': 'text/html' } })), '');
  assert.equal(await checkPaymentShareOrigin('https://pay.example.com', path, async () => { throw Error('offline'); }), '');
  assert.equal(await checkPaymentShareOrigin('https://worker.example.com', path, async () => new Response('login')), '');
  assert.equal(await checkPaymentShareOrigin('http://pay.example.com', path, ok), '');
});

test('payment tunnel changes are resolved without using the worker host', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'payment-tunnel-'));
  const log = join(dir, 'tunnel.log');
  const env = { PAYMENT_TUNNEL_LOG_FILE: log, LOCAL_WORKER_TUNNEL_HOST: 'worker.trycloudflare.com',
    PUBLIC_PAYMENT_URL: 'https://old.trycloudflare.com' };
  try {
    await writeFile(log, 'https://first.trycloudflare.com\nhttps://second.trycloudflare.com\n');
    assert.equal(await resolvePaymentOrigin({}, env), 'https://second.trycloudflare.com');
    await writeFile(log, 'https://worker.trycloudflare.com\n');
    assert.equal(await resolvePaymentOrigin({}, env), '');
    assert.equal(await resolvePaymentOrigin({ paymentTunnelUrl: 'https://manual.trycloudflare.com' }, {}), 'https://manual.trycloudflare.com');
    assert.equal(paymentTunnelOrigin('https://worker.trycloudflare.com', env.LOCAL_WORKER_TUNNEL_HOST), '');
    assert.match(paymentTunnelInputError('https://worker.trycloudflare.com', env.LOCAL_WORKER_TUNNEL_HOST), /worker inventory address/);
    assert.match(paymentTunnelInputError('https://example.com'), /separate payment tunnel/);
    assert.equal(paymentTunnelInputError('https://payment.trycloudflare.com'), '');
  } finally { await unlink(log); await rmdir(dir); }
});
