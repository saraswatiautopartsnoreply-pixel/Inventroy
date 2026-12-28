export function publicUpiOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
    return url.origin;
  } catch { return ''; }
}

// Render supplies this address to each web service automatically.
export function renderPaymentOrigin(env = {}) {
  const origin = publicUpiOrigin(env.RENDER_EXTERNAL_URL);
  if (!origin) return '';
  const url = new URL(origin);
  return !url.port && /^[a-z0-9-]+\.onrender\.com$/.test(url.hostname) ? origin : '';
}

export function paymentTunnelOrigin(value, workerHost = '') {
  const origin = publicUpiOrigin(value);
  if (!origin) return '';
  const url = new URL(origin);
  if (url.port || !/^[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com$/.test(url.hostname)
    || url.hostname === String(workerHost).trim().toLowerCase()) return '';
  return origin;
}

export function paymentTunnelInputError(value, workerHost = '') {
  const origin = publicUpiOrigin(value);
  if (origin && new URL(origin).hostname === String(workerHost).trim().toLowerCase()) {
    return 'This is the worker inventory address. Enter the address of a separate payment tunnel to keep the worker login private.';
  }
  if (!paymentTunnelOrigin(value, workerHost)) {
    return 'Enter the HTTPS trycloudflare.com address from the separate payment tunnel.';
  }
  return '';
}
