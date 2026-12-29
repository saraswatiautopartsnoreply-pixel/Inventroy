import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { InvoicesPage } from '/src/pages/Invoices.jsx';
import '/src/styles/index.css';
const requests = [];
window.fetch = async (url) => {
  requests.push(String(url));
  const item = { id: '1', reference: 'INV-1', secondary: 'SO-1', party: 'RK', warehouse: 'KG', date: '2026-12-26', total: 7500, status: 'paid' };
  const data = String(url).includes('/sales/1') ? { invoice: { id: '1', invoiceNumber: 'INV-1', orderNumber: 'SO-1', customer: { name: 'RK' }, items: [], total: 7500 } } : { items: [item], count: 1, page: 1, pages: 1 };
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
};
createRoot(document.getElementById('root')).render(React.createElement(InvoicesPage, { user: { role: 'Admin' } }));
const wait = () => new Promise(resolve => setTimeout(resolve, 40));
async function until(test) { for (let i = 0; i < 100; i++) { if (test()) return; await wait(); } throw Error('Timed out'); }
try {
  await until(() => document.querySelector('.invoice-list-row'));
  if (!document.querySelector('.invoice-status-paid')) throw Error('Status missing');
  document.querySelector('.invoice-row-actions button').click();
  await until(() => document.querySelector('.invoice-document'));
  document.querySelector('.modal-header button').click();
  await until(() => !document.querySelector('.invoice-document'));
  document.querySelectorAll('.invoice-tabs button')[1].click();
  await until(() => requests.some(url => url.includes('/invoices/purchases?')));
  document.documentElement.dataset.theme = 'dark';
  if (getComputedStyle(document.querySelector('.invoice-register')).backgroundColor !== 'rgb(32, 43, 56)') throw Error('Dark theme failed');
  const root = document.querySelector('.invoices-page'); root.style.width = '390px'; await wait();
  if (getComputedStyle(root.querySelector('.invoice-list-row')).gridTemplateColumns.split(' ').length !== 2) throw Error('Mobile layout failed');
  document.getElementById('smoke').textContent = 'INVOICE_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'INVOICE_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'invoice-smoke',
  resolveId(id) { if (id === 'virtual:invoice-smoke') return String.fromCharCode(0) + id; },
  load(id) { if (id === String.fromCharCode(0) + 'virtual:invoice-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/invoice-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:invoice-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'invoice-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--window-size=1400,900', '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/invoice-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('INVOICE_SMOKE_PASS'))
    throw new Error(result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000));
  console.log('Invoices browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('invoice-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
