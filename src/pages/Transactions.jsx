import { AdminDeleteButton } from '../components/admin/AdminDeleteButton.jsx';
import { Component, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, ExternalLink, FileText, Link2, Plus, RefreshCw, Search, Warehouse } from 'lucide-react';
import { api } from '../services/api.js';
import { Modal } from '../components/Modal.jsx';
import { PartyPicker } from '../components/accounts/PartyPicker.jsx';
import { fmt, todayInIndia } from '../utils/app-constants.js';
import { transactionRequestKey, transactionResultFor, validateTransactionResult } from '../utils/transaction-view.js';
import '../styles/pages/transactions.css';

const warehouses = ['KG', 'SPB', 'BG', 'PB'];
const activeStatuses = { created: 'Unpaid', issued: 'Unpaid', partially_paid: 'Partially paid' };
const dateLabel = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const money = value => fmt(Number(value || 0) / 100);
const startDefault = () => new Date(Date.now() + 330 * 60000 - 29 * 86400000).toISOString().slice(0, 10);

class TransactionBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <section className="transaction-empty" role="alert">
      <p>Transactions could not be displayed.</p>
      <button className="button button-quiet" onClick={() => this.setState({ failed: false })}>Try again</button>
    </section>;
    return this.props.children;
  }
}

export function TransactionsPage({ user }) {
  return <TransactionBoundary><TransactionsContent user={user} /></TransactionBoundary>;
}

function TransactionsContent({ user }) {
  const manager = user.role === 'Store Manager';
  const [view, setView] = useState('documents');
  const [warehouse, setWarehouse] = useState(manager ? user.warehouse : 'ALL');
  const [start, setStart] = useState(startDefault);
  const [end, setEnd] = useState(todayInIndia);
  const [side, setSide] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({});
  const [noteParty, setNoteParty] = useState(null);
  const [useNoteAccount, setUseNoteAccount] = useState(false);
  const change = (key, value) => setForm(old => ({ ...old, [key]: value }));
  const resetPage = (setter, value) => { setter(value); setPage(1); };
  const reload = () => setRevision(n => n + 1);
  const requestKey = transactionRequestKey({ view, warehouse, start, end, side, search, page, revision });
  const data = transactionResultFor(result, requestKey);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setError('');
      const params = new URLSearchParams({ warehouse, page: String(page) });
      if (['links', 'balances'].includes(view) && search) params.set('search', search);
      if (['documents', 'cash'].includes(view)) Object.entries({ view, start, end, side, search }).forEach(([k, v]) => { if (v) params.set(k, v); });
      try {
        const payload = await api('/transactions' + (['links', 'balances'].includes(view) ? '/' + view : '') + '?' + params);
        if (!validateTransactionResult(view, payload)) throw new Error('The transaction response was incomplete. Please reload and try again.');
        if (active) setResult({ key: requestKey, payload });
      } catch (failure) { if (active) setError(failure.message); }
    }, search ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [view, warehouse, start, end, side, search, page, requestKey]);

  const openNote = () => {
    setNoteParty(null); setUseNoteAccount(false);
    setForm({ type: 'credit', account: 'sales', warehouse: warehouse === 'ALL' || warehouse === 'UNASSIGNED' ? (user.warehouse || 'SPB') : warehouse,
      amount: '', reference: '', party: '', reason: '' });
    setFormError(''); setDialog({ type: 'new' });
  };
  const openReverse = row => { setForm({ reason: '' }); setFormError(''); setDialog({ type: 'reverse', row }); };
  const save = async event => {
    if (dialog.type === 'new' && useNoteAccount && !noteParty) { event.preventDefault(); setFormError('Choose a party account.'); return; }
    event.preventDefault(); setSaving(true); setFormError('');
    try {
      await api(dialog.type === 'new' ? '/transactions/notes' : dialog.type === 'assign' ? '/transactions/links/' + dialog.row.id + '/warehouse' : '/transactions/notes/' + dialog.row.noteId + '/reverse',
        { method: 'POST', body: JSON.stringify(form) });
      setDialog(null); setNotice(dialog.type === 'new' ? 'Note recorded.' : dialog.type === 'assign' ? 'Warehouse assigned.' : 'Reversal recorded.'); reload();
    } catch (failure) { setFormError(failure.message); }
    finally { setSaving(false); }
  };
  const refreshLinks = async () => {
    if (!data?.items?.length) return;
    setSaving(true); setNotice(''); setError('');
    try {
      const result = await api('/transactions/refresh', { method: 'POST',
        body: JSON.stringify({ items: data.items.map(({ type, id }) => ({ type, id })) }) });
      setNotice(`${result.checked} verified, ${result.updated} updated, ${result.failed} could not be verified.`); reload();
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  };
  const selectView = value => { setView(value); setPage(1); setSide('all'); setSearch(''); setNotice(''); };
  const totals = data?.totals;
  return <main className="transaction-page" data-view={view}>
    <header className="transaction-heading">
      <div><div className="transaction-eyebrow"><FileText size={15} /> Finance workspace</div><h1>Transactions</h1>
        <p>Review postings, payments and balances by warehouse.</p></div>
      <div className="transaction-actions"><button className="button button-quiet" onClick={() => { setNotice(''); reload(); }}><RefreshCw size={15} /> Reload</button>
        <button className="button button-primary" onClick={openNote}><Plus size={16} /> New note</button></div>
    </header>
    <div className="transaction-tabs" role="tablist" aria-label="Transaction views">
      {[['documents', 'Documents'], ['cash', 'Cash movements'], ['balances', 'Outstanding balances'], ['links', 'Pending links']].map(([key, label]) =>
        <button key={key} role="tab" aria-selected={view === key} onClick={() => selectView(key)}>{label}</button>)}
    </div>
    <section className="transaction-panel">
      <div className="transaction-filters">
        <label>Warehouse<select value={warehouse} disabled={manager} onChange={e => resetPage(setWarehouse, e.target.value)}>
          {!manager && <option value="ALL">All warehouses</option>}{(manager ? [user.warehouse] : warehouses).map(w => <option key={w} value={w}>{w}</option>)}
          {!manager && <option value="UNASSIGNED">Unassigned</option>}</select></label>
        {['documents', 'cash'].includes(view) && <>
          <label>From<input type="date" value={start} max={end} onChange={e => resetPage(setStart, e.target.value)} /></label>
          <label>To<input type="date" value={end} min={start} onChange={e => resetPage(setEnd, e.target.value)} /></label>
          <label>Direction<select value={side} onChange={e => resetPage(setSide, e.target.value)}><option value="all">All entries</option><option value="credit">Credit</option><option value="debit">Debit</option></select></label>
          <label className="transaction-search">Search<span><Search size={15} /><input value={search} placeholder="Reference, party or type" onChange={e => resetPage(setSearch, e.target.value)} /></span></label>
        </>}
        {['links', 'balances'].includes(view) && <label className="transaction-search">Search<span><Search size={15} /><input value={search} placeholder="Reference or party" onChange={e => resetPage(setSearch, e.target.value)} /></span></label>}
        {view === 'links' && <button className="button button-primary" onClick={refreshLinks} disabled={saving || !data?.items?.length}><RefreshCw size={15} /> {saving ? 'Verifying…' : 'Verify visible links'}</button>}
      </div>
      {notice && <p className="transaction-notice" role="status">{notice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!data && !error && <p className="transaction-empty">Loading transactions…</p>}
      {data?.truncated && <p className="transaction-notice" role="status">The source limit was reached and totals may be incomplete. Narrow the warehouse{['documents', 'cash'].includes(view) ? ' or date range' : ''}.</p>}
      {totals && view !== 'balances' && <>
        <div className="transaction-metrics" aria-label="Transaction totals">
          {[['Credit', money(totals.credit), ArrowDownLeft], ['Debit', money(totals.debit), ArrowUpRight],
            ['Net credit − debit', money(totals.credit - totals.debit), FileText], ['Entries', totals.count.toLocaleString('en-IN'), FileText]].map(([label, value, Icon]) =>
            <article key={label}><span><Icon size={15} /> {label}</span><strong>{value}</strong></article>)}
        </div>
        <p className="transaction-explainer">{view === 'documents' ? 'Sales are credits and purchases are debits.' : 'Receipts are credits and supplier payments are debits. Online snapshots use the last update time.'} {view === 'documents' && `Credit notes ${totals.notes.credit} · Debit notes ${totals.notes.debit} (includes reversals).`} Totals follow the current filters.</p>
        {warehouse === 'ALL' && Object.keys(totals.warehouses).length > 0 && <div className="transaction-warehouse-summary">
          {Object.entries(totals.warehouses).sort(([a], [b]) => a.localeCompare(b)).map(([w, t]) =>
            <button key={w} onClick={() => resetPage(setWarehouse, w)}><span><Warehouse size={14} /> {w}</span><strong>{t.count} entries</strong><small>Cr {money(t.credit)} · Dr {money(t.debit)}</small>{view === 'documents' && <small>{t.notes.credit} credit notes · {t.notes.debit} debit notes</small>}</button>)}
        </div>}
      </>}
      {view === 'balances' && data && <>
        <div className="transaction-metrics">
          <article><span>Receivable</span><strong>{money(totals.receivable)}</strong></article>
          <article><span>Payable</span><strong>{money(totals.payable)}</strong></article>
          <article><span>Open balances</span><strong>{data.total}</strong></article>
        </div>
        <p className="transaction-explainer">Current unpaid customer and supplier balances across all dates. Purchase customer totals and separate sales orders are tracked independently.</p>
        {warehouse === 'ALL' && <div className="transaction-warehouse-summary">{Object.entries(totals.warehouses).map(([w, t]) =>
          <button key={w} onClick={() => resetPage(setWarehouse, w)}><span><Warehouse size={14} /> {w}</span><strong>{t.count} balances</strong><small>Receivable {money(t.receivable)} · Payable {money(t.payable)}</small></button>)}</div>}
      </>}
      {view === 'links' && data && <><div className="transaction-metrics transaction-metrics-links"><article><span>Pending links</span><strong>{data.total}</strong></article>
        <article><span>Outstanding on links</span><strong>{money(Object.values(data.warehouses).reduce((sum, w) => sum + w.outstanding, 0))}</strong></article>
        </div>{warehouse === 'ALL' && Object.keys(data.warehouses).length > 0 && <div className="transaction-warehouse-summary">{Object.entries(data.warehouses).map(([w, t]) => <button key={w} onClick={() => resetPage(setWarehouse, w)}><span><Warehouse size={14} /> {w}</span><strong>{t.count} {t.count === 1 ? 'link' : 'links'}</strong><small>{money(t.outstanding)} outstanding</small></button>)}</div>}</>}
      {view === 'links' && <p className="transaction-explainer"><Link2 size={15} /> Active unpaid and partially paid links across all dates. Verification checks Razorpay before updating payment status.</p>}
      {data && (data.items.length ? <div className="transaction-table-wrap"><div className="transaction-table-heading"><strong>{({ documents: 'Document postings', cash: 'Cash movements', balances: 'Open balances', links: 'Pending payment links' })[view]}</strong><span>{data.items.length} shown</span></div><table className="transaction-table">
        <thead><tr><th>Reference / type</th><th>Party</th><th>Warehouse</th><th>Date</th><th>{view === 'links' ? 'Link amount' : 'Amount'}</th><th>Action</th></tr></thead>
        <tbody>{data.items.map(row => <tr key={row.id}>
          <td data-label="Reference"><strong>{row.reference || '—'}</strong><small>{view === 'links' ? activeStatuses[row.status] || row.status : view === 'balances' ? (row.side === 'receivable' ? 'Receivable' : 'Payable') : row.kind}</small>{row.detail && <small>{row.detail}</small>}</td>
          <td data-label="Party">{row.party || '—'}</td><td data-label="Warehouse">{row.warehouse}</td>
          <td data-label="Date">{dateLabel(row.date)}</td>
          <td data-label="Amount"><strong>{money(row.amountPaise)}</strong>{view === 'links' && <small>{money(Math.max(0, row.amountPaise - row.paidPaise))} outstanding</small>}{['documents', 'cash'].includes(view) && row.side && <small className={'transaction-side ' + row.side}>{row.side === 'credit' ? 'Credit' : 'Debit'}</small>}</td>
          <td data-label="Action"><div className="transaction-row-actions">{user.role === 'Admin' && row.noteId && <AdminDeleteButton type="notes" id={row.noteId} label={row.reference} compact onDeleted={reload} />}{user.role === 'Admin' && view === 'links' && <AdminDeleteButton type={row.type === 'order' ? 'orderLinks' : 'links'} id={row.id} label={row.reference} compact onDeleted={reload} />}{view === 'links' && /^https:\/\//i.test(row.url || '') ? <><a href={row.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Open link</a>
            {row.warehouse === 'UNASSIGNED' && row.type === 'standalone' && user.role === 'Admin' && <button className="text-button" onClick={() => { setForm({ warehouse: 'SPB' }); setFormError(''); setDialog({ type: 'assign', row }); }}>Assign warehouse</button>}</>
            : row.noteId && !row.isReversal && !row.reversed ? <button className="text-button" onClick={() => openReverse(row)}>Reverse</button>
              : row.reversed ? <small>Reversed</small> : '—'}</div></td>
        </tr>)}</tbody>
      </table></div> : <p className="transaction-empty">No matching {view === 'links' ? 'pending links' : view === 'balances' ? 'open balances' : 'transactions'} found.</p>)}
      {data && data.pages > 1 && <footer className="transaction-pagination"><button className="button button-quiet" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={15} /> Previous</button>
        <span>Page {page} of {data.pages}</span><button className="button button-quiet" disabled={page >= data.pages} onClick={() => setPage(p => p + 1)}>Next <ChevronRight size={15} /></button></footer>}
    </section>
    {dialog && <Modal title={dialog.type === 'new' ? 'Record a credit or debit note' : dialog.type === 'assign' ? 'Assign link warehouse' : 'Reverse note'} onClose={() => !saving && setDialog(null)}>
      <form className="transaction-note-form" onSubmit={save}>
        {dialog.type !== 'assign' && <p className="transaction-explainer">Notes are reporting adjustments. They do not change stock, invoices, buyer balances or tax records.</p>}
        {dialog.type === 'new' && <div className="transaction-note-fields">
          <label>Note type<select value={form.type} onChange={e => change('type', e.target.value)}><option value="credit">Credit note</option><option value="debit">Debit note</option></select></label>
          <label>Account<select value={form.account} onChange={e => { setNoteParty(null); setForm(old => ({ ...old, account: e.target.value, partyAccountId: '', party: '' })); }}><option value="sales">Sales</option><option value="purchases">Purchases</option></select></label>
          <label>Warehouse<select value={form.warehouse} disabled={manager} onChange={e => change('warehouse', e.target.value)}>{(manager ? [user.warehouse] : warehouses).map(w => <option key={w}>{w}</option>)}</select></label>
          <label>Amount (₹)<input required type="number" min="0.01" max="1000000000" step="0.01" value={form.amount} onChange={e => change('amount', e.target.value)} /></label>
          <label>Reference<input required maxLength={100} value={form.reference} onChange={e => change('reference', e.target.value)} placeholder="Invoice or purchase reference" /></label>
          <label className="inline-check"><input type="checkbox" checked={useNoteAccount} onChange={e => { setUseNoteAccount(e.target.checked); setNoteParty(null); setForm(old => ({ ...old, partyAccountId: '', party: '' })); }} /> Use saved party</label>
          {useNoteAccount ? <PartyPicker type={form.account === 'sales' ? 'customer' : 'supplier'} value={noteParty} onChange={party => {
            setNoteParty(party); setForm(old => ({ ...old, party: party?.name || '', partyAccountId: party?.id || '' }));
          }} /> : <label>Party<input maxLength={160} value={form.party} onChange={e => change('party', e.target.value)} /></label>}
        </div>}
        {dialog.type === 'assign' && <label>Warehouse<select value={form.warehouse} onChange={e => change('warehouse', e.target.value)}>{warehouses.map(w => <option key={w}>{w}</option>)}</select></label>}
        {dialog.type === 'reverse' && <p>Reverse {dialog.row.reference} for {money(dialog.row.amountPaise)} with an offsetting note.</p>}
        {dialog.type !== 'assign' && <label>Reason<textarea required maxLength={500} value={form.reason} onChange={e => change('reason', e.target.value)} /></label>}
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <footer className="transaction-actions"><button type="button" className="button button-quiet" disabled={saving} onClick={() => setDialog(null)}>Cancel</button>
          <button className="button button-primary" disabled={saving}>{saving ? 'Saving…' : dialog.type === 'assign' ? 'Assign warehouse' : 'Record note'}</button></footer>
      </form>
    </Modal>}
  </main>;
}
