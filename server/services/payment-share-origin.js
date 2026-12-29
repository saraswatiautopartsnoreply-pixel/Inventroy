import { open } from 'node:fs/promises';
import { paymentTunnelOrigin, publicUpiOrigin, renderPaymentOrigin } from '../../shared/payment-origin.js';

// Accept the public HTTPS hostnames used for Render and local Cloudflare testing.
export function currentPaymentOrigin(request) {
  const host = String(request?.get?.('host') || request?.headers?.host || '').toLowerCase();
  if (!/^[a-z0-9-]+\.(?:trycloudflare\.com|onrender\.com)$/.test(host)) return '';
  return 'https://' + host;
}

export async function resolvePaymentOrigin(settings = {}, env = process.env, currentOrigin = '') {
  if (settings.useCurrentPaymentOrigin === true) return publicUpiOrigin(currentOrigin);
  const renderOrigin = renderPaymentOrigin(env);
  if (renderOrigin && !(settings.useCurrentPaymentOrigin === false && settings.paymentTunnelUrl)) return renderOrigin;
  const worker = env.LOCAL_WORKER_TUNNEL_HOST || '';
  if (env.PAYMENT_TUNNEL_LOG_FILE) {
    let file;
    try {
      file = await open(env.PAYMENT_TUNNEL_LOG_FILE, 'r');
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(size, 65536));
      await file.read(buffer, 0, buffer.length, Math.max(0, size - buffer.length));
      const matches = buffer.toString('utf8').match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com\b/gi) || [];
      return paymentTunnelOrigin(matches.at(-1), worker);
    } catch { return ''; }
    finally { await file?.close(); }
  }
  if (settings.paymentTunnelUrl) return paymentTunnelOrigin(settings.paymentTunnelUrl, worker);
  const origin = publicUpiOrigin(env.PUBLIC_PAYMENT_URL);
  return origin && new URL(origin).hostname !== String(worker).trim().toLowerCase() ? origin : '';
}

export async function checkPaymentShareOrigin(value, path, fetchPage = fetch, env = process.env, { sharedOrigin = false } = {}) {
  const origin = publicUpiOrigin(value);
  if (!origin || !/^\/p\/(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32})$/.test(path || '')) return '';
  try {
    // The shared Render service intentionally also serves the worker login.
    if (!sharedOrigin && origin !== renderPaymentOrigin(env)) {
      const root = await fetchPage(origin, { redirect: 'error', signal: AbortSignal.timeout(6000) });
      if (root.status !== 404) return '';
    }
    const response = await fetchPage(origin + path, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return '';
    const html = await response.text();
    return html.includes('Direct UPI payment') ? origin : '';
  } catch { return ''; }
}
