import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const chrome = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
const harness = "import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport { OrdersPage } from '/src/pages/Orders.jsx';\nlet requests = [];\nconst order = { id: 'o1', orderNumber: 'SO-1', invoiceNumber: 'INV-1', customer: { name: 'Buyer' }, warehouse: 'KG', status: 'ready_to_pack', createdAt: '2026-12-26', items: [{ sku: 'A1', quantity: 1 }], total: 100 };\nwindow.fetch = async path => { requests.push(String(path)); const page = String(path).includes('page=2') ? 2 : 1; return new Response(JSON.stringify({ items: [{ ...order, orderNumber: 'SO-' + page }], page, pages: 2, count: 31, summary: { total: 31, ready: 31 } }), { headers: { 'Content-Type': 'application/json', ETag: 'tag-' + page } }); };\ncreateRoot(document.getElementById('root')).render(React.createElement(OrdersPage, { user: { role: 'Admin' }, onInvoice() {} }));\nconst wait = async fn => { for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 30)); } throw Error(document.body.innerText); };\ntry { await wait(() => document.body.innerText.includes('SO-1')); [...document.querySelectorAll('button')].find(b => b.textContent === 'Next').click(); await wait(() => document.body.innerText.includes('SO-2')); if (!requests.some(p => p.includes('page=2'))) throw Error('No page request'); document.getElementById('smoke').textContent = 'ORDERS_SMOKE_PASS'; } catch (error) { document.getElementById('smoke').textContent = 'ORDERS_SMOKE_FAIL ' + error.message; }";
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'orders-smoke',
  resolveId(id) { if (id === 'virtual:orders-smoke') return '\0orders-smoke'; },
  load(id) { if (id === '\0orders-smoke') return harness; },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (req.url !== '/orders-smoke') return next();
    const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:orders-smoke"></script></body></html>');
    res.setHeader('Content-Type', 'text/html'); res.end(html);
  }); },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'orders-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--dump-dom', '--virtual-time-budget=15000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/orders-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('ORDERS_SMOKE_PASS'))
    throw Error('Orders smoke failed: ' + (result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000)));
  console.log('Order pagination browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('orders-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
