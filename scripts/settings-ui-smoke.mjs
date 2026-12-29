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
import { SystemSettingsPage } from '/src/pages/SystemSettings.jsx';
import '/src/styles/index.css';
const settings = { allowZeroStockSales: true, upiPayment: { upiId: 'parts@bank', payeeName: 'Parts' }, useCurrentPaymentOrigin: true };
let saved;
createRoot(document.getElementById('root')).render(React.createElement(SystemSettingsPage, { settings, onSave: async value => { saved = value; } }));
const wait = () => new Promise(resolve => setTimeout(resolve, 60));
try {
  for (let i = 0; i < 100 && !document.querySelector('.settings-workspace'); i++) await wait();
  const form = document.querySelector('.settings-workspace');
  if (!form || form.querySelectorAll('.config-section').length !== 3) throw Error('Missing sections');
  const toggle = form.querySelector('.config-fields .config-toggle input');
  toggle.click(); await wait();
  if (!form.querySelector('input[placeholder*=trycloudflare]')) throw Error('Manual address missing');
  form.requestSubmit(); await wait();
  if (saved?.useCurrentPaymentOrigin !== false) throw Error('Toggle not saved');
  const section = form.querySelector('.config-section');
  if (getComputedStyle(section).gridTemplateColumns.split(' ').length !== 2) throw Error('Desktop layout failed');
  document.documentElement.dataset.theme = 'dark'; await wait();
  if (getComputedStyle(section).backgroundColor !== 'rgb(32, 43, 56)') throw Error('Dark theme failed');
  form.style.width = '390px'; await wait();
  if (getComputedStyle(section).gridTemplateColumns.split(' ').length !== 1) throw Error('Narrow layout failed');
  if (form.scrollWidth > form.clientWidth + 1) throw Error('Horizontal overflow');
  document.getElementById('smoke').textContent = 'SETTINGS_SMOKE_PASS';
} catch (error) { document.getElementById('smoke').textContent = 'SETTINGS_SMOKE_FAIL ' + error.message; }
`;
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'settings-smoke',
  resolveId(id) { if (id === 'virtual:settings-smoke') return String.fromCharCode(0) + id; },
  load(id) { if (id === String.fromCharCode(0) + 'virtual:settings-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url !== '/settings-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><pre id="smoke"></pre><script type="module" src="/@id/virtual:settings-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  },
}], server: { host: '127.0.0.1', port: 0 } });
const profile = await mkdtemp(join(tmpdir(), 'settings-ui-smoke-'));
try {
  await server.listen();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + profile, '--window-size=1400,900', '--dump-dom', '--virtual-time-budget=10000',
      'http://127.0.0.1:' + server.httpServer.address().port + '/settings-smoke'], { windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  if (result.code !== 0 || !result.stdout.includes('SETTINGS_SMOKE_PASS'))
    throw new Error(result.stdout.match(/<pre id="smoke">[\s\S]*?<\/pre>/)?.[0] || result.stderr.slice(-1000));
  console.log('Settings browser smoke passed.');
} finally {
  await server.close();
  const resolved = await realpath(profile).catch(() => null);
  if (resolved && dirname(resolved) === await realpath(tmpdir()) && basename(resolved).startsWith('settings-ui-smoke-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
