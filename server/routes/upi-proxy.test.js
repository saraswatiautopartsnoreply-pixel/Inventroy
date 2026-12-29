import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'vite';
import config from '../../vite.config.js';
import { registerPublicUpiRoutes, upiSharePath } from './public-upi.js';
import { demoUpiRequests } from '../services/upi-request-store.js';

test('shared payment URLs reach the API through the Vite tunnel proxy', async () => {
  const token = 'b'.repeat(32);
  const row = { shareToken: token, upiId: 'shop@bank', payeeName: 'Shop', amountPaise: 150000,
    reference: 'REF123', description: 'Parts', status: 'pending' };
  demoUpiRequests.push(row);
  const app = express();
  registerPublicUpiRoutes({ app, dataSource: 'demo' });
  const api = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  const target = 'http://127.0.0.1:' + api.address().port;
  let vite;
  try {
    // Exercise the production-style public payment boundary through Vite's proxy.
    const previousNodeEnv = process.env.NODE_ENV;
    let viteConfig;
    try {
      process.env.NODE_ENV = 'production';
      viteConfig = typeof config === 'function' ? config({ command: 'serve', mode: 'test', isPreview: false }) : config;
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
    const proxy = Object.fromEntries(Object.keys(viteConfig.server.proxy).map(path => [path, target]));
    vite = await createServer({ configFile: false, plugins: viteConfig.plugins, server: { host: '127.0.0.1', port: 0, proxy }, logLevel: 'silent' });
    await vite.listen();
    const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
    const response = await fetch(origin + upiSharePath(token));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Choose your UPI app/);
    assert.equal((await fetch(origin + upiSharePath(token) + '/qr.png')).headers.get('content-type'), 'image/png');
    assert.match(await (await fetch(origin + '/api/pay/upi-style.css')).text(), /amount-link/);
    const publicHeaders = { 'CF-Connecting-IP': '203.0.113.1' };
    for (const path of ['/', '/api/auth/me', '/api/products', '/src/App.jsx', '/@vite/client', '/api/settings'])
      assert.equal((await fetch(origin + path, { headers: publicHeaders })).status, 404, path);
    assert.equal((await fetch(origin + '/api/auth/login', { method: 'POST', headers: publicHeaders })).status, 404);
    assert.match(await (await fetch(origin + upiSharePath(token), { headers: publicHeaders })).text(), /Choose your UPI app/);
    assert.equal((await fetch(origin + upiSharePath(token) + '/qr.png', { headers: publicHeaders })).status, 200);
    assert.equal((await fetch(origin + '/api/pay/upi-style.css', { headers: publicHeaders })).status, 200);
  } finally {
    await vite?.close();
    await new Promise(resolve => api.close(resolve));
    demoUpiRequests.splice(demoUpiRequests.indexOf(row), 1);
  }
});
