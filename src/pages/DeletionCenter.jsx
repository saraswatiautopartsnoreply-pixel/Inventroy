import { useEffect, useState } from 'react';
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
    <p>Manage business records and review the admin deletion audit.</p></div></header>
    <div className="payment-method-tabs"><button aria-selected={view === 'records'} onClick={() => { setView('records'); setError(''); }}>Records</button>
      <button aria-selected={view === 'audit'} onClick={() => { setView('audit'); setError(''); }}>Deletion audit</button></div>
    {view === 'records' && <><div className="deletion-filters">
      <label className="field"><span>Record type</span><select value={type} onChange={e => { setType(e.target.value); setPage(1); setData(null); }}>{Object.entries(types).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></label>
      <label className="field"><span>Search</span><input value={search} placeholder="Reference, name or SKU" onChange={e => { setSearch(e.target.value); setPage(1); setData(null); }} /></label>
      <button className="button button-quiet" onClick={refresh}>Refresh</button></div>
      <p className="helper-text">Linked records must be removed first. Deleting a sale or purchase can reverse stock and change account balances.</p>
      {!data ? <p>Loading records…</p> : <><div className="deletion-list">{data.items.map(row => <article key={row.id}>
        <div><strong>{row.reference}</strong><small>{[row.party, row.warehouse, row.status].filter(Boolean).join(' · ')}</small></div>
        <AdminDeleteButton type={type} id={row.id} label={row.reference} onDeleted={refresh} /></article>)}
        {!data.items.length && <p>No matching records.</p>}</div>
        <footer className="audit-pagination"><span>{data.total} records · Page {page}</span><div>
          <button className="button button-quiet button-small" disabled={page <= 1} onClick={() => setPage(n => n - 1)}>Previous</button>
          <button className="button button-quiet button-small" disabled={page * 30 >= data.total} onClick={() => setPage(n => n + 1)}>Next</button></div></footer></>}</>}
    {view === 'audit' && <div className="deletion-list">{!audit ? <p>Loading audit…</p> : !audit.length ? <p>No deletions recorded yet.</p> : audit.map(row => <article key={row.id}>
      <div><strong>{row.reference} · {types[row.type] || row.type}</strong><small>{row.reason} · {row.actorName} · {new Date(row.createdAt).toLocaleString('en-IN')}</small></div>
      {row.mediaCleanup === 'pending' && <button className="button button-quiet button-small" onClick={() => cleanup(row.id)}>Retry media cleanup</button>}</article>)}</div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
