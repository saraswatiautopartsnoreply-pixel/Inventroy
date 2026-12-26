import { useEffect, useState } from 'react';
import { Modal } from '../Modal.jsx';
import { api } from '../../services/api.js';

const money = value => 'â‚¹' + (value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PartyReturnModal({ account, onClose, onSaved }) {
  const [type, setType] = useState('sales'), [sources, setSources] = useState(null);
  const [sourceId, setSourceId] = useState(''), [index, setIndex] = useState(''), [quantity, setQuantity] = useState('1');
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState(''), [rack, setRack] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => api('/accounts/' + account.id + '/return-sources?type=' + type + '&search=' + encodeURIComponent(search), { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setSources(result.items); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); }), 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [account.id, type, search]);
  const source = sources?.find(s => s.id === sourceId);
  const line = source?.lines.find(l => l.index === Number(index) && index !== '');
  const qty = Number(quantity);
  const amount = line && Number.isSafeInteger(qty) && qty > 0 && qty <= line.available
    ? Math.round(line.amountPaise * (line.returned + qty) / line.quantity) - Math.round(line.amountPaise * line.returned / line.quantity) : 0;
  const save = async e => {
    e.preventDefault(); if (!amount || busy) return;
    setBusy(true); setError('');
    try {
      await api('/accounts/' + account.id + '/returns', { method: 'POST', body: JSON.stringify({
        sourceType: type, sourceId, lineIndex: Number(index), quantity: qty, reason, rack, requestId,
      }) }); onSaved();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <Modal title="Return item" onClose={onClose}><form className="account-form" onSubmit={save}>
    <p>Return an item for {account.name}. A matching ledger entry and warehouse stock movement are recorded together.</p>
    <label className="field"><span>Return type</span><select value={type} onChange={e => {
      setType(e.target.value); setSources(null); setSourceId(''); setIndex(''); setSearch(''); setError('');
    }}><option value="sales">Customer returns a sale</option><option value="purchases">Return to supplier</option></select></label>
    <label className="field"><span>Find document or SKU</span><input value={search} maxLength={100} placeholder="Search reference or SKU" onChange={e => {
      setSearch(e.target.value); setSources(null); setSourceId(''); setIndex(''); setError('');
    }} /></label>
    <label className="field"><span>Original document</span><select required value={sourceId} onChange={e => { setSourceId(e.target.value); setIndex(''); }}>
      <option value="">{sources ? 'Select document' : 'Loading documentsâ€¦'}</option>
      {sources?.map(s => <option key={s.id} value={s.id}>{s.reference} Â· {s.warehouse}</option>)}</select></label>
    {sources?.length === 0 && <small>No eligible documents found.</small>}
    <label className="field"><span>Product</span><select required value={index} onChange={e => setIndex(e.target.value)}>
      <option value="">Select item</option>{source?.lines.filter(l => l.available > 0).map(l => <option key={l.index} value={l.index}>{l.sku} Â· {l.available} returnable</option>)}</select></label>
    <label className="field"><span>Quantity</span><input type="number" min="1" max={line?.available || 1} step="1" required value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
    {type === 'sales' && <label className="field"><span>Restock rack Â· optional</span><input maxLength={120} value={rack} onChange={e => setRack(e.target.value)} /></label>}
    <label className="field"><span>Reason</span><input required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <strong>Ledger adjustment {money(amount)}</strong>
    <small>Returns adjust the party ledger. Invoice payment balances remain unchanged.</small>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer className="account-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
      <button className="button button-primary" disabled={busy || !amount}>Record return</button></footer>
  </form></Modal>;
}
