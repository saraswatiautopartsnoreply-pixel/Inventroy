import QRCode from 'qrcode';
import { fileURLToPath } from 'node:url';
import { upiPaymentUri, validUpiId } from '../../shared/upi-payment.js';
import { demoUpiRequests } from '../services/upi-request-store.js';
import { publicUpiOrigin } from '../../shared/payment-origin.js';
import { currentPaymentOrigin, resolvePaymentOrigin } from '../services/payment-share-origin.js';
export { publicUpiOrigin } from '../../shared/payment-origin.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
export const validShareToken = token => typeof token === 'string' && /^(?:[a-f0-9]{32}|[a-f0-9]{48})$/.test(token);
export const upiSharePath = token => validShareToken(token) ? '/p/' + Buffer.from(token, 'hex').toString('base64url') : '';
export function upiTokenFromCode(code) {
  if (typeof code !== 'string' || !/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32})$/.test(code)) return '';
  const token = Buffer.from(code, 'base64url').toString('hex');
  return validShareToken(token) && upiSharePath(token) === '/p/' + code ? token : '';
}
export function upiPagePlatform(userAgent = '') {
  if (/Android/i.test(userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  return 'other';
}

export function paymentChromeIntent(origin, token) {
  const base = publicUpiOrigin(origin);
  const path = upiSharePath(token);
  if (!base || !path) return '';
  return `intent://${new URL(base).host}${path}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(base + path)};end`;
}

export async function renderUpiPaymentPage(row, { imageUrl = '', platform = 'other', chromeIntent = '' } = {}) {
  const pending = row.status === 'pending' && validUpiId(row.upiId) && Number.isSafeInteger(row.amountPaise) && row.amountPaise > 0;
  const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(row.amountPaise / 100);
  const uri = pending ? upiPaymentUri(row) : '';
  const query = pending ? uri.slice('upi://pay?'.length) : '';
  const appLinks = pending ? (platform === 'android' ? [
    ['Google Pay', 'com.google.android.apps.nbu.paisa.user'], ['PhonePe', 'com.phonepe.app'],
    ['Paytm', 'net.one97.paytm']
  ].map(([name, packageName]) => [name, `intent://pay?${query}#Intent;scheme=upi;action=android.intent.action.VIEW;package=${packageName};end`]) : [
    ['Google Pay', 'tez://upi/pay?' + query], ['PhonePe', 'phonepe://pay?' + query],
    ['Paytm', 'paytmmp://pay?' + query]
  ]).concat([['Other UPI apps', uri]]).map(([name, link]) => `<a class="pay-button" href="${escapeHtml(link)}">${escapeHtml(name)}</a>`).join('') : '';
  const qr = pending ? await QRCode.toDataURL(uri, { width: 320, margin: 2, errorCorrectionLevel: 'M' }) : '';
  const title = pending ? 'Pay ' + amount.replace(/\.00$/, '') : row.status === 'verified' ? 'Payment confirmed' : 'Request cancelled';
  const meta = pending ? `<meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="UPI payment to ${escapeHtml(row.payeeName)}">${imageUrl ? `<meta property="og:image" content="${escapeHtml(imageUrl)}">` : ''}` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title>
    <link rel="stylesheet" href="/api/pay/upi-style.css"><script src="/api/pay/upi-client.js" defer></script>${meta}</head><body><main class="pay-card">
    <div class="eyebrow">Direct UPI payment</div><h1>${escapeHtml(title)}</h1>
    ${pending ? `<a class="amount amount-link" href="#upi-apps">${escapeHtml(amount)}</a>` : `<p class="amount">${escapeHtml(amount)}</p>`}<p class="payee">Payee · <strong>${escapeHtml(row.payeeName)}</strong></p>
    ${pending ? `<section id="payment-options"><section id="upi-apps"><h2>Choose your UPI app</h2><div class="app-options">${appLinks}</div></section>
    ${platform === 'android' && chromeIntent ? `<p class="hint"><a href="${escapeHtml(chromeIntent)}">Open payment page in Chrome</a></p>` : ''}
    <p class="hint">If WhatsApp keeps this page inside its browser, use its menu to open the page in Chrome or your phone browser, then choose your UPI app.</p>
    <div class="qr-box"><img src="${qr}" alt="Scan this QR with a UPI app" width="240" height="240"></div>
    <p class="hint">You can also scan the QR from another device.</p>
    <p class="hint">Check the payee and amount in your UPI app before approving.</p>
    <button type="button" id="paid-question">I have paid</button></section>`
      : '<p class="hint">This payment request is no longer available for payment.</p>'}
    <section id="confirmation" hidden><h2>Did you pay ${escapeHtml(amount)}?</h2><button id="paid-yes" type="button">Yes, I paid</button> <button id="paid-no" type="button">Not yet</button>
      <form id="claim-form" hidden><label>Last 4 or 5 digits of your bank reference (optional)<input id="reference-suffix" inputmode="numeric" pattern="[0-9]{4,5}" maxlength="5" autocomplete="off"></label><button type="submit">Submit for verification</button></form></section>
    <section id="verification" ${row.status === 'verified' ? '' : 'hidden'} role="status"><div id="payment-indicator" class="verified-tick">${row.status === 'verified' ? '✓' : ''}</div><h2 id="payment-status">${row.status === 'verified' ? 'Payment received' : ''}</h2><p id="payment-message">${row.status === 'verified' ? 'Your payment has been confirmed by our staff.' : ''}</p></section>
    <p id="payment-error" role="alert" hidden></p>
    <div class="reference">Reference · ${escapeHtml(row.reference)}</div></main></body></html>`;
}

export function registerPublicUpiRoutes(context) {
  const { app, rateLimit, ipKeyGenerator } = context;
  const limiter = rateLimit ? rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(ipKeyGenerator ? { keyGenerator: req => ipKeyGenerator(req.ip) } : {}) }) : (_req, _res, next) => next();
  const lookup = async token => {
    if (!validShareToken(token)) return null;
    // Routes are registered before the database connects during startup.
    if (context.dataSource !== 'mongodb') return demoUpiRequests.find(row => row.shareToken === token) || null;
    const { UpiRequest } = await import('../models/UpiRequest.js');
    return UpiRequest.findOne({ shareToken: token }).select('upiId payeeName amountPaise description reference status customerClaimedAt').lean();
  };
  const headers = res => res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' });
  const paymentPage = async (req, res, next) => {
    try {
      headers(res);
      const token = req.params.code ? upiTokenFromCode(req.params.code) : req.params.token;
      const row = await lookup(token);
      if (!row) return res.status(404).type('text').send('Payment link not found.');
      const settings = context.loadSystemSettings ? await context.loadSystemSettings() : {};
      const origin = await resolvePaymentOrigin(settings, process.env, currentPaymentOrigin(req));
      const imageUrl = origin ? origin + upiSharePath(token) + '/qr.png' : '';
      const browserOrigin = origin || publicUpiOrigin('https://' + (req.get('host') || ''));
      res.vary('User-Agent');
      return res.type('html').send(await renderUpiPaymentPage(row, { imageUrl, platform: upiPagePlatform(req.get('user-agent')),
        chromeIntent: paymentChromeIntent(browserOrigin, token) }));
    } catch (error) { return next(error); }
  };
  const paymentQr = async (req, res, next) => {
    try {
      headers(res);
      const row = await lookup(req.params.code ? upiTokenFromCode(req.params.code) : req.params.token);
      if (!row || row.status !== 'pending' || !validUpiId(row.upiId) || !Number.isSafeInteger(row.amountPaise) || row.amountPaise < 1) return res.status(404).end();
      return res.type('png').send(await QRCode.toBuffer(upiPaymentUri(row), { width: 320, margin: 2 }));
    } catch (error) { return next(error); }
  };
  app.get('/p/:code', limiter, paymentPage);
  app.get('/p/:code/status', limiter, async (req, res, next) => {
    try {
      headers(res);
      const row = await lookup(upiTokenFromCode(req.params.code));
      if (!row) return res.status(404).json({ error: 'Payment link not found.' });
      return res.json({ status: row.status, claimed: Boolean(row.customerClaimedAt) });
    } catch (error) { return next(error); }
  });
  app.post('/p/:code/claim', limiter, async (req, res, next) => {
    try {
      headers(res);
      const token = upiTokenFromCode(req.params.code);
      const suffix = String(req.body?.suffix || '').trim();
      if (!token || (suffix && !/^\d{4,5}$/.test(suffix))) return res.status(400).json({ error: 'Enter 4 or 5 digits, or leave blank.' });
      const row = await lookup(token);
      if (!row || row.status !== 'pending') return res.status(409).json({ error: 'This payment request is no longer pending.' });
      if (context.dataSource === 'mongodb') {
        const { UpiRequest } = await import('../models/UpiRequest.js');
        const result = await UpiRequest.updateOne({ shareToken: token, status: 'pending', customerClaimedAt: null },
          { $set: { customerClaimedAt: new Date(), customerReferenceSuffix: suffix } });
        if (!result.matchedCount) return res.status(409).json({ error: 'This request has already been submitted or closed.' });
      } else {
        row.customerClaimedAt ||= new Date();
        row.customerReferenceSuffix ||= suffix;
      }
      return res.json({ status: 'pending', claimed: true });
    } catch (error) { return next(error); }
  });
  app.get('/p/:code/qr.png', limiter, paymentQr);
  app.get('/api/pay/upi/:token', limiter, paymentPage);
  app.get('/api/pay/upi/:token/qr.png', limiter, paymentQr);
  app.get('/api/pay/upi-style.css', (_req, res) => {
    res.type('css').send(`
      [hidden]{display:none!important}button{cursor:pointer;border:0;border-radius:9px;padding:11px 16px;background:#1d60bd;color:white;font:inherit;margin:6px}input{display:block;margin:10px auto;padding:10px;max-width:100%}.verified-tick{font-size:90px;color:#159447;font-weight:bold;line-height:1.2}.verifying-icon{font-size:48px;color:#2760a7}*{box-sizing:border-box}body{margin:0;background:#eef3f8;color:#172b40;font:16px system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px}
      .pay-card{width:min(100%,420px);background:#fff;border:1px solid #d9e3ed;border-radius:18px;padding:26px;text-align:center;box-shadow:0 10px 35px #18334c16}
      .eyebrow{color:#2760a7;font-weight:700;font-size:12px;letter-spacing:.1em;text-transform:uppercase}h1{font-size:22px;margin:10px 0}.amount{display:block;font-size:34px;font-weight:750;margin:12px 0}.amount-link{color:#1d60bd;text-decoration:underline;text-underline-offset:4px}.payee,.hint,.reference{overflow-wrap:anywhere}.payee{margin:0 0 16px}.qr-box{display:grid;place-items:center;margin:12px auto}.qr-box img{max-width:100%;height:auto}h2{font-size:16px;margin:12px 0}.app-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.pay-button{display:block;background:#1d60bd;color:white;text-decoration:none;border-radius:10px;padding:12px 6px;font-size:14px;font-weight:700}.hint,.reference{font-size:13px;color:#50657b;line-height:1.5}.reference{border-top:1px solid #d9e3ed;margin-top:18px;padding-top:12px}
    `);
  });
  app.get('/api/pay/upi-client.js', (_req, res) => res.type('application/javascript').sendFile(fileURLToPath(new URL('../public/upi-client.js', import.meta.url))));
}
