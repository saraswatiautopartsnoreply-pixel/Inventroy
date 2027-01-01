import { useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronDown, CircleAlert, IndianRupee, Link2, MessageCircle, QrCode, ReceiptText, Search, Users, Wallet } from 'lucide-react';
import { whatsappNumber } from '../shared/whatsapp-number.js';
import { UpiRequestModal } from './components/payments/UpiRequestModal.jsx';
import { AdminDeleteButton } from './components/admin/AdminDeleteButton.jsx';
import './credit-buyers.css';

const money = value => '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const date = value => value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const methods = { cash: 'Cash', card: 'Card', upi: 'UPI', bank_transfer: 'Bank transfer', razorpay: 'Razorpay link', upi_link: 'UPI payment link' };

function BuyerLimit({ group, api, canEdit, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async event => {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      await api('/credit-buyers/groups/' + encodeURIComponent(group.id) + '/limit', {
        method: 'PATCH', body: JSON.stringify({ creditLimit: value }),
      });
      setEditing(false); onChanged();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const limit = group.creditLimitPaise;
  return <div className="credit-limit-controls">
    <span>Credit limit <b>{limit == null ? 'No limit' : money(limit / 100)}</b></span>
    {limit != null && <span>Available <b>{money(Math.max(0, limit - group.usedPaise) / 100)}</b></span>}
    {canEdit && group.limitEditable && !editing && <button type="button" className="button button-quiet button-small"
      onClick={() => { setValue(limit == null ? '' : String(limit / 100)); setError(''); setEditing(true); }}>Set limit</button>}
    {canEdit && !group.limitEditable && <small>Edit individual limits in Accounts.</small>}
    {editing && <form className="credit-limit-form" onSubmit={save}>
      <label className="field"><span>Pay-later limit (₹)</span><input type="number" min="0" max="10000000000" step="0.01"
        placeholder="No limit" value={value} onChange={event => setValue(event.target.value)} /></label>
      <small>Blank means no limit. Zero blocks new pay-later sales.</small>
      <button className="button button-primary button-small" disabled={busy}>Save limit</button>
      <button type="button" className="button button-quiet button-small" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>}
  </div>;
}

function BuyerCard({ buyer, api, onChanged, admin }) {
  const [upiOpen, setUpiOpen] = useState(false);
  const [mode, setMode] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [dueDate, setDueDate] = useState(buyer.dueDate || '');
  const [phone, setPhone] = useState(buyer.customer?.phone || '');
  const [link, setLink] = useState(buyer.paymentLinkUrl || '');
  const [linkAmount, setLinkAmount] = useState(buyer.paymentLinkAmount || 0);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const update = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (mode === 'payment' && method === 'upi_link') {
        setUpiOpen({ amount: Number(amount) }); setMode(''); return;
      }
      if (mode === 'payment' && method === 'razorpay') {
        const result = await api('/orders/' + encodeURIComponent(buyer.id) + '/payment-link', {
          method: 'POST', body: JSON.stringify({ amount: Number(amount) }),
        });
        if (!result.paymentLink?.url) throw new Error('The payment link could not be retrieved.');
        setLink(result.paymentLink.url); setLinkAmount(result.paymentLink.amountPaise / 100);
        setMode(''); setAmount(''); onChanged();
        return;
      }
      await api('/credit-buyers/' + encodeURIComponent(buyer.id) + (mode === 'payment' ? '/payments' : mode === 'phone' ? '/phone' : '/due-date'), {
        method: mode === 'payment' ? 'POST' : 'PATCH',
        body: JSON.stringify(mode === 'payment' ? { amount: Number(amount), method, reference } : mode === 'phone' ? { phone } : { dueDate }),
      });
      setMode(''); setAmount(''); setReference(''); onChanged();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const openUpi = async () => {
    if (!buyer.pendingUpiRequest) { setUpiOpen({}); return; }
    setBusy(true); setError('');
    try {
      const result = await api('/upi-requests?orderId=' + encodeURIComponent(buyer.id));
      if (!result.items?.[0]) throw new Error('Pending UPI request not found. Refresh and try again.');
      setUpiOpen({ request: result.items[0] });
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    catch { setMode('link'); setError(''); }
  };
  const verifyLink = async () => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api('/orders/' + encodeURIComponent(buyer.id) + '/payment-link/verify', { method: 'POST' });
      if (result.applied || ['paid', 'cancelled', 'expired'].includes(result.status)) onChanged();
      else setNotice('Razorpay status: ' + (result.status || 'unknown') + '. No new payment was applied.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const pending = ['pending_approval', 'rejected', 'cancelled'].includes(buyer.status);
  const outstanding = buyer.balanceDue > 0 && !pending;
  const number = whatsappNumber(buyer.customer?.phone);
  const message = 'Hello ' + (buyer.customer?.name || 'there') + ', a payment of ' + money(link && linkAmount ? linkAmount : buyer.balanceDue)
    + ' is outstanding for order ' + buyer.orderNumber + '.' + (buyer.dueDate ? ' Due date: ' + buyer.dueDate + '.' : '')
    + (link ? ' Pay securely here: ' + link : ' Please let us know when payment is arranged.') + ' — Saraswati Auto Parts';
  const whatsappUrl = number ? 'https://wa.me/' + number + '?text=' + encodeURIComponent(message) : '';
  const openMode = value => { setError(''); setCopied(false); setMode(mode === value ? '' : value); };
  return <article className="credit-buyer-card">
    <div className="credit-identity"><strong>{buyer.orderNumber}</strong><small>{buyer.warehouse}</small>
      {buyer.items?.map((item, index) => <small key={item.sku + index}>{item.name || item.sku} · {item.sku} × {item.quantity}</small>)}</div>
    <div className="credit-dates"><span><i>Sold</i> {date(buyer.createdAt)}</span><span><i>Due</i> {buyer.dueDate || 'Not set'}</span></div>
    <div className="credit-balance"><strong>{money(buyer.balanceDue)}</strong><small>of {money(buyer.total)}</small>
      <span className={'credit-badge ' + (buyer.overdue ? 'overdue' : buyer.paymentStatus)}>{pending ? 'Pending approval' : buyer.overdue ? 'Overdue' : buyer.paymentStatus === 'partial' ? 'Part paid' : buyer.paymentStatus === 'paid' ? 'Paid' : 'Unpaid'}</span></div>
    <div className="credit-actions">
      {outstanding && !buyer.paymentLinkActive && !buyer.pendingUpiRequest && !link && <button className="button button-primary button-small" type="button" onClick={() => { openMode('payment'); setMethod('cash'); setAmount(String(buyer.balanceDue)); }}><Wallet size={14} /> Record</button>}
      {outstanding && (link ? <button className="button button-quiet button-small" type="button" onClick={copyLink}>{copied ? <Check size={14} /> : <Link2 size={14} />}{copied ? 'Copied' : 'Copy link'}</button>
        : !buyer.paymentLinkActive && !buyer.pendingUpiRequest && <button className="button button-quiet button-small" type="button" disabled={busy} onClick={() => { openMode('payment'); setMethod('razorpay'); setAmount(String(buyer.balanceDue)); }}><Link2 size={14} /> Razorpay link</button>)}
      {outstanding && !buyer.paymentLinkActive && !link && <button className="button button-quiet button-small" type="button" disabled={busy} onClick={openUpi}><QrCode size={14} /> {buyer.pendingUpiRequest ? 'View UPI link' : 'UPI payment link'}</button>}
      {outstanding && (whatsappUrl ? <a className="button button-quiet button-small credit-whatsapp" href={whatsappUrl} target="_blank" rel="noopener noreferrer"><MessageCircle size={14} /> WhatsApp</a>
        : <button className="button button-quiet button-small credit-whatsapp" type="button" onClick={() => openMode('phone')}><MessageCircle size={14} /> Add phone</button>)}
      {outstanding && <button className="button button-quiet button-small" type="button" onClick={() => { openMode('date'); setDueDate(buyer.dueDate || ''); }}><CalendarDays size={14} /> Due date</button>}
      {outstanding && buyer.paymentLinkActive && <button className="button button-quiet button-small" type="button" disabled={busy} onClick={verifyLink}>{busy ? 'Verifying…' : 'Verify with Razorpay'}</button>}
      {admin && <AdminDeleteButton type="sales" id={buyer.id} onDeleted={onChanged} />}
    </div>
    {error && <p className="form-error credit-row-error" role="alert">{error}</p>}
    {notice && <p className="credit-sharing-note credit-row-form" role="status">{notice}</p>}
    {outstanding && buyer.paymentLinkActive && <p className="credit-sharing-note credit-row-form">Razorpay link for {money(buyer.paymentLinkAmount)}. Balance updates after Razorpay verifies payment.</p>}
    {mode === 'link' && <label className="field credit-row-form"><span>Payment link</span><input readOnly value={link} onFocus={e => e.target.select()} /></label>}
    {mode && mode !== 'link' && <form className="credit-entry-form" onSubmit={update}>
      {mode === 'payment' ? <>
        <label className="field"><span>{['razorpay', 'upi_link'].includes(method) ? 'Amount to request (₹)' : 'Amount received (₹)'}</span><input type="number" min="0.01" max={buyer.balanceDue} step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="field"><span>Payment method</span><select value={method} onChange={e => setMethod(e.target.value)}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {method === 'upi_link' ? <p className="credit-sharing-note">Creates a UPI QR and link for this amount. The balance changes only after bank credit is confirmed.</p> : method === 'razorpay' ? <p className="credit-sharing-note">Creates a link for this amount. The balance stays unchanged until Razorpay confirms payment.</p>
          : <label className="field"><span>Reference <small>Optional</small></span><input maxLength={200} value={reference} onChange={e => setReference(e.target.value)} placeholder="Transaction or receipt number" /></label>}
      </> : mode === 'phone' ? <label className="field"><span>WhatsApp phone</span><input type="tel" required value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91 or 10-digit mobile" /></label>
        : <label className="field"><span>Payment due date</span><input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></label>}
      <div className="credit-actions"><button className="button button-primary button-small" disabled={busy}>{busy ? 'Saving…' : mode === 'payment' && method === 'razorpay' ? 'Create Razorpay link' : mode === 'payment' && method === 'upi_link' ? 'Create UPI link' : 'Save'}</button><button type="button" className="button button-quiet button-small" disabled={busy} onClick={() => setMode('')}>Cancel</button></div>
    </form>}
    <details className="credit-extra"><summary><ChevronDown size={14} /> <ReceiptText size={14} /> Sale details</summary>
      <div><p>Invoice {buyer.invoiceNumber || '—'} · Received {money(buyer.amountPaid)}</p>
        {buyer.customer?.address && <p>{buyer.customer.address}</p>}{buyer.customer?.gstin && <p>GSTIN {buyer.customer.gstin}</p>}
        {buyer.items?.map((item, index) => <p key={item.sku + index}>{item.name || item.sku} · {item.sku} · {item.quantity} {item.unit || 'PCS'}</p>)}
        {buyer.payments?.map((payment, i) => <p key={payment._id || i}>{date(payment.receivedAt)} · {money(payment.amount)} · {methods[payment.method] || payment.method} · {payment.receivedByName || 'Staff'}{payment.reference ? ' · ' + payment.reference : ''}</p>)}
        {outstanding && <button className="text-button" type="button" onClick={() => openMode('phone')}>Edit WhatsApp number</button>}
      </div>
    </details>
    {upiOpen && <UpiRequestModal api={api} buyer={buyer} initialAmount={upiOpen.amount} request={upiOpen.request} onClose={() => setUpiOpen(false)} onChanged={onChanged} />}
  </article>;
}

export function CreditBuyersPage({ api, user }) {
  const [filter, setFilter] = useState('outstanding');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState({ items: [], summary: {}, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true); setError('');
      const params = new URLSearchParams({ filter, q: query.trim(), page: String(page) });
      api('/credit-buyers/groups?' + params).then(result => { if (active) setData(result); })
        .catch(failure => { if (active) setError(failure.message); })
        .finally(() => { if (active) setLoading(false); });
    }, query ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, filter, query, page, revision]);
  return <section className="credit-buyers-page">
    <section className="page-heading"><div><div className="credit-eyebrow"><Wallet size={15} /> Receivables</div><h1>Credit Buyer</h1><p>Track pay-later sales, due dates and payments received.</p></div>
      <button className="button button-quiet" type="button" onClick={() => setRevision(n => n + 1)} disabled={loading}>Refresh</button></section>
    <div className="credit-summary" aria-label="Credit sales summary">{[
      ['Matching sales', data.summary.count || 0, ReceiptText], ['Sale total', money(data.summary.total), IndianRupee],
      ['Received', money(data.summary.paid), Check], ['Outstanding', money(data.summary.due), Wallet],
      ['Overdue sales', data.summary.overdue || 0, CircleAlert],
    ].map(([label, value, Icon]) => <div className="credit-metric" key={label}><span className="credit-metric-icon"><Icon size={18} /></span><div><span>{label}</span><strong>{value}</strong></div></div>)}</div>
    <div className="credit-filter-bar"><label className="sales-history-search"><Search size={16} /><input aria-label="Search credit buyers" placeholder="Search buyer, phone or order" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} /></label>
      <label className="field"><span>Show</span><select aria-label="Filter credit sales" value={filter} onChange={e => { setFilter(e.target.value); setPage(1); }}>
        <option value="outstanding">Outstanding</option><option value="overdue">Overdue</option><option value="paid">Paid</option><option value="all">All credit sales</option>
      </select></label>{(query || filter !== 'outstanding') && <button type="button" className="credit-reset" onClick={() => { setQuery(''); setFilter('outstanding'); setPage(1); }}>Reset</button>}</div>
    <div className="credit-register-title"><Users size={16} /><h2>Buyer register</h2></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="helper-text">Loading credit buyers…</p> : !data.items.length && !error ? <div className="empty-state"><strong>No matching credit sales</strong><span>Select Credit / pay later when selling to add a buyer here.</span></div>
      : <div className="credit-groups">{data.items.map(group => <section className="credit-group" key={group.id + '-' + revision}>
        <header className="credit-group-header"><div><strong>{group.name}</strong><small>{group.phoneEnding ? `Phone ending ${group.phoneEnding} · ` : ''}{group.orders.length} credit sale{group.orders.length === 1 ? '' : 's'}</small></div>
          <div><small>Combined outstanding{group.pending ? ` · ${group.pending} awaiting approval` : ''}</small><b>{money(group.due)}</b></div></header>
        <BuyerLimit group={group} api={api} canEdit={['Admin', 'Store Manager'].includes(user?.role)} onChanged={() => setRevision(n => n + 1)} />
        <div className="credit-buyer-list">{group.orders.map(buyer => <BuyerCard key={buyer.id} buyer={buyer} api={api} admin={user?.role === 'Admin'} onChanged={() => setRevision(n => n + 1)} />)}</div>
      </section>)}</div>}
    <p className="credit-sharing-note">WhatsApp opens a prepared message to the buyer. Review and send it in WhatsApp.</p>
    <footer className="audit-pagination"><span>Page {page} of {data.pages || 1}</span><div>
      <button className="button button-quiet button-small" disabled={page <= 1 || loading} onClick={() => setPage(p => p - 1)}>Previous</button>
      <button className="button button-quiet button-small" disabled={page >= (data.pages || 1) || loading} onClick={() => setPage(p => p + 1)}>Next</button>
    </div></footer>
  </section>;
}
