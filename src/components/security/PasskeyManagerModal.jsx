import { useEffect, useState } from 'react';
import { startRegistration } from '@simplewebauthn/browser';
import { api } from '../../services/api.js';
import { Modal } from '../Modal.jsx';

export function PasskeyManagerModal({ onClose }) {
  const [passkeys, setPasskeys] = useState([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadPasskeys = async () => {
    setLoading(true);
    try { const result = await api('/auth/passkeys'); setPasskeys(result.passkeys || []); }
    catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { loadPasskeys(); }, []);
  const addPasskey = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const optionsJSON = await api('/auth/passkeys/register/options', { method: 'POST', body: JSON.stringify({}) });
      const response = await startRegistration({ optionsJSON });
      const result = await api('/auth/passkeys/register/verify', { method: 'POST', body: JSON.stringify({ response, name }) });
      setNotice(result.message || 'Passkey added.'); setName(''); await loadPasskeys();
    } catch (failure) { setError(failure.name === 'NotAllowedError' ? 'Passkey setup was cancelled or timed out. Try again when ready.' : failure.message); }
    finally { setBusy(false); }
  };
  const removePasskey = async (passkey) => {
    if (!window.confirm(`Remove “${passkey.name}” from this inventory account? You can still sign in with your password.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(`/auth/passkeys/${encodeURIComponent(passkey.credentialId)}`, { method: 'DELETE' }); setPasskeys((items) => items.filter((item) => item.credentialId !== passkey.credentialId)); setNotice('Passkey removed.'); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  return <Modal title="Passkeys & account security" onClose={onClose}>
    <div className="passkey-manager">
      <p>Add a passkey to sign in with your device PIN, fingerprint, or face unlock. If your browser offers a provider choice, select Google Password Manager and the Google account you want to use.</p>
      <div className="passkey-add-row"><label className="field"><span>Passkey name <small>Optional</small></span><input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="e.g. Work phone" /></label><button className="button button-primary" onClick={addPasskey} disabled={busy}>{busy ? 'Setting up…' : 'Add passkey'}</button></div>
      {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="approval-notice" role="status">{notice}</div>}
      <h3>Your passkeys</h3>
      {loading ? <p className="helper-text">Loading passkeys…</p> : passkeys.length ? <div className="passkey-list">{passkeys.map((item) => <article key={item.credentialId}><div><strong>{item.name}</strong><span>{item.backedUp ? 'Synced with your passkey provider' : 'Saved on a device or security key'} · Added {new Date(item.createdAt).toLocaleDateString()}</span></div><button className="button button-danger button-small" disabled={busy} onClick={() => removePasskey(item)}>Remove</button></article>)}</div> : <p className="helper-text">No passkeys connected yet. Add one here after signing in with your password.</p>}
      <p className="passkey-help">When you sign in from another device, choose “use a different device” in the browser prompt. If supported, the browser will show a QR code to scan with your phone. Keep your password as a recovery option.</p>
    </div>
  </Modal>;
}
