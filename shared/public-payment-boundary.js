import { renderPaymentOrigin } from './payment-origin.js';

export function paymentHostName(value) {
  const host = String(value || '').trim();
  if (!host || /[\s/@\\?#,]/.test(host)) return '';
  try { return new URL('http://' + host).hostname.toLowerCase().replace(/\.$/, ''); }
  catch { return ''; }
}

export function paymentHostNames(env = {}) {
  const sharedRenderHost = renderPaymentOrigin(env) ? new URL(renderPaymentOrigin(env)).hostname : '';
  const values = [env.PUBLIC_PAYMENT_HOSTS, env.PUBLIC_PAYMENT_URL, env.PUBLIC_APP_URL].filter(Boolean).join(',').split(',');
  return [...new Set(values.map(value => {
    try { return paymentHostName(value.includes('://') ? new URL(value.trim()).host : value); }
    catch { return ''; }
  }).filter(host => host && host !== sharedRenderHost))];
}

export function isPublicPaymentRequest(headers, hosts = [], { cloudflareAsPublic = true, quickTunnelsAsPublic = true, workerTunnelHost = '' } = {}) {
  const host = paymentHostName(headers.host);
  // A deliberately configured development worker tunnel may serve the normal login.
  // A payment hostname always takes precedence over the worker exception.
  if (hosts.includes(host)) return true;
  if (workerTunnelHost && host === paymentHostName(workerTunnelHost)) return false;
  return (cloudflareAsPublic && Boolean(headers['cf-connecting-ip'])) || (quickTunnelsAsPublic && host.endsWith('.trycloudflare.com'));
}

// Local development tunnels can serve the normal authenticated application.
// Explicit payment hosts remain restricted and production keeps its existing rules.
export function developmentTunnelBoundaryOptions(env = {}, development = false) {
  return development
    ? { cloudflareAsPublic: false, quickTunnelsAsPublic: false, workerTunnelHost: localWorkerTunnelHost(env) }
    : { workerTunnelHost: localWorkerTunnelHost(env) };
}

export function localWorkerTunnelHost(env = {}) {
  if (env.NODE_ENV === 'production') return '';
  const host = paymentHostName(env.LOCAL_WORKER_TUNNEL_HOST);
  return host.endsWith('.trycloudflare.com') && !paymentHostNames(env).includes(host) ? host : '';
}

export function isPublicPaymentPath(method, url) {
  const path = String(url || '').split('?')[0];
  if (method === 'POST' && /^\/p\/(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32})\/claim$/.test(path)) return true;
  // Razorpay validates the webhook signature before processing any event.
  if (method === 'POST' && path === '/api/webhooks/razorpay') return true;
  if (method !== 'GET' && method !== 'HEAD') return false;
  return /^\/p\/(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32})(?:\/(?:qr\.png|status))?$/.test(path)
    || /^\/api\/pay\/upi\/(?:[a-f0-9]{32}|[a-f0-9]{48})(?:\/qr\.png)?$/.test(path)
    || ['/api/pay/upi-style.css', '/api/pay/upi-client.js'].includes(path);
}

export function paymentBoundaryMiddleware(hosts = [], options = {}) {
  return (req, res, next) => {
    if (!isPublicPaymentRequest(req.headers, hosts, options) || isPublicPaymentPath(req.method, req.url)) return next();
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.end('Not found.');
  };
}
