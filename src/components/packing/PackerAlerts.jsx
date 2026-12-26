import { useEffect, useState } from 'react';
import { api } from '../../services/api.js';

export function PackerAlerts({ user }) {
  const [state, setState] = useState('checking');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (!window.isSecureContext) { setState('insecure'); return undefined; }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) { setState('unsupported'); return undefined; }
    navigator.serviceWorker.register('/sw.js').then(async (registration) => {
      const subscription = await registration.pushManager.getSubscription();
      if (!active) return;
      if (subscription && Notification.permission === 'granted') {
        const config = await api('/push/public-key');
        if (config.configured) await api('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) });
        if (active) setState(config.configured ? 'enabled' : 'unconfigured');
      } else setState(Notification.permission === 'denied' ? 'denied' : 'off');
    }).catch(() => { if (active) setState('unsupported'); });
    return () => { active = false; };
  }, [user?.id]);
  const enable = async () => {
    setError('');
    try {
      if (!window.isSecureContext) { setState('insecure'); return; }
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') { setState('denied'); return; }
      const result = await api('/push/public-key');
      if (!result.configured || !result.publicKey) { setState('unconfigured'); return; }
      const registration = await navigator.serviceWorker.ready;
      const keyBase64 = result.publicKey.replace(/-/g, '+').replace(/_/g, '/');
      const applicationServerKey = Uint8Array.from(atob(keyBase64.padEnd(Math.ceil(keyBase64.length / 4) * 4, '=')), (character) => character.charCodeAt(0));
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      await api('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) });
      setState('enabled');
    } catch (failure) { setError(failure.message || 'Could not enable alerts on this device.'); setState('off'); }
  };
  if (state === 'enabled') return <div className="packer-alert-banner alert-enabled"><span className="alert-status-dot" /><div><strong>Order alerts are on</strong><small>This phone will notify you when a new order is assigned.</small></div></div>;
  return <div className="packer-alert-banner"><span className="alert-bell">♢</span><div><strong>{state === 'insecure' ? 'Chrome needs a secure HTTPS address' : state === 'denied' ? 'Notifications are blocked' : state === 'unsupported' ? 'Push alerts unavailable' : state === 'unconfigured' ? 'Push alerts need server setup' : 'Get new order alerts on this phone'}</strong><small>{state === 'insecure' ? 'This app is open over HTTP on a local network IP. Chrome will not show the permission prompt until you open the app on HTTPS with a trusted certificate. A setting change cannot override this browser security rule.' : state === 'denied' ? 'Allow notifications for this site in Chrome site settings.' : state === 'unsupported' ? 'Use Chrome on a secure HTTPS site with web push support.' : state === 'unconfigured' ? 'Ask your administrator to configure the push notification keys.' : 'Tap Enable alerts to allow assigned orders to notify you, even when the app is closed.'}</small>{error && <small className="alert-error">{error}</small>}</div>{['off', 'checking'].includes(state) && <button className="button button-primary button-small" disabled={state === 'checking'} onClick={enable}>Enable alerts</button>}{state === 'unconfigured' && <button className="button button-quiet button-small" onClick={enable}>Try again</button>}</div>;
}
