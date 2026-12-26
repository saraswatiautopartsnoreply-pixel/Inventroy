// Optional browser regression test. Set CHROME_PATH to a Chromium browser executable.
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
import { TransactionsPage } from '/src/pages/Transactions.jsx';
const docs = { items: [], pages: 1, totals: { count: 0, credit: 0, debit: 0, notes: { credit: 0, debit: 0 }, warehouses: {} } };
const balances = { items: [{ id: 'b', reference: 'BAL-1', side: 'receivable', amountPaise: 100, warehouse: 'SPB' }],
  pages: 1, total: 1, totals: { receivable: 100, payable: 0, warehouses: {} } };
const links = { items: [{ id: 'l', type: 'standalone', reference: 'LINK-1', status: 'created',
  amountPaise: 100, paidPaise: 0, warehouse: 'SPB', url: 'https://example.com' }],
  pages: 1, total: 1, warehouses: { SPB: { count: 1, outstanding: 100 } } };
window.fetch = async path => {
  await new Promise(resolve => setTimeout(resolve, 100));
  const payload = String(path).includes('/links?') ? links : String(path).includes('/balances?') ? balances : docs;
  return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
};
const errors = [];
window.addEventListener('error', event => errors.push(event.message));
window.addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
createRoot(document.getElementById('root')).render(React.createElement(TransactionsPage, { user: { role: 'Admin' } }));
const waitFor = async predicate => {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 30)); }
  throw new Error('Timed out: ' + document.body.innerText);
};
const click = label => [...document.querySelectorAll('[role="tab"]')].find(el => el.textContent === label).click();
try {
  await waitFor(() => document.body.innerText.includes('No matching transactions'));
  click('Outstanding balances');
  await waitFor(() => document.body.innerText.includes('BAL-1'));
  click('Pending links');
  await waitFor(() => document.body.innerText.includes('LINK-1'));
  click('Documents');
  await waitFor(() => document.body.innerText.includes('No matching transactions'));
  click('Cash movements');
  await waitFor(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === 'Cash movements'
    && document.body.innerText.includes('Recorded receipts'));
  click('Pending links');
  await waitFor(() => document.body.innerText.includes('LINK-1'));
  if (errors.length || document.querySelector('[role="alert"]')) throw new Error(errors.join('; ') || document.body.innerText);
  document.getElementById('smoke').textContent = 'TRANSACTION_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'TRANSACTION_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({
  configFile: false, plugins: [react(), {
    name: 'transaction-smoke',
    resolveId(id) { if (id === 'virtual:transaction-smoke') return String.fromCharCode(0) + 'transaction-smoke'; },
    load(id) { if (id === String.fromCharCode(0) + 'transaction-smoke') return harness; },
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url !== '/transaction-smoke') return next();
        const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:transaction-smoke"></script></body></html>');
        res.setHeader('Content-Type', 'text/html'); res.end(html);
      });
    },
  }], server: { host: '127.0.0.1', port: 0 },
});
const profile = await mkdtemp(join(tmpdir(), 'transaction-ui-smoke-'));
try {
  await server.listen();
  const port = server.httpServer.address().port;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + port + '/transaction-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('TRANSACTION_SMOKE_PASS'))
    throw new Error('Browser smoke failed: ' + (result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000)));
  console.log('Transaction tab browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  const tempRoot = await realpath(tmpdir());
  if (resolved && dirname(resolved) === tempRoot && basename(resolved).startsWith('transaction-ui-smoke-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
