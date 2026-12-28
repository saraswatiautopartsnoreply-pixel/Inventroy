import { useEffect, useState } from 'react';
import { Trash2, RefreshCw } from 'lucide-react';
import { Modal } from '../Modal.jsx';
import { api } from '../../services/api.js';
import '../../styles/pages/deletion-center.css';

const currency = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const display = fact => {
  if (fact.format === 'money') return currency(fact.value);
  if (['Created', 'Date'].includes(fact.label)) {
    const date = new Date(fact.value);
    if (!Number.isNaN(date.getTime())) return date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  }
  return fact.value;
};

function PreviewDetails({ preview }) {
  return <div className="delete-preview">
    <div className="delete-preview-heading"><small>Record to delete</small><strong>{preview.reference}</strong></div>
    <dl className="delete-preview-facts">{preview.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{display(fact)}</dd></div>)}</dl>
    {(preview.items.length > 0 || ['sales', 'purchases'].includes(preview.type)) && <section>
      <h3>Products · {preview.productCount} lines · {preview.totalQuantity} units</h3>
      {preview.items.length ? <div className="delete-preview-table"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit price</th><th>Value</th></tr></thead>
        <tbody>{preview.items.map((item, index) => <tr key={index}><td><strong>{item.name || item.sku}</strong><small>{[item.brand, item.sku].filter(Boolean).join(' · ')}</small></td>
          <td>{item.quantity} {item.unit}</td><td>{item.unitPrice == null ? '—' : currency(item.unitPrice)}</td><td>{item.amount == null ? '—' : currency(item.amount)}</td></tr>)}</tbody></table></div> : <p>No product lines recorded.</p>}
    </section>}
    {preview.payments.length > 0 && <section><h3>Recorded payments · {preview.payments.length}</h3>
      <div className="delete-preview-table"><table><thead><tr><th>Type / method</th><th>Reference</th><th>Date</th><th>Amount</th></tr></thead><tbody>
        {preview.payments.map((p, index) => <tr key={index}><td>{p.side} · {p.method || '—'}</td><td>{p.reference || '—'}</td><td>{p.date ? display({ label: 'Date', value: p.date }) : '—'}</td><td>{p.amount == null ? '—' : currency(p.amount)}</td></tr>)}
      </tbody></table></div></section>}
    {preview.locations.length > 0 && <section><h3>Warehouse stock</h3><div className="delete-preview-table"><table>
      <thead><tr><th>Warehouse</th><th>Rack</th><th>On hand</th><th>Reserved</th></tr></thead><tbody>
        {preview.locations.map((l, index) => <tr key={index}><td>{l.warehouse}</td><td>{l.rack || '—'}</td><td>{l.qty}</td><td>{l.reserved}</td></tr>)}
      </tbody></table></div></section>}
    {preview.warnings.map(warning => <p className="delete-preview-warning" key={warning}>{warning}</p>)}
  </div>;
}

export function AdminDeleteDialog({ type, id, onClose, onDeleted }) {
  const [preview, setPreview] = useState(null), [revision, setRevision] = useState(0);
  const [reason, setReason] = useState(''), [restoreStock, setRestoreStock] = useState(false);
  const [cancelProvider, setCancelProvider] = useState(false), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setPreview(null); setError(''); setConfirmed(false);
    api('/admin/deletion-preview/' + encodeURIComponent(type) + '/' + encodeURIComponent(id), { signal: controller.signal })
      .then(setPreview).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [type, id, revision]);
  const remove = async event => {
    event.preventDefault(); if (busy || !preview || !confirmed || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      const result = await api('/admin/deletions/' + encodeURIComponent(type) + '/' + encodeURIComponent(id), {
        method: 'DELETE', body: JSON.stringify({ reason, restoreStock, cancelProvider, previewToken: preview.token }),
      });
      if (result.cleanupPending) window.alert('Record deleted. Retry external media cleanup in Deletion audit.');
      onDeleted(result); onClose();
    } catch (failure) { setError(failure.message); if (failure.status === 409) setConfirmed(false); }
    finally { setBusy(false); }
  };
  return <Modal title="Review before deletion" wide onClose={() => { if (!busy) onClose(); }}>
    <form className="admin-delete-form" onSubmit={remove}>
      {!preview && !error && <p role="status">Loading record details…</p>}
      {preview && <PreviewDetails preview={preview} />}
      <p>Deleting changes local records and reports. It does not refund or transfer money. The deletion reason and record snapshot are retained in the admin audit.</p>
      {['sales', 'purchases'].includes(type) && <label className="inline-check"><input type="checkbox" checked={restoreStock} onChange={e => setRestoreStock(e.target.checked)} /> Reverse deducted / received stock. Select only if goods are physically returned.</label>}
      {type === 'upi' && <p>Deleting a UPI request cannot revoke a QR code or link already shared. Verify incoming bank payments separately.</p>}
      {['sales', 'links', 'orderLinks'].includes(type) && <label className="inline-check"><input type="checkbox" checked={cancelProvider} onChange={e => setCancelProvider(e.target.checked)} /> Cancel any active Razorpay link with Razorpay before deletion</label>}
      <label className="field"><span>Reason for deletion</span><textarea required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
      {preview && <label className="inline-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I have reviewed this record and want to delete it.</label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="modal-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={() => setRevision(n => n + 1)}><RefreshCw size={14} /> Reload preview</button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="button admin-delete-confirm" disabled={busy || !preview || !confirmed || !reason.trim()}>{busy ? 'Deleting…' : 'Confirm deletion'}</button></footer>
    </form>
  </Modal>;
}

export function AdminDeleteButton({ type, id, onDeleted, compact = false }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className={compact ? 'text-button admin-delete-text' : 'button button-quiet button-small admin-delete-text'} onClick={() => setOpen(true)}>
    <Trash2 size={14} /> Delete</button>
    {open && <AdminDeleteDialog type={type} id={id} onClose={() => setOpen(false)} onDeleted={onDeleted || (() => window.location.reload())} />}
  </>;
}
