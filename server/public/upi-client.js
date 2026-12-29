(() => {
  const options = document.getElementById('payment-options');
  const confirmation = document.getElementById('confirmation');
  const verification = document.getElementById('verification');
  if (!options) return;
  const byId = id => document.getElementById(id);
  const legacy = location.pathname.match(/^\/api\/pay\/upi\/([a-f0-9]{32}|[a-f0-9]{48})$/);
  const base = legacy ? '/p/' + btoa(String.fromCharCode(...legacy[1].match(/../g).map(n => parseInt(n, 16))))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : location.pathname.replace(/\/$/, '');
  if (!/^\/p\/(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32})$/.test(base)) return;
  let launched = false, leftPage = false, finished = false, busy = false;
  const error = message => { const node = byId('payment-error'); node.textContent = message; node.hidden = !message; };
  const ask = () => {
    if (finished) return;
    options.hidden = true; confirmation.hidden = false; byId('claim-form').hidden = true;
    byId('paid-yes').hidden = false; byId('paid-no').hidden = false;
  };
  const showStatus = state => {
    if (state.status === 'verified' || state.status === 'cancelled' || state.claimed) {
      finished = true; options.hidden = true; confirmation.hidden = true; verification.hidden = false;
      const verified = state.status === 'verified', cancelled = state.status === 'cancelled';
      const indicator = byId('payment-indicator');
      indicator.className = verified ? 'verified-tick' : 'verifying-icon';
      indicator.textContent = verified ? '✓' : cancelled ? '×' : '◷';
      byId('payment-status').textContent = verified ? 'Payment received' : cancelled ? 'Request cancelled' : 'Verifying payment';
      byId('payment-message').textContent = verified ? 'Your payment has been confirmed by our staff.' : cancelled
        ? 'This request has been cancelled.' : 'Your payment was submitted for staff verification. This page will update when it is confirmed.';
    }
  };
  const refresh = async () => {
    try {
      const response = await fetch(base + '/status', { cache: 'no-store' });
      if (response.ok) showStatus(await response.json());
    } catch { /* Retry on the next refresh. */ }
  };
  options.querySelectorAll('.pay-button').forEach(link => link.addEventListener('click', () => { launched = true; leftPage = false; }));
  const returned = () => { if (launched && leftPage) { launched = false; leftPage = false; ask(); } };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && launched) leftPage = true;
    else if (!document.hidden) { returned(); refresh(); }
  });
  window.addEventListener('pagehide', () => { if (launched) leftPage = true; });
  window.addEventListener('pageshow', returned);
  window.addEventListener('focus', returned);
  byId('paid-question').addEventListener('click', ask);
  byId('paid-no').addEventListener('click', () => { confirmation.hidden = true; options.hidden = false; launched = false; });
  byId('paid-yes').addEventListener('click', () => {
    byId('paid-yes').hidden = true; byId('paid-no').hidden = true; byId('claim-form').hidden = false;
  });
  byId('claim-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy) return; busy = true; error('');
    try {
      const response = await fetch(base + '/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suffix: byId('reference-suffix').value }) });
      const result = await response.json();
      if (!response.ok) { await refresh(); throw Error(result.error || 'Could not submit verification.'); }
      showStatus(result);
    } catch (failure) { error(failure.message || 'Please try again.'); }
    finally { busy = false; }
  });
  refresh(); setInterval(refresh, 8000);
})();
