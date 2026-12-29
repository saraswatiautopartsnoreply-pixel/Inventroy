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
import { WooCommercePage } from '/src/pages/WooCommerce.jsx';
import { WebsiteOrdersPage } from '/src/pages/WebsiteOrders.jsx';
import { CarCheckPage } from '/src/pages/CarCheck.jsx';
import '/src/styles/index.css';
let productRequests = 0, optionRequests = 0;
window.fetch = async (url) => {
  let data;
  if (String(url).includes('/products?')) {
    productRequests++;
    data = { items: [{ id: 1, name: 'MEYLE Filter', sku: '001', regularPrice: 100, status: 'publish', stockStatus: 'instock' }], hasMore: false };
  } else if (String(url).includes('/fitments/options')) {
    optionRequests++;
    const params = new URL(String(url), location.origin).searchParams;
    data = { makes: ['Toyota'], models: ['Corolla'], years: ['2020'] };
    if (params.has('model')) data = { years: ['2020'] };
  } else if (String(url).includes('/fitments/products')) {
    data = { items: [], total: 0 };
  } else throw Error('Unexpected request ' + url);
  return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
};
const h = React.createElement;
createRoot(document.getElementById('root')).render(h(React.Fragment, null,
  h(WooCommercePage, { status: { configured: true, connected: true, storeUrl: 'https://example.com' }, canImportCatalog: true, onRefresh() {}, onAction() {}, onImportOrders() {} }),
  h(WebsiteOrdersPage, { orders: [], connected: true, onImport() {}, onAssign() {}, onWhatsApp() {} }),
  h(CarCheckPage, { connected: true })
));
const wait = () => new Promise(resolve => setTimeout(resolve, 40));
async function until(test) { for (let i = 0; i < 100; i++) { if (test()) return; await wait(); } throw Error('Timed out'); }
try {
  await until(() => document.querySelector('.woo-catalog button') && optionRequests);
  document.querySelector('.woo-catalog button').click();
  await until(() => document.querySelector('.woo-product-identity'));
  if (document.querySelectorAll('.woo-operation-list article').length !== 3) throw Error('Operations missing');
  document.querySelector('.woo-catalog button').click();
  await until(() => productRequests >= 2);
  if (!document.querySelector('.website-orders-panel')) throw Error('Orders missing');
  await until(() => document.querySelector('.car-check-fields select option[value="Toyota"]'));
  document.documentElement.dataset.theme = 'dark';
  if (getComputedStyle(document.querySelector('.woo-connection')).backgroundColor !== 'rgb(32, 43, 56)') throw Error('Dark theme failed');
  const car = document.querySelector('.car-check-page');
  car.style.width = '390px'; await wait();
  if (getComputedStyle(car.querySelector('.car-check-fields')).gridTemplateColumns.split(' ').length !== 1) throw Error('Mobile layout failed');
  document.getElementById('smoke').textContent = 'WOO_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'WOO_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'woo-smoke',
  resolveId(id) { if (id === 'virtual:woo-smoke') return String.fromCharCode(0) + id; },
  load(id) { if (id === String.fromCharCode(0) + 'virtual:woo-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/woo-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:woo-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'woo-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--window-size=1400,900', '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/woo-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('WOO_SMOKE_PASS'))
    throw new Error(result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000));
  console.log('WooCommerce browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('woo-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
