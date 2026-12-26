import { useState } from 'react';
import { ArrowDownUp, ArrowRight, Check, Link2 } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';

export function PaymentLinksPage({ user, links, loading, saving, razorpay, onCreate, onRefresh }) {
  const [form, setForm] = useState({ amount: '', description: '', customerName: '', phone: '', email: '', referenceId: '', expiresAt: '', warehouse: user?.warehouse || '' });
  const [created, setCreated] = useState(null);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const update = (key, value) => setForm((old) => ({ ...old, [key]: value }));
  const create = async (event) => {
    event.preventDefault(); setError('');
    try {
      const paymentLink = await onCreate({ amount: Number(form.amount), warehouse: form.warehouse, description: form.description, referenceId: form.referenceId, expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : '', customer: { name: form.customerName, phone: form.phone, email: form.email } });
      setCreated(paymentLink);
      setForm({ amount: '', description: '', customerName: '', phone: '', email: '', referenceId: '', expiresAt: '', warehouse: user?.warehouse || '' });
    } catch (failure) { setError(failure.message); }
  };
  const copy = async (item) => {
    try { await navigator.clipboard.writeText(item.url); setCopiedId(item.id); }
    catch { window.prompt('Copy this Razorpay payment link:', item.url); }
  };
  const shareUrl = (item) => `https://wa.me/${String(item.customer?.phone || '').replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hello ${item.customer?.name || 'there'}, here is your payment link for ${item.description}: ${item.url}`)}`;
  return <>
    <section className="page-heading"><div><h1>Payment Links</h1><p>Create a custom Razorpay link for any amount. These links are independent of inventory orders.</p></div><span className={`connection-state ${razorpay.configured ? 'connected' : 'not-connected'}`}><i />{razorpay.configured ? `Razorpay · ${razorpay.mode} mode` : 'Razorpay not configured'}</span></section>
    {!razorpay.configured && <div className="integration-note"><p>Configure <code>RAZORPAY_KEY_ID</code> and <code>RAZORPAY_KEY_SECRET</code> in the server <code>.env</code> file, then restart the server. Store Managers can create links when Razorpay is configured.</p></div>}
    <div className="custom-payment-layout">
      <form className="custom-payment-form" onSubmit={create}>
        <header><div><h2>Create custom link</h2><p>Collect payment without creating a stock sale or changing inventory.</p></div><span className="payment-link-mark"><Link2 size={18} /></span></header>
        <div className="custom-payment-fields">
          <label className="field"><span>Amount (₹)</span><input type="number" min="0.01" step="0.01" required value={form.amount} onChange={(event) => update('amount', event.target.value)} placeholder="0.00" /></label>
          <label className="field custom-field-wide"><span>Description</span><input required maxLength={255} value={form.description} onChange={(event) => update('description', event.target.value)} placeholder="What is this payment for?" /></label>
          <label className="field"><span>Customer name</span><input value={form.customerName} onChange={(event) => update('customerName', event.target.value)} placeholder="Optional" maxLength={100} /></label>
          <label className="field"><span>Phone</span><input type="tel" value={form.phone} onChange={(event) => update('phone', event.target.value)} placeholder="Optional · WhatsApp sharing" maxLength={40} /></label>
          <label className="field"><span>Email</span><input type="email" value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="Optional" maxLength={150} /></label>
          <label className="field"><span>Reference ID</span><input value={form.referenceId} onChange={(event) => update('referenceId', event.target.value)} placeholder="Generated automatically if blank" maxLength={40} pattern="[A-Za-z0-9_-]*" /></label>
          <label className="field"><span>Expiry date <small>Optional · maximum six months</small></span><input type="date" min={new Date().toISOString().slice(0, 10)} value={form.expiresAt} onChange={(event) => update('expiresAt', event.target.value)} /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer><span className="helper-text">Razorpay collects the payment. Inventory is not affected.</span><button className="button button-primary" disabled={!razorpay.configured || saving}>{saving ? 'Creating link…' : 'Create payment link'} <ArrowRight size={15} /></button></footer>
      </form>
      {created && <section className="created-payment-link"><div><span className="created-link-icon"><Check size={16} /></span><div><strong>Payment link ready</strong><small>{created.referenceId} · {fmt(Number(created.amountPaise || 0) / 100)}</small></div></div><a href={created.url} target="_blank" rel="noreferrer">{created.url}</a><div className="payment-link-actions"><button className="button button-quiet button-small" onClick={() => copy(created)}><Link2 size={14} />{copiedId === created.id ? 'Copied' : 'Copy link'}</button><a className="button button-primary button-small" href={created.url} target="_blank" rel="noreferrer">Open link <ArrowRight size={14} /></a>{created.customer?.phone && <a className="button button-quiet button-small" href={shareUrl(created)} target="_blank" rel="noreferrer">Share on WhatsApp</a>}</div></section>}
    </div>
    <section className="payment-link-history"><header><div><h2>Recent custom links</h2><p>Link status and failed attempts update from verified Razorpay webhooks.</p></div><div className="payment-history-tools"><strong>{links.length}</strong><button className="button button-quiet button-small" onClick={onRefresh} disabled={loading}><ArrowDownUp size={13} /> Refresh</button></div></header>
      <div className="payment-webhook-help">In Razorpay, set the webhook URL to <code>https://your-domain/api/webhooks/razorpay</code>, use the same secret as <code>RAZORPAY_WEBHOOK_SECRET</code> in the server <code>.env</code>, and subscribe to <code>payment_link.paid</code>, <code>payment_link.partially_paid</code>, <code>payment_link.cancelled</code>, <code>payment_link.expired</code>, and <code>payment.failed</code>.</div>
      {loading ? <div className="dashboard-empty">Loading payment links…</div> : !links.length ? <div className="dashboard-empty">No custom payment links yet.</div> : <div className="payment-link-list">{links.map((item) => <article key={item.id}><div className="payment-link-list-main"><strong>{item.description}</strong><small>{item.customer?.name || 'Customer not specified'} · Ref {item.referenceId}</small><small>{new Date(item.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · Created by {item.createdByName || 'Team member'}</small></div><div className="payment-link-list-amount"><strong>{fmt(Number(item.amountPaise || 0) / 100)}</strong><div className="payment-link-statuses"><span className={`payment-state payment-${item.status || 'created'}`}>{paymentLinkStatusLabel(item.status)}</span>{item.lastFailureAt && ['created', 'issued', 'partially_paid'].includes(item.status) && <span className="payment-state payment-failed" title={item.lastFailureReason || 'Customer payment attempt failed'}>Payment attempt failed</span>}</div>{item.failedAttempts > 0 && <small className="payment-failure-detail">{item.failedAttempts} failed attempt{item.failedAttempts === 1 ? '' : 's'}{item.lastFailureReason ? ` · ${item.lastFailureReason}` : ''}</small>}</div><div className="payment-link-row-actions"><button className="text-button invoice-action" onClick={() => copy(item)}>{copiedId === item.id ? 'Copied' : 'Copy link'}</button><a className="text-button invoice-action" href={item.url} target="_blank" rel="noreferrer">Open</a>{item.customer?.phone && <a className="text-button invoice-action" href={shareUrl(item)} target="_blank" rel="noreferrer">WhatsApp</a>}</div></article>)}</div>}
    </section>
  </>;
}

export function paymentLinkStatusLabel(status) {
  return ({ created: 'Unpaid · active', issued: 'Unpaid · active', partially_paid: 'Partially paid', paid: 'Paid', cancelled: 'Cancelled', expired: 'Expired', failed: 'Failed' })[status] || String(status || 'created').replaceAll('_', ' ');
}
