import { useEffect, useRef, useState } from 'react';

export function useSparetoHelper(enabled, product, onPreview) {
  const [status, setStatus] = useState({ phase: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => {
    if (!enabled) return undefined;
    let requestId = '';
    let active = true;
    const send = (type, data = {}) => window.postMessage({ channel: 'saraswati-oe-app', type, ...data }, location.origin);
    setStatus({ phase: 'checking' });
    const timer = setTimeout(() => { if (active && !requestId) setStatus({ phase: 'missing' }); }, 1200);
    const receive = async (event) => {
      if (event.source !== window || event.origin !== location.origin || event.data?.channel !== 'saraswati-oe-helper') return;
      const message = event.data;
      if (message.type === 'ready' && !requestId) {
        clearTimeout(timer);
        requestId = crypto.randomUUID();
        setStatus({ phase: 'searching' });
        send('start', { requestId, sku: product.sku, brand: product.brand });
      } else if (message.requestId === requestId && message.type === 'error') {
        setStatus({ phase: 'error', message: message.message || 'Spareto lookup failed.' });
      } else if (message.requestId === requestId && message.type === 'result') {
        setStatus({ phase: 'reviewing' });
        try { await previewRef.current({ url: message.url, title: message.title, numbers: message.numbers }); }
        catch (failure) { if (active) setStatus({ phase: 'error', message: failure.message }); }
      }
    };
    window.addEventListener('message', receive);
    send('hello');
    return () => {
      active = false; clearTimeout(timer); window.removeEventListener('message', receive);
      if (requestId) send('cancel', { requestId });
    };
  }, [enabled, product.id, product.sku, product.brand, attempt]);
  return { ...status, retry: () => setAttempt((value) => value + 1) };
}
