import { useEffect, useState } from 'react';
import { Download, Link2, MessageCircle } from 'lucide-react';
import { whatsappNumber } from '../../../shared/whatsapp-number.js';
import { compactUpiPaymentUri } from '../../../shared/upi-payment.js';
import { Modal } from '../Modal.jsx';
import { warehouses } from '../../data.js';
import './upi-requests.css';

const money = paise => '₹' + (Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });

export function UpiRequestModal({ api, buyer, user, request: initialRequest, initialAmount, onClose, onChanged }) {
  const [request, setRequest] = useState(initialRequest || null);
  const [amount, setAmount] = useState(initialAmount != null ? String(initialAmount) : buyer ? String(buyer.balanceDue) : '');
  const [description, setDescription] = useState(buyer ? 'Payment for ' + buyer.orderNumber : '');
  const [name, setName] = useState(buyer?.customer?.name || '');
  const [phone, setPhone] = useState(buyer?.customer?.phone || '');
  const [warehouse, setWarehouse] = useState(user?.warehouse || '');
  const [qr, setQr] = useState('');
  const [bankReference, setBankReference] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [changed, setChanged] = useState(false);
  const [shareRetry, setShareRetry] = useState(0);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareWarning, setShareWarning] = useState('');
  useEffect(() => {
    if (!request?.id || request.status !== 'pending') return;
    let active = true;
    const refresh = () => api('/upi-requests/' + encodeURIComponent(request.id))
      .then(result => { if (active) setRequest(old => ({ ...old, ...result.request, shareOrigin: old.shareOrigin })); })
      .catch(() => {});
    const timer = setInterval(refresh, 10000);
    return () => { active = false; clearInterval(timer); };
  }, [api, request?.id, request?.status]);
  useEffect(() => {
    if (!request?.id || request.status !== 'pending') return;
    let active = true;
    setShareLoading(true);
    setShareWarning('');
    api('/upi-requests/' + encodeURIComponent(request.id) + '/share', { method: 'POST' })
      .then(result => { if (active) { setRequest(result.request); setShareWarning(result.shareWarning || ''); } })
      .catch(failure => { if (active) setError(failure.message || 'Could not prepare the payment link.'); })
      .finally(() => { if (active) setShareLoading(false); });
    return () => { active = false; };
  }, [api, request?.id, request?.status, shareRetry]);
  const directUrl = request ? compactUpiPaymentUri(request) : '';
  useEffect(() => {
    if (!directUrl) return;
    let active = true;
    import('qrcode').then(module => (module.default || module).toDataURL(directUrl, { width: 280, margin: 2, errorCorrectionLevel: 'M' }))
      .then(value => { if (active) setQr(value); }).catch(() => { if (active) setError('Could not generate the QR code. You can still copy the link.'); });
    return () => { active = false; };
  }, [directUrl]);
  const create = async event => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await api('/upi-requests', { method: 'POST', body: JSON.stringify({
        amount: Number(amount), description, customerName: name, phone, orderId: buyer?.id || '', warehouse: buyer?.warehouse || warehouse
      }) });
      setRequest(result.request);
      setChanged(true);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const action = async kind => {
    setBusy(true); setError('');
    try {
      const result = await api('/upi-requests/' + encodeURIComponent(request.id) + '/' + kind, {
        method: 'POST', ...(kind === 'verify' ? { body: JSON.stringify({ bankReference, confirmed }) } : {})
      });
      setRequest(result.request); setVerifying(false); setChanged(true);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const shareUrl = request?.shareOrigin && /^\/p\/(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{32})$/.test(request?.sharePath || '')
    ? new URL(request.sharePath, request.shareOrigin).href : '';
  const copy = async () => {
    if (!shareUrl) return;
    try { await navigator.clipboard.writeText(shareUrl); setCopied(true); }
    catch { window.prompt('Copy payment link', shareUrl); }
  };
  const copyDirect = async () => {
    try { await navigator.clipboard.writeText(directUrl); setCopied(true); }
    catch { window.prompt('Copy UPI payment link', directUrl); }
  };
  const shareQr = async () => {
    try {
      const bytes = Uint8Array.from(atob(qr.split(',')[1]), char => char.charCodeAt(0));
      const file = new File([bytes], request.reference + '.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'UPI payment QR', text: message });
      else {
        const link = document.createElement('a');
        link.href = qr; link.download = file.name; link.click();
      }
    } catch (failure) { if (failure.name !== 'AbortError') setError('Could not share the QR. Use Save QR instead.'); }
  };
  const number = whatsappNumber(request?.phone);
  const message = request && `Pay ${money(request.amountPaise).replace(/\.00$/, '')}\n${shareUrl}`;
  const close = () => { if (busy) return; if (changed) onChanged?.(); onClose(); };
  return <Modal title="UPI payment link" className="upi-payment-modal" onClose={close}>
    {!request ? <form className="upi-request-form" onSubmit={create}>
      <p>Generate a QR and payment link using your business UPI ID from System settings.</p>
      <label className="field"><span>Amount (₹)</span><input type="number" required min="0.01" step="0.01" max={buyer?.balanceDue} value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field"><span>Payment description</span><input required maxLength={255} value={description} onChange={e => setDescription(e.target.value)} /></label>
      {!buyer && <><label className="field"><span>Customer name · optional</span><input maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>WhatsApp phone · optional</span><input type="tel" maxLength={40} value={phone} onChange={e => setPhone(e.target.value)} /></label>
        {user?.role === 'Admin' && <label className="field"><span>Warehouse</span><select required value={warehouse} onChange={e => setWarehouse(e.target.value)}>
          <option value="">Select warehouse</option>{warehouses.map(item => <option key={item.code} value={item.code}>{item.code} · {item.name}</option>)}
        </select></label>}
        <p className="credit-sharing-note">Standalone requests track verification only. Use Credit Buyer to apply a payment to a sale.</p></>}
      <p className="credit-sharing-note">The balance stays unchanged until staff confirm the bank credit.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="modal-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={close}>Cancel</button>
        <button className="button button-primary" disabled={busy}>{busy ? 'Creating…' : 'Generate UPI request'}</button></footer>
    </form> : <div className="upi-request-details">
      <div className="upi-request-total"><strong>{money(request.amountPaise)}</strong><span>{request.status === 'pending' ? 'Pending bank verification' : request.status}</span></div>
      <p>{request.description} · {request.reference}</p><p>Pay to <strong>{request.payeeName}</strong> · {request.upiId}</p>
      {request.status === 'pending' && request.customerClaimedAt && <p className="credit-sharing-note" role="status">Customer reported payment{request.customerReferenceSuffix ? ` · reference ending ${request.customerReferenceSuffix}` : ''}. Check the bank credit and enter the full UTR to confirm.</p>}
      {request.status === 'pending' && <>
        {qr && <img className="upi-qr" src={qr} alt="UPI payment QR code" />}
        <label className="field"><span>Short payment link</span><input readOnly value={shareUrl} placeholder={shareLoading ? 'Preparing link…' : 'Link unavailable'} onFocus={e => e.target.select()} /></label>
        {shareWarning && <p className="credit-sharing-note" role="alert">{shareWarning}</p>}
        {!shareUrl && !shareLoading && <button type="button" className="button button-quiet" onClick={() => { setError(''); setShareRetry(value => value + 1); }}>Retry link</button>}
        <p className="credit-sharing-note">WhatsApp shows the short web address below the amount. Customers can open it to pay or scan the QR.</p>
        <div className="payment-link-actions">
          <button type="button" className="button button-quiet" disabled={!shareUrl} onClick={copy}><Link2 size={15} /> {copied ? 'Copied' : 'Copy link'}</button>
          {!shareUrl && <button type="button" className="button button-quiet" onClick={copyDirect}><Link2 size={15} /> Copy direct UPI link</button>}
          {qr && <a className="button button-quiet" href={qr} download={request.reference + '.png'}><Download size={15} /> Save QR</a>}
          {qr && <button type="button" className="button button-quiet" onClick={shareQr}>Share QR image</button>}
          {shareUrl && <a className="button button-quiet" href={'https://wa.me/' + number + '?text=' + encodeURIComponent(message)} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>}
          {!shareUrl && <a className="button button-quiet" href={'https://wa.me/' + number + '?text=' + encodeURIComponent(`Pay ${money(request.amountPaise).replace(/\.00$/, '')}\n${directUrl}`)} target="_blank" rel="noreferrer"><MessageCircle size={15} /> Share UPI on WhatsApp</a>}
          <a className="button button-quiet" href={directUrl}>Open UPI app</a>
        </div>
        {verifying ? <form className="upi-verify" onSubmit={e => { e.preventDefault(); action('verify'); }}>
          <label className="field"><span>Bank transaction reference / UTR</span><input required minLength={6} maxLength={100} value={bankReference} onChange={e => setBankReference(e.target.value)} /></label>
          <label><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I checked the bank account and confirmed this amount was received.</label>
          <button className="button button-primary" disabled={busy || !confirmed}>Confirm bank credit</button>
        </form> : <div className="payment-link-actions">
          <button type="button" className="button button-primary" onClick={() => setVerifying(true)}>Verify bank credit</button>
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => action('cancel')}>Cancel request</button>
        </div>}
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="credit-sharing-note">UPI apps may allow amount edits. Check the actual bank credit before confirming. Cancelling here does not disable a shared UPI link or QR.</p>
      <footer className="modal-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={close}>Close</button></footer>
    </div>}
  </Modal>;
}
