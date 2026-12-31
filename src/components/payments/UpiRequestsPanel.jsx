import { useCallback, useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import { AdminDeleteButton } from '../admin/AdminDeleteButton.jsx';
import { UpiRequestModal } from './UpiRequestModal.jsx';

export function UpiRequestsPanel({ api, user }) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(undefined);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api('/upi-requests').then(result => { setItems(result.items); setError(''); }).catch(failure => setError(failure.message));
  }, [api]);
  useEffect(load, [load]);
  useEffect(() => { const timer = setInterval(load, 10000); return () => clearInterval(timer); }, [load]);
  return <section className="payment-link-history upi-panel">
    <header><div><h2>Direct UPI requests</h2><p>Generate QR codes and track bank verification.</p></div>
      <div className="payment-link-actions"><button className="button button-quiet button-small" onClick={load}>Refresh</button>
        <button className="button button-primary button-small" onClick={() => setSelected(null)}><QrCode size={15} /> Request UPI payment</button></div></header>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!items.length ? <div className="dashboard-empty">No direct UPI requests yet.</div> : <div className="payment-link-list">{items.map(item =>
      <article key={item.id}><div className="payment-link-list-main"><strong>{item.description}</strong><small>{item.customerName || 'Customer'} · {item.reference}</small></div>
        <div className="payment-link-list-amount"><strong>₹{(item.amountPaise / 100).toLocaleString('en-IN')}</strong><small className={'upi-status upi-status-' + item.status}>{item.status === 'pending' ? item.customerClaimedAt ? 'Reported paid · verify bank credit' : 'Pending payment' : item.status}</small></div>
        <div className="payment-link-actions"><button className="button button-quiet button-small" onClick={() => setSelected(item)}>View request</button>{user?.role === 'Admin' && <AdminDeleteButton type="upi" id={item.id} label={item.reference} onDeleted={load} />}</div></article>)}</div>}
    {selected !== undefined && <UpiRequestModal api={api} user={user} request={selected} onClose={() => { setSelected(undefined); load(); }} onChanged={load} />}
  </section>;
}
