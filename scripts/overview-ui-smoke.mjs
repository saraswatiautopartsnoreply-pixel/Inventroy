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
import { Overview } from '/src/pages/Dashboard.jsx';
import '/src/styles/index.css';
const requests = [];
window.fetch = async (url) => {
  requests.push(String(url));
  return new Response(JSON.stringify({ items: [{ id: 'p1', sku: '001', name: 'Filter', brand: 'MEYLE', reorderPoint: 5, locations: [{ warehouse: 'KG', qty: 0, reserved: 0 }] }] }), { headers: { 'content-type': 'application/json' } });
};
const props = { products: [], totalSkus: 100, totalUnits: 42, lowStock: 5, activity: [], orders: [], productSummary: { warehouses: { KG: 42, SPB: 0, BG: 0, PB: 0 }, warehouseLowStock: { KG: 2, SPB: 0, BG: 0, PB: 0 } }, canEdit: true, canSell: true, onInventory() {}, onImport() {}, onAddProduct() {}, onSell() {}, onPacking() {}, onActivity() {}, onSalesHistory() {}, onOpenProduct() {} };
createRoot(document.getElementById('root')).render(React.createElement(Overview, props));
const wait = () => new Promise(resolve => setTimeout(resolve, 40));
async function until(test) { for (let i = 0; i < 100; i++) { if (test()) return; await wait(); } throw Error('Timed out'); }
try {
  await until(() => document.querySelector('.dashboard-product-link'));
  if (document.querySelectorAll('.dashboard-kpis article').length !== 5) throw Error('Missing metrics');
  if (document.querySelectorAll('.dashboard-warehouse-grid article').length !== 4) throw Error('Missing warehouses');
  [...document.querySelectorAll('.dashboard-warehouse-tabs button')].find(el => el.textContent === 'KG').click();
  await until(() => requests.some(url => url.includes('warehouse=KG')));
  document.documentElement.dataset.theme = 'dark';
  if (getComputedStyle(document.querySelector('.dashboard-panel')).backgroundColor !== 'rgb(32, 43, 56)') throw Error('Dark theme failed');
  const root = document.querySelector('.overview-workspace'); root.style.width = '390px'; await wait();
  if (getComputedStyle(root.querySelector('.dashboard-kpis')).gridTemplateColumns.split(' ').length !== 2) throw Error('Mobile layout failed');
  document.getElementById('smoke').textContent = 'OVERVIEW_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'OVERVIEW_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'overview-smoke',
  resolveId(id) { if (id === 'virtual:overview-smoke') return String.fromCharCode(0) + id; },
  load(id) { if (id === String.fromCharCode(0) + 'virtual:overview-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/overview-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:overview-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'overview-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--window-size=1400,900', '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/overview-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('OVERVIEW_SMOKE_PASS'))
    throw new Error(result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000));
  console.log('Overview browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('overview-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
