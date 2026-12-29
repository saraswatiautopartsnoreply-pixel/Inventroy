import { InvoiceArchive } from '../models/InvoiceArchive.js';
import { readVerifiedInvoice } from '../services/invoice-archive.js';

const escape = value => String(value || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tokenPattern = /^[A-Za-z0-9_-]{32}$/;

export function registerPublicInvoiceRoutes(context, Archive = InvoiceArchive) {
  const { app, rateLimit, downloadInvoiceFile: downloadBackblazeMedia } = context;
  const limit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false });
  const headers = res => res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
  async function find(req, res) {
    headers(res);
    if (!tokenPattern.test(req.params.token)) { res.status(404).send('Invoice not found.'); return null; }
    let row = await Archive.findOne({ token: req.params.token, status: 'ready' }).lean();
    if (!row) { res.status(404).send('Invoice not found.'); return null; }
    if (+new Date(row.expiresAt) <= Date.now()) { res.status(410).send('This invoice link has expired.'); return null; }
    if (row.canonicalArchiveId) {
      const canonical = await Archive.findById(row.canonicalArchiveId).lean();
      if (!canonical || canonical.status !== 'ready' || +new Date(canonical.expiresAt) <= Date.now()) {
        res.status(503).send('The archived invoice is temporarily unavailable.'); return null;
      }
      row = { ...canonical, expiresAt: row.expiresAt };
    }
    return row;
  }
  app.get('/i/download.js', limit, (_req, res) => {
    headers(res);
    res.type('application/javascript').send("window.addEventListener('load',function(){var a=document.getElementById('download');if(a)a.click();});");
  });
  app.get('/i/:token/bill.pdf', limit, async (req, res, next) => {
    try {
      const row = await find(req, res); if (!row) return;
      const pdf = await readVerifiedInvoice(row, downloadBackblazeMedia);
      const name = String(row.reference || 'invoice').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100) + '.pdf';
      res.set('Content-Disposition', (req.query.inline === '1' ? 'inline' : 'attachment') + '; filename="' + name + '"');
      return res.type('application/pdf').send(pdf);
    } catch (error) { return next(Object.assign(new Error('The archived invoice is temporarily unavailable.'), { status: 503, cause: error })); }
  });
  app.get('/i/:token', limit, async (req, res, next) => {
    try {
      const row = await find(req, res); if (!row) return;
      // Show the verification mark only after checking the actual stored PDF.
      await readVerifiedInvoice(row, downloadBackblazeMedia);
      const href = '/i/' + req.params.token + '/bill.pdf';
      const html = [
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Verified invoice</title>',
        '<style>body{font-family:system-ui,sans-serif;background:#f1f5f7;color:#172b40;margin:0;min-height:100vh;display:grid;place-items:center}main{background:white;border:1px solid #d5e1e8;border-radius:16px;padding:30px;max-width:420px;margin:16px;text-align:center}.tick{display:inline-grid;place-items:center;width:64px;height:64px;border-radius:50%;background:#e0f5e8;color:#08733a;font-size:40px;font-weight:700}h1{font-size:24px}p{color:#526779}a{display:inline-block;background:#155a78;color:white;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600}</style>',
        '<script src="/i/download.js" defer></script></head><body><main><div class="tick" aria-label="Verified">✓</div><h1>Invoice verified</h1>',
        '<p>' + escape(row.reference) + '</p><p>This PDF matches the archived bill. Your download should start automatically.</p>',
        '<a id="download" href="' + href + '" download>Download bill PDF</a><p>Available until ' + escape(new Date(row.expiresAt).toISOString().slice(0, 10)) + '.</p></main></body></html>',
      ].join('');
      return res.type('html').send(html);
    } catch (error) { return next(Object.assign(new Error('The archived invoice is temporarily unavailable.'), { status: 503, cause: error })); }
  });
}
