// Optional Chromium print regression. Set CHROME_PATH, INVOICE_PDF_PATH and INVOICE_CASE (sales, purchase or long).
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const scratch = await mkdtemp(join(tmpdir(), 'invoice-print-smoke-'));
const pdf = process.env.INVOICE_PDF_PATH ? resolve(process.env.INVOICE_PDF_PATH) : join(scratch, 'invoice.pdf');
const harness = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import '/src/styles/index.css';
import { InvoiceModal } from '/src/components/billing/InvoiceModal.jsx';
import { PurchaseInvoiceModal } from '/src/components/billing/PurchaseInvoiceModal.jsx';
import { InvoiceProfileContext } from '/src/components/billing/InvoiceProfileContext.jsx';
const order = { invoiceNumber: 'INV-TEST-001', orderNumber: 'SO-TEST-001', createdAt: '2026-12-26T12:00:00Z',
  warehouse: 'SPB', paymentStatus: 'partial', paymentMethod: 'cash', subtotal: 1000, taxAmount: 180,
  total: 1180, amountPaid: 500, balanceDue: 680, customer: { name: 'Test buyer', address: 'Test address' },
  items: [{ sku: 'SKU-001', name: 'Test part', brand: 'Test brand', category: 'Brakes', quantity: 1, unitPrice: 1000, gstRate: 18, lineTotal: 1180 }] };
const scenario = new URLSearchParams(location.search).get('case');
const entry = { number: 'PUR-TEST-001', createdAt: order.createdAt, warehouse: 'SPB', supplier: 'Test supplier',
  supplierReference: 'SUP-001', settlement: { supplier: { totalPaise: 118000, paidPaise: 50000, duePaise: 68000, status: 'partial' } },
  items: [{ ...order.items[0], name: '', unitCost: 1180 }] };
if (scenario === 'long') order.items = Array.from({ length: 70 }, (_, i) => ({ ...order.items[0], sku: 'SKU-' + i }));
createRoot(document.getElementById('root')).render(React.createElement(InvoiceProfileContext.Provider,
  { value: { legalName: 'Test registered business', address: 'Registered address', gstin: '07ABCDE1234F1Z5' } },
  scenario === 'purchase' ? React.createElement(PurchaseInvoiceModal, { entry, onClose() {} })
    : React.createElement(InvoiceModal, { order, onClose() {} })));
window.print = () => {};
window.open = () => {
  const frame = document.createElement('iframe');
  frame.id = 'preview-frame'; frame.hidden = true; document.body.append(frame);
  return frame.contentWindow;
};
const waitFor = async fn => {
  for (let i = 0; i < 100; i++) {
    const value = fn(); if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('Timed out waiting for invoice UI: ' + document.querySelector('.invoice-print-options')?.parentElement.textContent);
};
(async () => {
  try {
        (await waitFor(() => document.querySelector('.id-actions .button-primary'))).click();
        const checkbox = await waitFor(() => document.querySelector('.invoice-print-options input'));
        if (scenario === 'compact') checkbox.click();
        const open = await waitFor(() => {
          const button = checkbox.closest('.modal').querySelector('.modal-actions .button-primary');
          return !button.disabled && (scenario !== 'compact' || checkbox.checked) && button;
        });
        open.click();
        const frame = await waitFor(() => document.getElementById('preview-frame'));
        const preview = frame.contentDocument;
        const article = preview.querySelector('.invoice-document');
        if (!article) throw Error('Missing preview');
        if (scenario === 'compact' && (!article.textContent.includes('Brakes') || article.textContent.includes('SKU-001') || article.textContent.includes('Test part')))
          throw Error('Compact preview exposed product details');
        if (scenario === 'purchase') {
          const cell = article.querySelector('.id-lines tbody tr').cells[1];
          if (cell.textContent.split('SKU-001').length !== 2 || !cell.textContent.includes('Test brand · Brakes'))
            throw Error('Purchase description repeats the SKU or omits category');
        }
        const root = document.createElement('div');
        root.className = 'invoice-print-root';
        root.append(document.importNode(article, true));
        document.body.append(root);
        document.body.classList.add('is-printing-invoice');
        await fetch('/invoice-smoke-result?ok=1');
  } catch (error) { await fetch('/invoice-smoke-result?error=' + encodeURIComponent(error.message)); }
})();
`;
let smokeResult = '';
const server = await createServer({ configFile: false, plugins: [react(), {
  name: 'invoice-print-smoke',
  resolveId(id) { if (id === 'virtual:invoice-print-smoke') return '\0invoice-print-smoke'; },
  load(id) { if (id === '\0invoice-print-smoke') return harness; },
  configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (req.url?.startsWith('/invoice-smoke-result?')) {
        smokeResult = req.url; res.end('ok'); return;
      }
      if (req.url?.split('?')[0] !== '/invoice-print-smoke') return next();
      const html = await vite.transformIndexHtml(req.url, '<html><body><div id="root"></div><script type="module" src="/@id/virtual:invoice-print-smoke"></script></body></html>');
      res.setHeader('Content-Type', 'text/html'); res.end(html);
    });
  }
}], server: { host: '127.0.0.1', port: 0 } });
try {
  await server.listen();
  const scenario = process.env.INVOICE_CASE || 'sales';
  if (!['sales', 'purchase', 'long', 'compact'].includes(scenario)) throw Error('Unknown invoice case');
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/invoice-print-smoke?case=' + scenario;
  await new Promise((resolve, reject) => {
    const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--user-data-dir=' + join(scratch, 'profile'), '--print-to-pdf=' + pdf, '--no-pdf-header-footer',
      '--virtual-time-budget=4000', url], { windowsHide: true });
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(Error(errors.slice(-1200))));
  });
  const bytes = await readFile(pdf);
  if (smokeResult !== '/invoice-smoke-result?ok=1') throw Error('Invoice UI failed: ' + (smokeResult || 'no result'));
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) || bytes.length < 4000) throw Error('Invalid printed PDF');
  console.log('Invoice PDF generated successfully.');
} finally {
  await server.close();
  const path = await realpath(scratch).catch(() => null);
  if (path && dirname(path) === await realpath(tmpdir()) && basename(path).startsWith('invoice-print-smoke-'))
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
