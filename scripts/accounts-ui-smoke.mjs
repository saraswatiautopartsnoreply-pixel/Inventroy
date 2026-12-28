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
import { AccountsPage } from '/src/pages/Accounts.jsx';
const parties = [{ id: 'a', name: 'Acme', type: 'both', active: true }, { id: 'b', name: 'Beta', type: 'customer', active: true }];
const ledger = { openingPaise: 100, debitPaise: 1200, creditPaise: 300, closingPaise: 1000, pages: 1,
  items: [{ id: 's', reference: 'INV-123', date: '2026-12-26T12:00:00Z', kind: 'Sales invoice', side: 'debit', amountPaise: 1200,
    balancePaise: 1300, warehouse: 'SPB', document: { type: 'sales', id: 's' } }] };
const errors = [], requests = [];
window.addEventListener('error', e => errors.push(e.message));
window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
window.fetch = async path => {
  requests.push(String(path));
  const payload = String(path).includes('/ledger?') ? ledger : String(path).includes('/invoices/') ? { error: 'Test document unavailable' }
    : { items: parties, pages: 1 };
  return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
};
createRoot(document.getElementById('root')).render(React.createElement(AccountsPage, { user: { role: 'Admin' } }));
const wait = async fn => {
  for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 30)); }
  throw Error('Timed out: ' + document.body.innerText);
};
try {
  await wait(() => document.querySelector('.account-document-link'));
  if (!document.body.innerText.includes('Acme') || !document.querySelector('.account-table tfoot')) throw Error('Missing ledger');
  if (!document.querySelector('.account-table thead').textContent.includes('Invoice / transaction')
    || !document.querySelector('.account-reference-cell').textContent.includes('INV-123')) throw Error('Missing invoice reference');
  document.querySelector('.account-document-link').click();
  await wait(() => document.querySelector('[role=dialog]'));
  if (!requests.some(p => p.includes('/invoices/sales/'))) throw Error('Missing invoice request');
  document.querySelector('[aria-label=Close]').click();
  document.querySelector('.account-chooser summary').click();
  await wait(() => [...document.querySelectorAll('.account-list button')].some(b => b.textContent.includes('Beta')));
  [...document.querySelectorAll('.account-list button')].find(b => b.textContent.includes('Beta')).click();
  await wait(() => document.querySelector('.account-chooser summary').textContent.includes('Beta') && requests.some(p => p.includes('/b/ledger')));
  if (document.querySelector('.account-chooser').open || errors.length) throw Error('Chooser or runtime error ' + errors.join());
  document.getElementById('smoke').textContent = 'ACCOUNTS_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'ACCOUNTS_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({
  configFile: false, plugins: [react(), {
    name: 'accounts-smoke',
    resolveId(id) { if (id === 'virtual:accounts-smoke') return String.fromCharCode(0) + 'accounts-smoke'; },
    load(id) { if (id === String.fromCharCode(0) + 'accounts-smoke') return harness; },
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url !== '/accounts-smoke') return next();
        const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:accounts-smoke"></script></body></html>');
        res.setHeader('Content-Type', 'text/html'); res.end(html);
      });
    },
  }], server: { host: '127.0.0.1', port: 0 },
});
const profile = await mkdtemp(join(tmpdir(), 'accounts-ui-smoke-'));
try {
  await server.listen();
  const port = server.httpServer.address().port;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + port + '/accounts-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('ACCOUNTS_SMOKE_PASS'))
    throw new Error('Browser smoke failed: ' + (result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000)));
  console.log('Accounts ledger browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  const tempRoot = await realpath(tmpdir());
  if (resolved && dirname(resolved) === tempRoot && basename(resolved).startsWith('accounts-ui-smoke-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
