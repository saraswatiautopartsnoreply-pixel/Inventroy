import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, Plus, RefreshCw, Search } from 'lucide-react';
import { api } from '../services/api.js';
import { Modal } from '../components/Modal.jsx';
import { LedgerDocumentModal } from '../components/accounts/LedgerDocumentModal.jsx';
import { PartyReturnModal } from '../components/accounts/PartyReturnModal.jsx';
import { AdminDeleteButton } from '../components/admin/AdminDeleteButton.jsx';
import { todayInIndia } from '../utils/app-constants.js';
import '../styles/pages/accounts.css';

const types = { customer: 'Customer', supplier: 'Supplier', both: 'Customer & supplier', other: 'Other' };
const warehouses = ['KG', 'SPB', 'BG', 'PB'];
const money = paise => '₹' + (Math.abs(Number(paise || 0)) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const balance = value => money(value) + (value > 0 ? ' Dr' : value < 0 ? ' Cr' : '');
const dateLabel = value => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
const ledgerTypeLabel = kind => ['Sales invoice', 'Purchase customer sale'].includes(kind) ? 'Sale' : kind;
const blank = () => ({ name: '', type: 'customer', phone: '', email: '', gstin: '', address: '', notes: '', contactPerson: '', paymentTerms: '', creditLimit: '', active: true });
const financialStart = () => { const today = todayInIndia(); return (Number(today.slice(0, 4)) - (today.slice(5, 7) < '04' ? 1 : 0)) + '-04-01'; };

function AccountForm({ account, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ ...blank(), ...account,
    creditLimit: account?.creditLimitPaise == null ? '' : String(account.creditLimitPaise / 100) }));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const change = (key, value) => setForm(old => ({ ...old, [key]: value }));
  const field = (key, label, props = {}) => <label className="field"><span>{label}</span><input value={form[key] || ''} onChange={e => change(key, e.target.value)} {...props} /></label>;
  const save = async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { const result = await api('/accounts' + (account ? '/' + account.id : ''), { method: account ? 'PATCH' : 'POST', body: JSON.stringify(form) }); onSaved(result.account); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <Modal title={account ? 'Edit party account' : 'New party account'} onClose={onClose}>
    <form className="account-form" onSubmit={save}><div className="account-grid">
      {field('name', 'Party name', { required: true, maxLength: 160, autoFocus: true })}
      <label className="field"><span>Party type</span><select value={form.type} onChange={e => change('type', e.target.value)}>{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {field('phone', 'Phone', { type: 'tel', maxLength: 40 })}{field('email', 'Email', { type: 'email', maxLength: 200 })}
      {field('gstin', 'GSTIN', { maxLength: 15, onChange: e => change('gstin', e.target.value.toUpperCase()) })}
      {field('contactPerson', 'Contact person', { maxLength: 160 })}{field('paymentTerms', 'Payment terms', { maxLength: 200, placeholder: 'e.g. 30 days' })}
      {field('creditLimit', 'Pay-later credit limit (₹)', { type: 'number', min: 0, max: 10000000000, step: '0.01', placeholder: 'No limit' })}
      {field('address', 'Billing / delivery address', { maxLength: 500 })}
      {field('notes', 'Notes', { maxLength: 1000 })}
    </div>
    <small>Leave the credit limit blank for no limit. Set 0 to stop new pay-later sales.</small>
    <label className="inline-check"><input type="checkbox" checked={form.active} onChange={e => change('active', e.target.checked)} /> Active account</label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer className="account-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy}>Save account</button></footer></form>
  </Modal>;
}

function PostingForm({ account, user, initialKind = 'adjustment', onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ date: todayInIndia(), warehouse: user.warehouse || 'KG', kind: initialKind, side: initialKind === 'receipt' ? 'credit' : 'debit', method: 'cash', amount: '', reference: '', reason: '', requestId: crypto.randomUUID() }));
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const change = (key, value) => setForm(old => ({ ...old, [key]: value }));
  const save = async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await api('/accounts/' + account.id + '/postings', { method: 'POST', body: JSON.stringify(form) }); onSaved(); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <Modal title={initialKind === 'receipt' ? 'Receive payment' : initialKind === 'payment' ? 'Pay party' : 'Opening or adjustment'} onClose={onClose}><form className="account-form" onSubmit={save}>
    <p>Post to {account.name}. Payments here adjust the party balance and remain unallocated to invoices.</p>
    <div className="account-grid">
      {initialKind === 'adjustment' && <label className="field"><span>Type</span><select value={form.kind} onChange={e => change('kind', e.target.value)}><option value="adjustment">Adjustment</option><option value="opening">Opening balance</option></select></label>}
      <label className="field"><span>Warehouse</span><select value={form.warehouse} onChange={e => change('warehouse', e.target.value)}>{warehouses.map(w => <option key={w}>{w}</option>)}</select></label>
      <label className="field"><span>Date</span><input type="date" required max={todayInIndia()} value={form.date} onChange={e => change('date', e.target.value)} /></label>
      {initialKind === 'adjustment' ? <label className="field"><span>Side</span><select value={form.side} onChange={e => change('side', e.target.value)}><option value="debit">Debit</option><option value="credit">Credit</option></select></label> : <label className="field"><span>Payment method</span><select value={form.method} onChange={e => change('method', e.target.value)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="card">Card</option></select></label>}
      <label className="field"><span>Amount (₹)</span><input required type="number" min="0.01" step="0.01" value={form.amount} onChange={e => change('amount', e.target.value)} /></label>
      <label className="field"><span>Reference</span><input required maxLength={100} value={form.reference} onChange={e => change('reference', e.target.value)} /></label>
      <label className="field"><span>Reason</span><input required maxLength={500} value={form.reason} onChange={e => change('reason', e.target.value)} /></label>
    </div>{error && <p className="form-error" role="alert">{error}</p>}
    <footer className="account-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy}>Post entry</button></footer>
  </form></Modal>;
}

function ReverseForm({ account, postingId, onClose, onSaved }) {
  const [reason, setReason] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async e => {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await api('/accounts/' + account.id + '/postings/' + postingId + '/reverse', { method: 'POST', body: JSON.stringify({ reason }) }); onSaved(); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <Modal title="Reverse posting" onClose={onClose}><form className="account-form" onSubmit={save}>
    <p>A reversing entry dated today will offset the original posting.</p>
    <label className="field"><span>Reason</span><input required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
    {error && <p className="form-error" role="alert">{error}</p>}<footer className="account-actions"><button className="button button-primary" disabled={busy}>Reverse entry</button></footer>
  </form></Modal>;
}

export function AccountsPage({ user }) {
  const admin = user.role === 'Admin';
  const canManage = admin || user.role === 'Store Manager';
  const [search, setSearch] = useState(''), [type, setType] = useState('all'), [inactive, setInactive] = useState(false);
  const [listPage, setListPage] = useState(1), [list, setList] = useState(null), [selected, setSelected] = useState(null);
  const [from, setFrom] = useState(financialStart), [to, setTo] = useState(todayInIndia);
  const [warehouse, setWarehouse] = useState('all');
  const [page, setPage] = useState(1), [ledger, setLedger] = useState(null), [revision, setRevision] = useState(0);
  const [listError, setListError] = useState(''), [error, setError] = useState('');
  const [modal, setModal] = useState(''), [reverseId, setReverseId] = useState('');
  const [documentRow, setDocumentRow] = useState(null);
  const [linkInfo, setLinkInfo] = useState(null), [linkBusy, setLinkBusy] = useState(false);
  const chooserRef = useRef(null);
  const reload = () => setRevision(n => n + 1);
  useEffect(() => {
    const closeChooser = event => {
      if (chooserRef.current?.open && !chooserRef.current.contains(event.target)) chooserRef.current.open = false;
    };
    const escapeChooser = event => {
      if (event.key === 'Escape' && chooserRef.current?.open) {
        chooserRef.current.open = false;
        chooserRef.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', closeChooser);
    document.addEventListener('keydown', escapeChooser);
    return () => {
      document.removeEventListener('pointerdown', closeChooser);
      document.removeEventListener('keydown', escapeChooser);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search, type, inactive: inactive ? '1' : '0', page: String(listPage) });
      api('/accounts?' + params, { signal: controller.signal }).then(data => { setList(data); setListError('');
        if (!search && type === 'all' && !inactive && listPage === 1 && data.items.length)
          setSelected(current => current || data.items[0]); })
        .catch(e => { if (!controller.signal.aborted) setListError(e.message); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, type, inactive, listPage, revision]);
  useEffect(() => {
    setLedger(null); setError('');
    if (!selected) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ from, to, warehouse, page: String(page) });
    api('/accounts/' + selected.id + '/ledger?' + params, { signal: controller.signal }).then(setLedger)
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [selected, from, to, warehouse, page, revision]);
  const choose = account => { if (chooserRef.current) chooserRef.current.open = false; setDocumentRow(null); setLinkInfo(null); setSelected(account); setPage(1); };
  const savedAccount = account => { setModal(''); choose(account); reload(); };
  const linkHistory = async confirm => {
    setLinkBusy(true); setError('');
    try {
      const result = await api('/accounts/' + selected.id + '/link-history', { method: 'POST', body: JSON.stringify({ confirm }) });
      setLinkInfo(result); if (confirm) { reload(); setLinkInfo(result); }
    } catch (e) { setError(e.message); } finally { setLinkBusy(false); }
  };
  const move = (setter, value) => { setter(value); setPage(1); };
  return <main className="accounts-page">
    <header className="account-heading"><div><span className="account-eyebrow"><BookOpen size={16} /> Finance</span><h1>Accounts</h1></div>
      {canManage && <button className="button button-primary" onClick={() => setModal('new')}><Plus size={16} /> New account</button>}</header>
    <section className="account-ledger">
      <div className="account-toolbar">
        <details className="account-chooser" ref={chooserRef}>
          <summary><span><small>Account</small><strong>{selected?.name || 'Select a party'}</strong></span><ChevronDown size={17} /></summary>
          <div className="account-chooser-panel">
            <div className="account-chooser-controls">
            <label className="account-search"><Search size={17} /><input aria-label="Search accounts" placeholder="Name, phone or GSTIN" value={search} onChange={e => { setSearch(e.target.value); setListPage(1); }} /></label>
            <div className="account-chooser-filters">
            <select aria-label="Party type" value={type} onChange={e => { setType(e.target.value); setListPage(1); }}><option value="all">All parties</option>{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            <label className="inline-check"><input type="checkbox" checked={inactive} onChange={e => { setInactive(e.target.checked); setListPage(1); }} /> Include inactive</label>
            </div>
            {listError && <p className="form-error" role="alert">{listError}</p>}
            </div>
            {!list && <p>Loading accounts…</p>}
            {list?.items.length === 0 && <p>No matching accounts.</p>}
            <div className="account-list">{list?.items.map(account => <button key={account.id} title={account.name} aria-pressed={selected?.id === account.id} className={selected?.id === account.id ? 'selected' : ''} onClick={() => choose(account)}>
              <span><strong>{account.name}</strong><small>{types[account.type]}{!account.active && ' · Inactive'}</small></span>{selected?.id === account.id && <Check size={15} aria-hidden="true" />}</button>)}</div>
            {list?.pages > 1 && <div className="account-pager"><button disabled={listPage <= 1} onClick={() => setListPage(p => p - 1)} aria-label="Previous directory page"><ChevronLeft size={16} /></button>{listPage} / {list.pages}<button disabled={listPage >= list.pages} onClick={() => setListPage(p => p + 1)} aria-label="Next directory page"><ChevronRight size={16} /></button></div>}
          </div>
        </details>
        {selected && <details className="account-party-details"><summary>Party details</summary>
          <div><strong>{selected.name}</strong><small>{types[selected.type]} · {selected.code}{!selected.active && ' · Inactive'}</small>
            <small>Credit limit: {selected.creditLimitPaise == null ? 'No limit' : money(selected.creditLimitPaise)}</small>
            {[selected.contactPerson, selected.phone, selected.email, selected.gstin && 'GSTIN ' + selected.gstin, selected.address, selected.paymentTerms, selected.notes].filter(Boolean).map((value, i) => <small key={i}>{value}</small>)}</div>
        </details>}
        {selected && canManage && <div className="account-actions account-toolbar-actions">
          <button className="button button-quiet button-small" onClick={() => setModal('edit')}>Edit party</button>
          <button className="button button-quiet button-small" onClick={() => setModal('receipt')}>Receive</button>
          <button className="button button-quiet button-small" onClick={() => setModal('payment')}>Pay</button>
          <button className="button button-quiet button-small" onClick={() => setModal('return')}>Return item</button>
          <button className="button button-quiet button-small" onClick={() => setModal('posting')}>Adjustment</button>
          <button className="button button-quiet button-small" disabled={linkBusy} onClick={() => linkHistory(false)}>Link history</button>
          {admin && <AdminDeleteButton type="parties" id={selected.id} label={selected.name} onDeleted={() => { setSelected(null); setLedger(null); reload(); }} />}
        </div>}
      </div>
      {linkInfo && <div className="account-notice">{linkInfo.linked ? 'History linked. ' : 'Unlinked exact-name matches. Verify the party before linking. '}
        {!linkInfo.linked && 'An existing buyer limit is retained if this account has no limit. '}
        Sales {linkInfo.counts.sales} · Purchases {linkInfo.counts.purchases} · Legacy buyer entries {linkInfo.counts.purchaseCustomers}
        {!linkInfo.linked && Object.values(linkInfo.counts).some(Boolean) && <button className="button button-primary button-small" disabled={linkBusy} onClick={() => linkHistory(true)}>Confirm linking</button>}</div>}
      <div className="account-filters">
        <label className="field"><span>From</span><input type="date" value={from} onChange={e => move(setFrom, e.target.value)} /></label>
        <label className="field"><span>To</span><input type="date" value={to} onChange={e => move(setTo, e.target.value)} /></label>
        <label className="field"><span>Warehouse</span><select value={warehouse} onChange={e => move(setWarehouse, e.target.value)}>
          {canManage && <option value="all">All warehouses</option>}{(canManage ? warehouses : [user.warehouse]).filter(Boolean).map(w => <option key={w}>{w}</option>)}</select></label>
        <button className="button button-quiet button-small" onClick={reload}><RefreshCw size={15} /> Refresh</button>
      </div>
      {listError && !selected && <p className="form-error" role="alert">{listError}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!selected ? <div className="account-empty"><BookOpen size={25} /><p>Select a party to view its ledger.</p></div>
        : !ledger && !error ? <p role="status">Loading ledger…</p> : null}
      {selected && ledger && <>
        <div className="account-position"><span>{ledger.closingPaise > 0 ? 'Party owes us' : ledger.closingPaise < 0 ? 'We owe party' : 'Settled'}</span><strong>{money(ledger.closingPaise)}</strong><small>Balance as of {to}</small></div>
        <div className="account-table-wrap"><table className="account-table"><thead><tr><th>Date</th><th>Particulars</th><th>Warehouse</th><th>Debit</th><th>Credit</th><th>Balance</th><th>Invoice / transaction</th></tr></thead>
          <tbody>
            {ledger.openingPaise !== 0 && page === 1 && <tr className="account-opening"><td colSpan={5}>Opening balance</td><td>{balance(ledger.openingPaise)}</td><td /></tr>}
            {ledger.items.map(row => <tr key={row.id}><td>{dateLabel(row.date)}</td><td>
              <strong>{ledgerTypeLabel(row.kind)}</strong>
              {row.paymentUnrecorded && <small className="account-payment-hint">{row.paymentUnrecorded.replaceAll('_', ' ')} · balance unrecorded</small>}</td>
              <td>{row.warehouse}</td><td>{row.side === 'debit' ? money(row.amountPaise) : '—'}</td><td>{row.side === 'credit' ? money(row.amountPaise) : '—'}</td><td>{balance(row.balancePaise)}</td>
              <td className="account-reference-cell">{row.document ? <button type="button" className="account-document-link" onClick={() => setDocumentRow(row)}
                aria-label={'View ' + ledgerTypeLabel(row.kind) + ' ' + (row.reference || row.document.id)}>{row.reference || row.document.id}<ArrowUpRight size={14} aria-hidden="true" /></button>
                : row.reference || '—'}
                {canManage && row.reversibleId && <button className="button button-quiet button-small" onClick={() => { setReverseId(row.reversibleId); setModal('reverse'); }}>Reverse</button>}</td></tr>)}
            {!ledger.items.length && <tr><td colSpan={7} className="account-no-rows">No postings in this period.</td></tr>}
          </tbody>
          <tfoot><tr><th colSpan={3}>Totals / closing balance</th><td>{money(ledger.debitPaise)}</td><td>{money(ledger.creditPaise)}</td><td>{balance(ledger.closingPaise)}</td><td /></tr></tfoot>
        </table></div>
        <div className="account-ledger-bottom"><small>Dr · Receivable &nbsp; Cr · Payable</small>
          {ledger.pages > 1 && <div className="account-pager"><button disabled={page <= 1} onClick={() => setPage(p => p - 1)} aria-label="Previous ledger page"><ChevronLeft size={16} /></button>{page} / {ledger.pages}<button disabled={page >= ledger.pages} onClick={() => setPage(p => p + 1)} aria-label="Next ledger page"><ChevronRight size={16} /></button></div>}</div>
      </>}
    </section>
    {(modal === 'new' || modal === 'edit') && <AccountForm account={modal === 'edit' ? selected : null} onClose={() => setModal('')} onSaved={savedAccount} />}
    {['posting', 'receipt', 'payment'].includes(modal) && <PostingForm account={selected} user={user} initialKind={modal === 'posting' ? 'adjustment' : modal} onClose={() => setModal('')} onSaved={() => { setModal(''); reload(); }} />}
    {modal === 'return' && <PartyReturnModal account={selected} onClose={() => setModal('')} onSaved={() => { setModal(''); reload(); }} />}
    {modal === 'reverse' && <ReverseForm account={selected} postingId={reverseId} onClose={() => setModal('')} onSaved={() => { setModal(''); reload(); }} />}
    {documentRow && selected && <LedgerDocumentModal key={documentRow.id} accountId={selected.id} row={documentRow} onClose={() => setDocumentRow(null)} onChanged={() => { setDocumentRow(null); reload(); }} />}
  </main>;
}
