// Set CHROME_PATH to use a different Chromium executable.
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
import { ReportsPage } from '/src/pages/Reports.jsx';
import '/src/styles/index.css';
let refreshed = false;
const report = { revenue: 1500, orderCount: 2, itemsSold: 3, bestSellers: [{ name: 'MEYLE Filter', sku: '001-321', units: 3, revenue: 1500 }] };
createRoot(document.getElementById('root')).render(React.createElement(ReportsPage, { report, onRefresh: async () => { refreshed = true; } }));
const wait = () => new Promise(resolve => setTimeout(resolve, 40));
try {
  for (let i = 0; i < 100 && !document.querySelector('.report-table tbody tr'); i++) await wait();
  const page = document.querySelector('.sales-report');
  if (!page || page.querySelectorAll('.report-metric').length !== 4) throw Error('Metrics missing');
  page.querySelector('.report-refresh').click(); await wait();
  if (!refreshed) throw Error('Refresh failed');
  document.documentElement.dataset.theme = 'dark';
  if (getComputedStyle(page.querySelector('.report-ranking')).backgroundColor !== 'rgb(32, 43, 56)') throw Error('Dark theme failed');
  page.style.width = '390px'; await wait();
  if (getComputedStyle(page.querySelector('.report-metrics')).gridTemplateColumns.split(' ').length !== 2) throw Error('Mobile metrics failed');
  document.getElementById('smoke').textContent = 'REPORTS_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'REPORTS_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'reports-smoke',
  resolveId(id) { if (id === 'virtual:reports-smoke') return String.fromCharCode(0) + id; },
  load(id) { if (id === String.fromCharCode(0) + 'virtual:reports-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/reports-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:reports-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'reports-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--window-size=1400,900', '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/reports-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('REPORTS_SMOKE_PASS'))
    throw new Error(result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000));
  console.log('Reports browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('reports-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
