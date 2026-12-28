import { useEffect, useState } from 'react';
import { FileText, RefreshCw, Search } from 'lucide-react';
import { api } from '../services/api.js';
import { fmt } from '../utils/app-constants.js';
import { InvoiceModal } from '../components/billing/InvoiceModal.jsx';
import { PurchaseInvoiceModal } from '../components/billing/PurchaseInvoiceModal.jsx';
import { AdminDeleteButton } from '../components/admin/AdminDeleteButton.jsx';
import './invoices.css';

const warehouses = ['KG', 'SPB', 'BG', 'PB'];
const date = value => value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export function InvoicesPage({ user }) {
  const manager = user.role === 'Store Manager';
  const [type, setType] = useState('sales');
  const [warehouse, setWarehouse] = useState(manager ? user.warehouse : 'ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await api('/invoices/' + type + '?' + new URLSearchParams({ warehouse, search, page: String(page) }), { signal: controller.signal });
        if (!controller.signal.aborted) setData(result);
      } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [type, warehouse, search, page, revision]);

  const reset = () => { setPage(1); setData(null); setError(''); setDetailError(''); };
  const open = async item => {
    if (opening) return;
    setOpening(true); setDetailError('');
    try { const result = await api('/invoices/' + type + '/' + encodeURIComponent(item.id)); setSelected({ type, entry: result.invoice }); }
    catch (failure) { setDetailError(failure.message); } finally { setOpening(false); }
  };
  return <section className="invoices-page">
    <header className="page-heading"><div><h1>Invoices</h1><p>Review sales invoices and supplier purchase records.</p></div>
      <button type="button" className="button button-quiet" onClick={() => { setData(null); setError(''); setRevision(n => n + 1); }}><RefreshCw size={16} /> Refresh</button></header>
    <div className="invoice-tabs" aria-label="Invoice type">{[['sales', 'Sales invoices'], ['purchases', 'Purchase invoices']].map(([key, label]) =>
      <button type="button" key={key} aria-pressed={type === key} onClick={() => { if (type !== key) { reset(); setType(key); } }}>{label}</button>)}</div>
    <div className="invoice-filters"><label className="field"><span>Warehouse</span><select value={warehouse} disabled={manager} onChange={e => { reset(); setWarehouse(e.target.value); }}>
      {!manager && <option value="ALL">All warehouses</option>}{(manager ? [user.warehouse] : warehouses).map(code => <option key={code}>{code}</option>)}</select></label>
      <label className="field"><span>Search</span><div className="invoice-search"><Search size={16} /><input value={search} placeholder="Invoice, party or SKU" onChange={e => { reset(); setSearch(e.target.value); }} /></div></label></div>
    {detailError && <p className="form-error" role="alert">{detailError}</p>}
    {error ? <p className="form-error" role="alert">{error}</p> : !data ? <p className="helper-text">Loading invoices…</p> : !data.items.length
      ? <div className="empty-state"><FileText size={22} /><strong>No matching invoices</strong><span>Try another search or warehouse.</span></div>
      : <div className="invoice-list">{data.items.map(item => <article key={item.id} className="invoice-list-row">
        <div><strong>{item.reference || '—'}</strong><small>{item.secondary || (type === 'purchases' ? 'No supplier reference' : '')}</small></div>
        <div><strong>{item.party || 'Not recorded'}</strong><small>{item.warehouse} · {date(item.date)}</small></div>
        <div><strong>{fmt(item.total)}</strong><small className="invoice-status">{item.status}</small></div>
        <div className="payment-link-actions"><button type="button" className="button button-quiet button-small" disabled={opening} onClick={() => open(item)}>View details</button>
          {user.role === 'Admin' && <AdminDeleteButton type={type} id={item.id} label={item.reference} onDeleted={() => { setSelected(null); reset(); setRevision(n => n + 1); }} />}</div>
      </article>)}</div>}
    {data && <footer className="audit-pagination"><span>{data.count} records · Page {data.page} of {data.pages}</span><div>
      <button className="button button-quiet button-small" disabled={page <= 1} onClick={() => { setData(null); setPage(n => n - 1); }}>Previous</button>
      <button className="button button-quiet button-small" disabled={page >= data.pages} onClick={() => { setData(null); setPage(n => n + 1); }}>Next</button></div></footer>}
    {selected && (selected.type === 'sales' ? <InvoiceModal order={selected.entry} onClose={() => setSelected(null)} />
      : <PurchaseInvoiceModal entry={selected.entry} onClose={() => setSelected(null)} />)}
  </section>;
}
