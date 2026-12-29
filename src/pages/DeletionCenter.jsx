import { useEffect, useState } from 'react';
import { ClipboardList, List, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { api } from '../services/api.js';
import { AdminDeleteButton } from '../components/admin/AdminDeleteButton.jsx';
import '../styles/pages/deletion-center.css';

const types = { sales: 'Sales / orders / invoices', purchases: 'Purchase invoices', parties: 'Party accounts',
  salePayments: 'Sale / credit buyer payments', purchasePayments: 'Purchase payments', notes: 'Credit and debit notes',
  postings: 'Account entries and returns', links: 'Razorpay payment links', orderLinks: 'Order Razorpay links', upi: 'Direct UPI requests',
  media: 'Packing photos and videos', products: 'Products', activity: 'Activity / sales history' };

export function DeletionCenter() {
  const [type, setType] = useState('sales'), [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const [data, setData] = useState(null), [audit, setAudit] = useState(null), [error, setError] = useState('');
  const [revision, setRevision] = useState(0), [view, setView] = useState('records');
  const refresh = () => setRevision(n => n + 1);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const path = view === 'audit' ? '/admin/deletion-audit' : '/admin/deletions?' + new URLSearchParams({ type, search, page: String(page) });
      api(path, { signal: controller.signal }).then(result => {
        if (view === 'audit') setAudit(result.items); else setData(result);
        setError('');
      }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    }, search && view === 'records' ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [type, search, page, revision, view]);
  const cleanup = async id => {
    try { await api('/admin/deletions/cleanup/' + id, { method: 'POST' }); refresh(); }
    catch (e) { setError(e.message); }
  };
  return <section className="deletion-center"><header className="page-heading"><div><h1>Deletion center</h1>
    <p>Review business records and the admin deletion audit.</p></div></header>
    <nav className="deletion-tabs" aria-label="Deletion center views">
      <button aria-pressed={view === 'records'} onClick={() => { setView('records'); setError(''); }}><List size={16} /> Records</button>
      <button aria-pressed={view === 'audit'} onClick={() => { setView('audit'); setError(''); }}><ClipboardList size={16} /> Deletion audit</button>
    </nav>
    {view === 'records' && <div className="deletion-panel">
      <div className="deletion-filters">
        <label className="deletion-field"><span>Record type</span><select value={type} onChange={e => { setType(e.target.value); setPage(1); setData(null); }}>{Object.entries(types).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></label>
        <label className="deletion-field"><span>Search records</span><span className="deletion-search"><Search size={16} /><input value={search} placeholder="Reference, name or SKU" onChange={e => { setSearch(e.target.value); setPage(1); setData(null); }} /></span></label>
        <button className="button button-quiet deletion-refresh" onClick={refresh}><RefreshCw size={15} /> Refresh</button>
      </div>
      <p className="deletion-notice"><ShieldCheck size={16} /><span>Review each record before deletion. Linked records must be removed first. Stock and balances may change.</span></p>
      {!data ? <p className="deletion-empty" role="status">{error ? 'Records could not be loaded.' : 'Loading records…'}</p> : <>
        <div className="deletion-table-wrap"><table className="deletion-table"><thead><tr><th>Reference</th><th>Party / name</th><th>Warehouse</th><th>Status</th><th><span className="deletion-sr-only">Action</span></th></tr></thead>
          <tbody>{data.items.map(row => <tr key={row.id}>
            <td data-label="Reference"><strong>{row.reference || '—'}</strong></td><td data-label="Party / name">{row.party || '—'}</td>
            <td data-label="Warehouse">{row.warehouse || '—'}</td><td data-label="Status">{row.status ? <span className="deletion-status">{String(row.status).replaceAll('_', ' ')}</span> : '—'}</td>
            <td className="deletion-action"><AdminDeleteButton type={type} id={row.id} onDeleted={refresh} /></td>
          </tr>)}</tbody></table></div>
        {!data.items.length && <p className="deletion-empty">No matching records.</p>}
        <footer className="deletion-pagination"><span>{data.total} records · Page {page}</span><div>
          <button className="button button-quiet button-small" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>Previous</button>
          <button className="button button-quiet button-small" disabled={page * 30 >= data.total} onClick={() => setPage(n => n + 1)}>Next</button></div></footer></>}
    </div>}
    {view === 'audit' && <div className="deletion-panel">
      <div className="deletion-audit-heading"><div><h2>Deletion audit</h2><p>Recorded reasons and administrators</p></div><button className="button button-quiet deletion-refresh" onClick={refresh}><RefreshCw size={15} /> Refresh</button></div>
      {!audit ? <p className="deletion-empty" role="status">{error ? 'Audit could not be loaded.' : 'Loading audit…'}</p> : !audit.length ? <p className="deletion-empty">No deletions recorded yet.</p> :
        <div className="deletion-table-wrap"><table className="deletion-table deletion-audit-table"><thead><tr><th>Reference / type</th><th>Reason</th><th>Admin</th><th>Deleted at</th><th><span className="deletion-sr-only">Action</span></th></tr></thead>
          <tbody>{audit.map(row => <tr key={row.id}><td data-label="Reference"><strong>{row.reference || '—'}</strong><small>{types[row.type] || row.type}</small></td>
            <td data-label="Reason">{row.reason || '—'}</td><td data-label="Admin">{row.actorName || '—'}</td>
            <td data-label="Deleted at">{new Date(row.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
            <td className="deletion-action">{row.mediaCleanup === 'pending' && <button className="button button-quiet button-small" onClick={() => cleanup(row.id)}>Retry cleanup</button>}</td>
          </tr>)}</tbody></table></div>}
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
