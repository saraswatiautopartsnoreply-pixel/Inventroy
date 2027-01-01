import { useEffect, useState } from 'react';
import { ArrowLeftRight, ArrowRight, Check, Package, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { warehouses } from '../data.js';
import './internal-transfers.css';

const codes = warehouses.map(w => w.code);
const warehouseName = code => warehouses.find(w => w.code === code)?.name || code;
const statusLabels = { pending: 'Awaiting receipt', received: 'Received', rejected: 'Rejected', cancelled: 'Cancelled' };
const productLabel = p => p.name || [p.brand, p.sku].filter(Boolean).join(' ');
const availableAt = (product, warehouse) => {
  const locations = (product.locations || []).filter(l => l.warehouse === warehouse);
  const net = locations.reduce((sum, l) => sum + Number(l.qty || 0) - Number(l.reserved || 0), 0);
  const physical = locations.filter(l => l.rack !== 'BACKORDER').reduce((sum, l) => sum + Math.max(0, Number(l.qty || 0) - Number(l.reserved || 0)), 0);
  return Math.max(0, Math.min(net, physical));
};

function TransferSearch({ api, source, onSelect }) {
  const [query, setQuery] = useState(''), [results, setResults] = useState([]), [state, setState] = useState('');
  useEffect(() => {
    if (query.trim().length < 2) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setState('loading');
      try {
        const result = await api('/products/search?' + new URLSearchParams({ q: query.trim(), mode: 'product', warehouse: source, stock: 'in' }), { signal: controller.signal });
        if (!controller.signal.aborted) { setResults((result.items || []).filter(p => availableAt(p, source) > 0).slice(0, 8)); setState('ready'); }
      } catch {
        if (!controller.signal.aborted) { setResults([]); setState('error'); }
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, query, source]);
  return <div className="transfer-search">
    <label className="field"><span>Find a product in {source}</span><div className="transfer-search-input"><Search size={16} />
      <input value={query} placeholder="Search SKU, OE, name or brand" onChange={e => { setQuery(e.target.value); setResults([]); setState(''); }} /></div></label>
    {query.trim().length >= 2 && <div className="transfer-results">
      {results.map(p => <button type="button" key={p.id} onClick={() => { onSelect(p); setQuery(''); setResults([]); setState(''); }}>
        <span><strong>{productLabel(p)}</strong><small>{p.sku} · {p.brand}</small></span><span>{availableAt(p, source)} available <Plus size={14} /></span>
      </button>)}
      {!results.length && <p role="status">{state === 'error' ? 'Search failed. Try again.' : state === 'ready' ? 'No available products found.' : 'Searching…'}</p>}
    </div>}
  </div>;
}

function SendForm({ api, user, onSent }) {
  const admin = user.role === 'Admin';
  const [source, setSource] = useState(admin ? (codes.includes(user.warehouse) ? user.warehouse : 'KG') : user.warehouse);
  const [destination, setDestination] = useState(() => codes.find(code => code !== (admin ? user.warehouse || 'KG' : user.warehouse)) || 'SPB');
  const [lines, setLines] = useState([]), [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const changeSource = value => {
    setSource(value); setLines([]); setError('');
    if (destination === value) setDestination(codes.find(code => code !== value));
  };
  const add = product => {
    if (lines.some(l => l.product.id === product.id)) { setError('This product is already in the transfer.'); return; }
    if (lines.length >= 50) { setError('A transfer can contain up to 50 products.'); return; }
    setError(''); setLines(old => [...old, { product, quantity: '1' }]);
  };
  const submit = async e => {
    e.preventDefault(); if (busy) return;
    if (!lines.length) { setError('Add at least one product.'); return; }
    setBusy(true); setError('');
    try {
      await api('/stock-transfers', { method: 'POST', body: JSON.stringify({ source, destination, note,
        items: lines.map(l => ({ productId: l.product.id, quantity: Number(l.quantity) })) }) });
      setLines([]); setNote(''); onSent();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <form className="transfer-panel transfer-form" onSubmit={submit}>
    <header><h2>Send stock</h2><p>Create a transfer for the destination warehouse to verify.</p></header>
    <div className="transfer-warehouses">
      <label className="field"><span>From warehouse</span>{admin ? <select value={source} onChange={e => changeSource(e.target.value)}>
        {warehouses.map(w => <option key={w.code} value={w.code}>{w.code} · {w.name}</option>)}</select> : <strong className="transfer-fixed">{source} · {warehouseName(source)}</strong>}</label>
      <ArrowRight size={18} />
      <label className="field"><span>To warehouse</span><select value={destination} onChange={e => setDestination(e.target.value)}>
        {warehouses.filter(w => w.code !== source).map(w => <option key={w.code} value={w.code}>{w.code} · {w.name}</option>)}</select></label>
    </div>
    <TransferSearch key={source} api={api} source={source} onSelect={add} />
    {lines.length > 0 && <div className="transfer-lines">{lines.map((line, index) => <div className="transfer-line" key={line.product.id}>
      <div><strong>{productLabel(line.product)}</strong><small>{line.product.sku} · {availableAt(line.product, source)} available</small></div>
      <label>Qty<input aria-label={'Quantity for ' + line.product.sku} type="number" required min="1" max={availableAt(line.product, source)} step="1" value={line.quantity}
        onChange={e => setLines(old => old.map((l, i) => i === index ? { ...l, quantity: e.target.value } : l))} /></label>
      <button type="button" className="transfer-icon" aria-label={'Remove ' + line.product.sku} onClick={() => setLines(old => old.filter((_, i) => i !== index))}><Trash2 size={16} /></button>
    </div>)}</div>}
    <label className="field"><span>Note · optional</span><input maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="Transfer reference or instructions" /></label>
    <p className="transfer-help">Stock moves after the receiving manager confirms every product. Availability is checked again at receipt.</p>
    {error && <p className="transfer-error" role="alert">{error}</p>}
    <button className="button button-primary" disabled={busy || !lines.length} type="submit">{busy ? 'Sending…' : 'Send transfer'} <ArrowRight size={16} /></button>
  </form>;
}

function TransferCard({ entry, user, api, onChanged }) {
  const [expanded, setExpanded] = useState(false), [checked, setChecked] = useState({}), [racks, setRacks] = useState({});
  const [rejecting, setRejecting] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const admin = user.role === 'Admin', pending = entry.status === 'pending';
  const canReceive = pending && (admin || user.warehouse === entry.destination);
  const canCancel = pending && (admin || user.warehouse === entry.source);
  const review = async action => {
    if (busy || (action === 'cancel' && !window.confirm('Cancel this pending transfer?'))) return;
    setBusy(true); setError('');
    try {
      await api('/stock-transfers/' + encodeURIComponent(entry.id) + '/review', { method: 'POST', body: JSON.stringify({
        action, note, racks, verifiedProductIds: entry.items.filter(item => checked[item.productId]).map(item => item.productId),
      }) });
      onChanged(action === 'receive');
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <article className="transfer-panel transfer-card">
    <div className="transfer-card-head"><div><strong>{entry.source} <ArrowRight size={14} /> {entry.destination}</strong>
      <small>{entry.number} · {new Date(entry.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small></div>
      <span className={'transfer-status ' + entry.status}>{statusLabels[entry.status]}</span></div>
    <p className="transfer-card-meta">{entry.items.length} product{entry.items.length === 1 ? '' : 's'} · Sent by {entry.createdByName}</p>
    <button type="button" className="transfer-details-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Hide details' : canReceive ? 'Review products' : 'View details'}</button>
    {expanded && <div className="transfer-review">
      {entry.note && <p>Note: {entry.note}</p>}
      {entry.items.map(item => <div className="transfer-review-line" key={item.productId}>
        <div><strong>{productLabel(item)}</strong><small>{item.sku} · {item.quantity} {item.unit}</small>
          {entry.status === 'received' && <><small>Source racks: {(item.allocations || []).map(a => `${a.rack || 'Unassigned'} × ${a.quantity}`).join(', ') || 'Unassigned'}</small>
            <small>Destination rack: {item.destinationRack || 'Unassigned'}</small></>}</div>
        {canReceive && !rejecting && <><label className="transfer-check"><input type="checkbox" checked={Boolean(checked[item.productId])}
          onChange={e => setChecked(old => ({ ...old, [item.productId]: e.target.checked }))} /> Checked</label>
          <label className="transfer-rack">Destination rack · optional<input maxLength={120} value={racks[item.productId] || ''}
            onChange={e => setRacks(old => ({ ...old, [item.productId]: e.target.value }))} placeholder="Rack" /></label></>}
      </div>)}
      {entry.reviewNote && !pending && <p>Review note: {entry.reviewNote}</p>}
      {canReceive && rejecting && <label className="field"><span>Reason for rejection</span><input maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>}
      <div className="transfer-review-actions">
        {canReceive && (rejecting ? <><button className="button" onClick={() => setRejecting(false)}>Back</button>
          <button className="button" disabled={busy || !note.trim()} onClick={() => review('reject')}>Confirm rejection</button></> : <>
          <button className="button button-primary" disabled={busy || !entry.items.every(item => checked[item.productId])} onClick={() => review('receive')}><Check size={16} /> Confirm receipt</button>
          <button className="button" disabled={busy} onClick={() => { setRejecting(true); setNote(''); }}>Reject</button></>)}
        {canCancel && !rejecting && <button className="button" disabled={busy} onClick={() => review('cancel')}>Cancel transfer</button>}
      </div>
      {error && <p className="transfer-error" role="alert">{error}</p>}
    </div>}
  </article>;
}

export function InternalTransfersPage({ api, user, onStockChanged }) {
  const [tab, setTab] = useState('send'), [status, setStatus] = useState('pending'), [page, setPage] = useState(1);
  const [data, setData] = useState(null), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api('/stock-transfers?' + new URLSearchParams({ direction: tab, status, page: String(page) }))
      .then(result => { if (active) { setData(result); setError(''); } })
      .catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [api, tab, status, page, revision]);
  const refresh = () => { setData(null); setError(''); setRevision(n => n + 1); };
  return <section className="internal-transfers">
    <section className="page-heading"><div><h1>Internal transfer</h1><p>Move stock between warehouses with destination confirmation.</p></div></section>
    <div className="transfer-tabs" role="group" aria-label="Transfer direction">{[['send', 'Send'], ['receive', 'Receive']].map(([key, label]) =>
      <button key={key} aria-pressed={tab === key} className={tab === key ? 'active' : ''} onClick={() => { setTab(key); setPage(1); setData(null); setNotice(''); }}><ArrowLeftRight size={16} /> {label}</button>)}</div>
    {notice && <p className="transfer-notice" role="status">{notice}</p>}
    {tab === 'send' && <SendForm api={api} user={user} onSent={() => { setNotice('Transfer sent for confirmation.'); setPage(1); setStatus('pending'); refresh(); }} />}
    <section className="transfer-register"><header><div><h2>{tab === 'send' ? 'Outgoing transfers' : 'Incoming transfers'}</h2>
      <p>{tab === 'receive' ? 'Check each product before confirming receipt.' : 'Track transfers sent from your warehouse.'}</p></div>
      <div className="transfer-filters"><select aria-label="Transfer status" value={status} onChange={e => { setStatus(e.target.value); setPage(1); setData(null); }}>
        <option value="">All statuses</option>{Object.entries(statusLabels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select>
        <button className="button" onClick={refresh}><RefreshCw size={15} /> Refresh</button></div></header>
      {error ? <p className="transfer-error" role="alert">{error}</p> : !data ? <p role="status">Loading transfers…</p> : !data.items.length
        ? <div className="transfer-empty"><Package size={20} /><span>No matching transfers.</span></div>
        : data.items.map(entry => <TransferCard key={entry.id} entry={entry} user={user} api={api} onChanged={moved => {
          setNotice(moved ? 'Receipt confirmed. Warehouse stock updated.' : 'Transfer updated.'); refresh(); if (moved) onStockChanged();
        }} />)}
      {data?.pages > 1 && <div className="transfer-review-actions"><button className="button" disabled={page <= 1} onClick={() => { setPage(p => p - 1); setData(null); }}>Previous</button>
        <span>Page {page} of {data.pages}</span><button className="button" disabled={page >= data.pages} onClick={() => { setPage(p => p + 1); setData(null); }}>Next</button></div>}
    </section>
  </section>;
}
