// Run with CHROME_PATH pointing to a Chromium executable if needed.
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
import { PurchasesPage } from '/src/Purchases.jsx';
const product = { id: '1', sku: 'AB-123', brand: 'Bosch', name: 'Air filter', category: 'Filters',
  unit: 'PCS', oe: ['OE-123'], gstRate: 18, cost: 125 };
let payload;
window.fetch = async url => {
  if (String(url).startsWith('/api/accounts?')) return new Response(JSON.stringify({
    items: [{ id: 'supplier-1', name: 'Supplier A', code: 'ACC-1', type: 'supplier' }]
  }), { headers: { 'content-type': 'application/json' } });
  throw Error('Unexpected fetch ' + url);
};
const api = async (path, options) => {
  if (path.startsWith('/purchases?')) return { pages: 1, items: [{
    id: 'p1', number: 'PUR-1', warehouse: 'KG', status: 'received', delivery: 'store',
    supplier: 'Supplier A', createdAt: '2026-01-01', items: [{ sku: 'AB-123', brand: 'Bosch', quantity: 1, unitCost: 125 }],
    settlement: { supplier: { totalPaise: 12500, paidPaise: 0, duePaise: 12500, status: 'unpaid' }, customer: { duePaise: null } }
  }, {
    id: 'p2', number: 'PUR-2', warehouse: 'KG', status: 'direct_sent', delivery: 'direct', customer: 'Legacy buyer',
    createdAt: '2026-01-01', items: [{ sku: 'AB-123', brand: 'Bosch', quantity: 1, unitCost: 125, customerQuantity: 1, customerUnitPrice: 150 }],
    settlement: { supplier: { totalPaise: 12500, paidPaise: 0, duePaise: 12500, status: 'unpaid' }, customer: { totalPaise: 15000, paidPaise: 0, duePaise: 15000, status: 'unpaid' } }
  }] };
  if (path.startsWith('/products/search?')) return { items: [product] };
  if (path === '/purchases') { payload = JSON.parse(options.body); return {}; }
  throw Error('Unexpected request ' + path);
};
const errors = [];
window.addEventListener('error', e => errors.push(e.message));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
createRoot(document.getElementById('root')).render(React.createElement(PurchasesPage, {
  user: { role: 'Admin', warehouse: 'KG' }, api
}));
const wait = async fn => {
  for (let i = 0; i < 120; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 30)); }
  throw Error('Timed out: ' + document.body.innerText);
};
const input = (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
try {
  await wait(() => document.body.innerText.includes('PUR-1') && document.body.innerText.includes('PUR-2'));
  [...document.querySelectorAll('button')].find(el => el.textContent.includes('New purchase')).click();
  await wait(() => document.querySelector('[role=combobox]'));
  if (/buyer allocation|customer payment|buyer address/i.test(document.body.innerText)) throw Error('Buyer fields visible');
  const search = document.querySelector('[role=combobox]');
  search.focus(); input(search, 'AB-123');
  await wait(() => document.querySelector('[role=option]'));
  document.querySelector('[role=option]').click();
  await wait(() => [...document.querySelectorAll('input')].some(el => el.value === 'Air filter'));
  const supplier = document.querySelector('.party-picker input');
  supplier.focus(); input(supplier, 'Supplier A');
  await wait(() => document.querySelector('.party-picker-results button'));
  document.querySelector('.party-picker-results button').click();
  await wait(() => document.querySelector('.party-picker-selected'));
  document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await wait(() => payload);
  if (payload.delivery !== 'store' || payload.items[0].sku !== 'AB-123' || payload.items[0].unitCost !== '125'
    || payload.supplierAccountId !== 'supplier-1' || payload.customer || payload.items[0].customerQuantity || errors.length) throw Error('Invalid purchase: ' + JSON.stringify(payload) + errors.join());
  document.getElementById('smoke').textContent = 'PURCHASE_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'PURCHASE_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'purchase-smoke',
  resolveId(id) { if (id === 'virtual:purchase-smoke') return '\0purchase-smoke'; },
  load(id) { if (id === '\0purchase-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/purchase-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:purchase-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'purchase-ui-smoke-'));
try {
  await server.listen();
  const port = server.httpServer.address().port;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--dump-dom', '--virtual-time-budget=15000',
      'http://127.0.0.1:' + port + '/purchase-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('PURCHASE_SMOKE_PASS'))
    throw Error('Purchase smoke failed: ' + (result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000)));
  console.log('Purchase autocomplete and submission browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('purchase-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
