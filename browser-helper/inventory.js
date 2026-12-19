(() => {
  const allowed = location.origin === 'https://inventroy-d06m.onrender.com'
    || ['http://localhost:5173', 'http://127.0.0.1:5173'].includes(location.origin);
  if (!allowed || window.top !== window) return;
  const send = (type, data = {}) => window.postMessage({ channel: 'saraswati-oe-helper', type, ...data }, location.origin);
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'saraswati-oe-app') return;
    const { type, requestId, sku, brand } = event.data;
    if (type === 'hello') return send('ready');
    if (!['start', 'cancel'].includes(type) || typeof requestId !== 'string' || requestId.length > 100) return;
    chrome.runtime.sendMessage({ type, requestId, sku, brand }).catch(() => {
      if (type === 'start') send('error', { requestId, message: 'The browser helper could not start. Reload the inventory page.' });
    });
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (['result', 'error'].includes(message?.type)) send(message.type, message);
  });
})();
