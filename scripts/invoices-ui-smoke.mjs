import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const chrome = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : 'google-chrome');
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { InvoicesPage } from '/src/pages/Invoices.jsx';
const sale = { id: 's1', invoiceNumber: 'INV-1', orderNumber: 'SO-1', customer: { name: 'Buyer' }, warehouse: 'KG',
  createdAt: '2026-01-01', status: 'completed', items: [{ sku: 'A1', name: 'Filter', quantity: 1, unitPrice: 100, lineTotal: 100 }], total: 100 };
const purchase = { id: 'p1', number: 'PUR-1', supplier: 'Supplier', warehouse: 'KG', createdAt: '2026-01-01',
  items: [{ sku: 'A1', quantity: 2, unitCost: 50 }], settlement: { supplier: { totalPaise: 10000, paidPaise: 0, duePaise: 10000, status: 'unpaid' } } };
window.fetch = async path => {
  const isSale = String(path).includes('/sales');
  const entry = isSale ? sale : purchase;
  const body = String(path).includes('?') ? { items: [{ id: entry.id, reference: isSale ? 'INV-1' : 'PUR-1', party: isSale ? 'Buyer' : 'Supplier', warehouse: 'KG', date: entry.createdAt, total: 100, status: 'unpaid' }], count: 1, page: 1, pages: 1 } : { invoice: entry };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
};
createRoot(document.getElementById('root')).render(React.createElement(InvoicesPage, { user: { role: 'Admin' } }));
const wait = async fn => { for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 30)); } throw Error(document.body.innerText); };
const click = text => [...document.querySelectorAll('button')].find(b => b.textContent.includes(text)).click();
try {
  await wait(() => document.body.innerText.includes('INV-1')); click('View details');
  await wait(() => document.querySelector('[role=dialog]')?.innerText.includes('Sales invoice'));
  document.querySelector('[aria-label=Close]').click();
  await wait(() => !document.querySelector('[role=dialog]')); click('Purchase invoices');
  await wait(() => document.body.innerText.includes('PUR-1')); click('View details');
  await wait(() => document.querySelector('[role=dialog]')?.innerText.includes('Supplier'));
  document.getElementById('smoke').textContent = 'INVOICE_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'INVOICE_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'invoice-smoke',
  resolveId(id) { if (id === 'virtual:invoice-smoke') return '\0invoice-smoke'; },
  load(id) { if (id === '\0invoice-smoke') return harness; },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (req.url !== '/invoice-smoke') return next();
    const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:invoice-smoke"></script></body></html>');
    res.setHeader('Content-Type', 'text/html'); res.end(html);
  }); },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'invoice-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--dump-dom', '--virtual-time-budget=15000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/invoice-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('INVOICE_SMOKE_PASS'))
    throw Error('Invoice smoke failed: ' + (result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000)));
  console.log('Sales and purchase invoice browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('invoice-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
