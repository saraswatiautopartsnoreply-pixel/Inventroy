import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { developmentTunnelBoundaryOptions, isPublicPaymentPath, isPublicPaymentRequest, localWorkerTunnelHost, paymentBoundaryMiddleware, paymentHostNames } from '../../shared/public-payment-boundary.js';

test('new development quick tunnels open the worker app without hostname configuration', () => {
  const env = { PUBLIC_PAYMENT_URL: 'https://pay.trycloudflare.com' };
  const hosts = paymentHostNames(env);
  const options = developmentTunnelBoundaryOptions(env, true);
  assert.equal(isPublicPaymentRequest({ host: 'new-worker.trycloudflare.com', 'cf-connecting-ip': '1' }, hosts, options), false);
  assert.equal(isPublicPaymentRequest({ host: 'pay.trycloudflare.com' }, hosts, options), true);
  assert.equal(isPublicPaymentRequest({ host: 'new-worker.trycloudflare.com' }, hosts, developmentTunnelBoundaryOptions(env, false)), true);
});

test('only the configured development worker tunnel can open the inventory', () => {
  const env = { PUBLIC_PAYMENT_URL: 'https://pay.trycloudflare.com', LOCAL_WORKER_TUNNEL_HOST: 'worker.trycloudflare.com' };
  const hosts = paymentHostNames(env);
  const options = { workerTunnelHost: localWorkerTunnelHost(env) };
  assert.equal(isPublicPaymentRequest({ host: 'worker.trycloudflare.com', 'cf-connecting-ip': '1' }, hosts, options), false);
  assert.equal(isPublicPaymentRequest({ host: 'pay.trycloudflare.com' }, hosts, options), true);
  assert.equal(isPublicPaymentRequest({ host: 'other.trycloudflare.com' }, hosts, options), true);
  assert.equal(localWorkerTunnelHost({ ...env, NODE_ENV: 'production' }), '');
  assert.equal(localWorkerTunnelHost({ ...env, LOCAL_WORKER_TUNNEL_HOST: 'pay.trycloudflare.com' }), '');
});

test('payment hosts allow only public payment resources and signed webhook', async () => {
  const hosts = paymentHostNames({ PUBLIC_PAYMENT_URL: 'https://pay.example.com', PUBLIC_PAYMENT_HOSTS: 'other.example.com' });
  assert.equal(isPublicPaymentRequest({ host: 'PAY.EXAMPLE.COM:443' }, hosts), true);
  assert.equal(isPublicPaymentRequest({ host: 'demo.trycloudflare.com' }, hosts), true);
  assert.equal(isPublicPaymentRequest({ host: 'localhost', 'cf-connecting-ip': '203.0.113.1' }, hosts), true);
  assert.equal(isPublicPaymentRequest({ host: 'localhost:5173' }, hosts), false);
  const path = '/p/' + 'A'.repeat(22);
  assert.equal(isPublicPaymentPath('POST', path), false);
  assert.equal(isPublicPaymentPath('POST', '/api/webhooks/razorpay'), true);
  for (const invalid of ['/p/../api/auth/me', '/p/%2e%2e/api/auth/me', path + '/../../', '/api/pay/upi-style.css/extra'])
    assert.equal(isPublicPaymentPath('GET', invalid), false);
  const app = express();
  app.use(paymentBoundaryMiddleware(hosts));
  app.use((_req, res) => res.send('allowed'));
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const headers = { 'CF-Connecting-IP': '203.0.113.1' };
    assert.equal((await fetch(origin + '/', { headers })).status, 404);
    assert.equal((await fetch(origin + '/api/auth/me', { headers })).status, 404);
    assert.equal((await fetch(origin + path, { headers })).status, 200);
    assert.equal((await fetch(origin + '/api/webhooks/razorpay', { method: 'POST', headers })).status, 200);
    assert.equal((await fetch(origin + '/')).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
