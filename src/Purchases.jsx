import { useEffect, useState } from 'react';
import { Check, PackagePlus, RefreshCw } from 'lucide-react';
import { PurchaseForm } from './components/purchase/PurchaseForm.jsx';
import { AdminDeleteButton } from './components/admin/AdminDeleteButton.jsx';
import './purchases.css';

const labels = { pending: 'Awaiting confirmation', received: 'Received in store', direct_sent: 'Sent to customer', rejected: 'Rejected' };
const money = value => '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const methods = { credit: 'Credit / pay later', cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', card: 'Card' };
const initialTerms = { supplier: '', customer: '', customerAddress: '', supplierMethod: 'credit', customerMethod: 'credit', supplierDueDate: '', customerDueDate: '', customerSaleTotal: '' };
function PaymentTermsFields({ form, change, delivery, itemTotal, multi = false, linkedSupplier = false }) {
  return <div className="purchase-terms-grid">
    <label className="field"><span>Supplier / seller party</span><input required readOnly={linkedSupplier} maxLength={160} value={form.supplier} onChange={e => change('supplier', e.target.value)} /></label>
    <label className="field"><span>Supplier payment method</span><select value={form.supplierMethod} onChange={e => change('supplierMethod', e.target.value)}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="field"><span>Supplier due date · optional</span><input type="date" value={form.supplierDueDate} onChange={e => change('supplierDueDate', e.target.value)} /></label>
    <label className="field"><span>Customer {delivery === 'direct' || itemTotal > 0 ? '' : '· optional'}</span><input required={delivery === 'direct' || itemTotal > 0 || Boolean(form.customerSaleTotal)} maxLength={160} value={form.customer} onChange={e => change('customer', e.target.value)} /></label>
    <label className="field"><span>Buyer address · optional</span><textarea rows={2} maxLength={500} value={form.customerAddress || ''} onChange={e => change('customerAddress', e.target.value)} placeholder="Billing / delivery address" /></label>
    {multi ? <div className="field"><span>Customer total · incl. GST</span><strong className="purchase-readonly">{money(itemTotal)}</strong></div>
      : <label className="field"><span>Customer sale total (₹, incl. GST) · optional</span><input type="number" min="0.01" step="0.01" value={form.customerSaleTotal} onChange={e => change('customerSaleTotal', e.target.value)} placeholder="Enter total for all units" /></label>}
    <label className="field"><span>Customer payment method</span><select value={form.customerMethod} onChange={e => change('customerMethod', e.target.value)}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="field"><span>Customer due date · optional</span><input type="date" value={form.customerDueDate} onChange={e => change('customerDueDate', e.target.value)} /></label>
  </div>;
}

function PurchasePayments({ entry, api, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [terms, setTerms] = useState(() => ({ ...initialTerms, ...Object.fromEntries(Object.keys(initialTerms).map(key => [key, entry[key] ?? initialTerms[key]])) }));
  const [side, setSide] = useState(''), [amount, setAmount] = useState(''), [method, setMethod] = useState('cash'), [reference, setReference] = useState('');
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const change = (key, value) => setTerms(current => ({ ...current, [key]: value }));
  const save = async (event, isTerms) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      await api('/purchases/' + encodeURIComponent(entry.id) + (isTerms ? '/terms' : '/payments'), {
        method: isTerms ? 'PATCH' : 'POST', body: JSON.stringify(isTerms ? terms : { side, amount: Number(amount), method, reference, requestId }),
      });
      setEditing(false); setSide(''); onChanged();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const startPayment = (party, balance) => {
    setSide(party); setEditing(false); setAmount(String(balance.duePaise / 100)); setReference(''); setError(''); setRequestId(crypto.randomUUID());
    const preferred = entry[party + 'Method']; setMethod(preferred && preferred !== 'credit' ? preferred : 'cash');
  };
  const confirmed = ['received', 'direct_sent'].includes(entry.status);
  const legacyCustomer = Boolean(entry.customer || entry.customerSaleTotal != null || entry.customerPayments?.length);
  return <details className="purchase-payments"><summary>Payments · Supplier due {money(entry.settlement.supplier.duePaise / 100)}{legacyCustomer && entry.settlement.customer.duePaise != null ? ' · Customer due ' + money(entry.settlement.customer.duePaise / 100) : ''}</summary>
    <div className="purchase-payment-sides">{(legacyCustomer ? ['supplier', 'customer'] : ['supplier']).map(party => {
      const balance = entry.settlement[party], payments = entry[party + 'Payments'] || [];
      return <section key={party}><strong>{party === 'supplier' ? 'Supplier payable' : 'Customer receivable'}</strong>
        <small>{entry[party] || 'Party not entered'} · {methods[entry[party + 'Method']] || 'Credit / pay later'}</small>
        {balance.totalPaise == null ? <p>Customer amount not tracked</p> : <>
          <p>Total {money(balance.totalPaise / 100)} · {party === 'supplier' ? 'Paid' : 'Received'} {money(balance.paidPaise / 100)}</p>
          <p><b>Outstanding {money(balance.duePaise / 100)}</b> · {balance.status}</p>
          {confirmed && balance.duePaise > 0 && entry[party + 'Method'] !== 'credit' && <small>Payment method selected · record actual payments below.</small>}
          {entry[party + 'DueDate'] && <small>Due {entry[party + 'DueDate']}</small>}
          {confirmed && balance.duePaise > 0 && entry[party] && <button className="button button-quiet button-small" type="button" onClick={() => startPayment(party, balance)}>{party === 'supplier' ? entry.supplierMethod === 'cash' ? 'Record cash payment' : 'Record supplier payment' : 'Record customer receipt'}</button>}
        </>}
        {payments.map((payment, index) => <small key={payment._id || index}>{money(payment.amountPaise / 100)} · {methods[payment.method] || payment.method} · {new Date(payment.recordedAt).toLocaleDateString('en-IN')}{payment.reference ? ' · ' + payment.reference : ''} · {payment.recordedByName}</small>)}
      </section>;
    })}</div>
    {entry.status !== 'rejected' && <button className="button button-quiet button-small" type="button" onClick={() => { setEditing(!editing); setSide(''); setError(''); }}>Edit payment details</button>}
    {editing && <form className="purchase-review" onSubmit={event => save(event, true)}>
      {legacyCustomer ? <PaymentTermsFields form={terms} change={change} delivery={entry.delivery} multi={Boolean(entry.items?.length)} linkedSupplier={Boolean(entry.supplierAccountId)} itemTotal={entry.customerSaleTotal || 0} />
        : <div className="purchase-terms-grid">
          <label className="field"><span>Supplier</span><input required readOnly={Boolean(entry.supplierAccountId)} maxLength={160} value={terms.supplier} onChange={e => change('supplier', e.target.value)} /></label>
          <label className="field"><span>Payment method</span><select value={terms.supplierMethod} onChange={e => change('supplierMethod', e.target.value)}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Due date · optional</span><input type="date" value={terms.supplierDueDate} onChange={e => change('supplierDueDate', e.target.value)} /></label>
        </div>}
      <div className="purchase-actions"><button className="button button-primary button-small" disabled={busy}>Save details</button><button type="button" className="button button-quiet button-small" onClick={() => setEditing(false)}>Cancel</button></div>
    </form>}
    {side && <form className="purchase-review" onSubmit={event => save(event, false)}>
      <strong>{side === 'supplier' ? 'Record money paid to supplier' : 'Record money received from customer'}</strong>
      <label className="field"><span>Amount (₹)</span><input type="number" required min="0.01" step="0.01" max={entry.settlement[side].duePaise / 100} value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field"><span>Payment method</span><select value={method} onChange={e => setMethod(e.target.value)}>{Object.entries(methods).filter(([key]) => key !== 'credit').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="field"><span>Reference · optional</span><input maxLength={200} value={reference} onChange={e => setReference(e.target.value)} /></label>
      <p className="helper-text">Record only money already {side === 'supplier' ? 'paid' : 'received'}. This does not transfer funds.</p>
      <div className="purchase-actions"><button className="button button-primary button-small" disabled={busy}>Record payment</button><button type="button" className="button button-quiet button-small" onClick={() => setSide('')}>Cancel</button></div>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </details>;
}

function PurchaseRow({ entry, user, api, onChanged }) {
  const [action, setAction] = useState('');
  const [rack, setRack] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recordPaid, setRecordPaid] = useState(false);
  const [paidAmount, setPaidAmount] = useState('');
  const [paidMethod, setPaidMethod] = useState('cash');
  const [paidReference, setPaidReference] = useState('');
  const lines = entry.items?.length ? entry.items : null;
  const legacyCustomer = Boolean(entry.customer || entry.customerSaleTotal != null || entry.customerPayments?.length);
  const quantity = lines ? lines.reduce((sum, line) => sum + Number(line.quantity), 0) : entry.quantity;
  const review = async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await api('/purchases/' + encodeURIComponent(entry.id) + '/review', { method: 'POST', body: JSON.stringify({ action, rack, note,
      ...(action === 'confirm' && recordPaid ? { supplierPayment: { amount: Number(paidAmount), method: paidMethod, reference: paidReference } } : {}) }) }); onChanged(); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <article className="purchase-row">
    <div className="purchase-row-main">
      <div><strong>{lines && lines.length > 1 ? lines.length + ' products' : entry.brand + ' ' + entry.sku}</strong><small>{entry.number} · {entry.warehouse}</small></div>
      <div><strong>{money(entry.settlement.supplier.totalPaise / 100)}</strong><small>{quantity} {quantity === 1 ? 'unit' : 'units'}</small></div>
      <div><strong>{entry.delivery === 'store' ? 'Store receipt' : 'Direct delivery'}</strong><small>{entry.customer || entry.supplier || 'Store stock'}</small></div>
      <div><span className={'purchase-status ' + entry.status}>{labels[entry.status]}</span><small>{entry.createdByName} · {new Date(entry.createdAt).toLocaleDateString('en-IN')}</small></div>
      <div className="purchase-row-action">{user.role === 'Admin' && <AdminDeleteButton type="purchases" id={entry.id} label={entry.number} compact onDeleted={onChanged} />}</div>
    </div>
    <div className="purchase-row-disclosures">
    <details><summary>Entry details</summary><p>Supplier {entry.supplier || '—'} · Reference {entry.supplierReference || '—'}</p>
      {!lines && entry.name && <p>{entry.name}</p>}
      {entry.customerAddress && <p className="purchase-buyer-address">Buyer address · {entry.customerAddress}</p>}
      {lines?.map(line => <p key={line.sku}><b>{line.brand} {line.sku}</b> · Bought {line.quantity} · {money(line.unitCost)} / unit cost{legacyCustomer && line.customerQuantity > 0 && ' · Buyer ' + line.customerQuantity + ' · ' + money(line.customerUnitPrice) + ' / buyer unit'}</p>)}
      {entry.notes && <p>{entry.notes}</p>}{entry.reviewedByName && <p>Reviewed by {entry.reviewedByName} {entry.rack && '· ' + entry.rack} {entry.reviewNote && '· ' + entry.reviewNote}</p>}</details>
    <PurchasePayments entry={entry} api={api} onChanged={onChanged} />
    </div>
    {entry.status === 'pending' && ['Admin', 'Store Manager'].includes(user.role) && <div className="purchase-actions">
      <button className="button button-primary button-small" onClick={() => { setAction('confirm');
        setRecordPaid(Boolean(entry.supplierMethod && entry.supplierMethod !== 'credit' && entry.settlement.supplier.duePaise > 0));
        setPaidMethod(entry.supplierMethod && entry.supplierMethod !== 'credit' ? entry.supplierMethod : 'cash');
        setPaidAmount(String(entry.settlement.supplier.duePaise / 100)); setPaidReference(''); }}><Check size={14} /> {entry.delivery === 'store' ? 'Confirm receipt' : 'Confirm sent'}</button>
      <button className="button button-quiet button-small" onClick={() => setAction('reject')}>Reject</button></div>}
    {action && <form className="purchase-review" onSubmit={review}>
      <p>{action === 'reject' ? 'Reject this purchase entry?' : entry.delivery === 'store' ? 'Confirm the goods have arrived at the store. Stock will increase.' : lines ? 'Confirm allocated units were sent to the buyer and all remaining units arrived at the store.' : 'Confirm the goods were sent to the customer. Store stock will remain unchanged.'}</p>
      {action === 'confirm' && (entry.delivery === 'store' || lines?.some(line => line.quantity > line.customerQuantity)) && <label className="field"><span>Rack · optional</span><input maxLength={120} value={rack} onChange={e => setRack(e.target.value)} placeholder="Leave blank if unassigned" /></label>}
      {action === 'confirm' && <><label className="inline-check"><input type="checkbox" checked={recordPaid} onChange={e => setRecordPaid(e.target.checked)} /> Record supplier payment already made</label>
        {recordPaid && <><label className="field"><span>Amount paid (₹)</span><input type="number" required min="0.01" step="0.01" max={entry.settlement.supplier.duePaise / 100} value={paidAmount} onChange={e => setPaidAmount(e.target.value)} /></label>
          <label className="field"><span>Payment method</span><select value={paidMethod} onChange={e => setPaidMethod(e.target.value)}>{Object.entries(methods).filter(([key]) => key !== 'credit').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="field"><span>Payment reference · optional</span><input maxLength={200} value={paidReference} onChange={e => setPaidReference(e.target.value)} /></label></>}</>}
      <label className="field"><span>Review note · optional</span><input maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="purchase-actions"><button className="button button-primary button-small" disabled={busy}>{action === 'confirm' && recordPaid ? 'Confirm & record payment' : 'Confirm'}</button><button type="button" className="button button-quiet button-small" onClick={() => setAction('')}>Cancel</button></div>
    </form>}{error && <p className="form-error" role="alert">{error}</p>}
  </article>;
}

export function PurchasesPage({ user, api }) {
  const [creating, setCreating] = useState(false), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0), [data, setData] = useState({ items: [], pages: 1 });
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    api('/purchases?' + new URLSearchParams({ page: String(page), status })).then(result => { if (active) setData(result); })
      .catch(failure => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, page, status, revision]);
  const refresh = () => setRevision(n => n + 1);
  return <section className="purchases-page"><section className="page-heading"><div><h1>Purchase</h1><p>Manage supplier purchases and warehouse receipts.</p></div>
    <button className="button button-primary" onClick={() => setCreating(true)}><PackagePlus size={16} /> New purchase</button></section>
    {creating && <PurchaseForm user={user} api={api} onCancel={() => setCreating(false)} onSaved={() => { setCreating(false); setPage(1); setStatus(''); refresh(); }} />}
    <div className="purchase-filter"><label className="field"><span>Status</span><select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All entries</option>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><button className="button button-quiet" onClick={refresh}><RefreshCw size={15} /> Refresh</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="helper-text">Loading purchases…</p> : !data.items.length ? <div className="empty-state"><strong>No purchase entries</strong><span>Create a purchase to receive stock from a supplier.</span></div>
      : <div className="purchase-list"><div className="purchase-list-heading"><strong>Product / reference</strong><strong>Supplier total</strong><strong>Delivery / party</strong><strong>Status / recorded</strong><strong>Action</strong></div>
        {data.items.map(entry => <PurchaseRow key={entry.id + '-' + entry.status} entry={entry} user={user} api={api} onChanged={refresh} />)}</div>}
    <footer className="audit-pagination"><span>Page {page} of {data.pages}</span><div><button className="button button-quiet button-small" disabled={page <= 1 || loading} onClick={() => setPage(n => n - 1)}>Previous</button><button className="button button-quiet button-small" disabled={page >= data.pages || loading} onClick={() => setPage(n => n + 1)}>Next</button></div></footer>
  </section>;
}
