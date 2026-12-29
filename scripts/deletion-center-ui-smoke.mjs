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
import { DeletionCenter } from '/src/pages/DeletionCenter.jsx';
import '/src/styles/index.css';
const requests = [];
window.fetch = async (url, options = {}) => {
  requests.push([String(url), options.method || 'GET']);
  const payload = String(url).includes('deletion-audit')
    ? { items: [{ id: 'a', reference: 'INV-1', type: 'sales', reason: 'Duplicate', actorName: 'Admin', createdAt: '2026-12-26T12:00:00Z' }] }
    : String(url).includes('deletion-preview') ? { reference: 'INV-1', facts: [], items: [], payments: [], locations: [], warnings: [], type: 'sales' }
    : { items: [{ id: 's', reference: 'INV-1', party: 'RK', warehouse: 'SPB', status: 'completed' }], total: 1 };
  return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
};
createRoot(document.getElementById('root')).render(React.createElement(DeletionCenter));
const waitFor = async fn => {
  for (let i = 0; i < 150; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 30)); }
  throw Error('Timed out: ' + document.body.innerText);
};
try {
  await waitFor(() => document.querySelector('.deletion-table tbody tr'));
  const center = document.querySelector('.deletion-center');
  center.querySelector('.deletion-action button').click();
  await waitFor(() => document.querySelector('.delete-preview'));
  document.querySelector('[aria-label=Close]').click();
  await waitFor(() => !document.querySelector('[role=dialog]'));
  [...center.querySelectorAll('nav button')].find(b => b.textContent.includes('audit')).click();
  await waitFor(() => center.querySelector('.deletion-audit-table tbody tr'));
  if (!center.textContent.includes('Duplicate')) throw Error('Audit reason missing');
  document.documentElement.dataset.theme = 'dark';
  center.style.width = '390px';
  if (getComputedStyle(center.querySelector('tbody tr')).display !== 'grid') throw Error('Mobile layout missing');
  if (requests.some(([, method]) => method === 'DELETE')) throw Error('Unexpected deletion');
  document.getElementById('smoke').textContent = 'DELETION_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'DELETION_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'deletion-smoke',
  resolveId(id) { if (id === 'virtual:deletion-smoke') return String.fromCharCode(0) + id; },
  load(id) { if (id === String.fromCharCode(0) + 'virtual:deletion-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/deletion-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:deletion-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'deletion-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--window-size=1400,900', '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/deletion-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('DELETION_SMOKE_PASS'))
    throw new Error(result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000));
  console.log('Deletion center browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('deletion-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
