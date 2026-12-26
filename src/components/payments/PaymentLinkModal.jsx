import { useState } from 'react';
import { ArrowRight, Link2 } from 'lucide-react';
import { fmt } from '../../utils/app-constants.js';
import { Modal } from '../Modal.jsx';

export function PaymentLinkModal({ data, onClose }) {
  const [copied, setCopied] = useState(false);
  const { order, paymentLink } = data;
  const message = `Hello ${order.customer.name}, please use this secure Razorpay link to pay ${fmt(Number(paymentLink.amountPaise || 0) / 100)} for order ${order.orderNumber}: ${paymentLink.url}`;
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(paymentLink.url); setCopied(true); }
    catch { window.prompt('Copy this Razorpay payment link:', paymentLink.url); }
  };
  return <Modal title="Razorpay payment link" onClose={onClose}>
    <div className="payment-link-panel"><p>Share this secure link with <strong>{order.customer.name}</strong> to collect the outstanding balance for <strong>{order.orderNumber}</strong>.</p><div className="payment-link-amount"><span>Amount requested</span><strong>{fmt(Number(paymentLink.amountPaise || 0) / 100)}</strong></div><label className="field"><span>Payment URL</span><input readOnly value={paymentLink.url} onFocus={(event) => event.target.select()} /></label><div className="payment-link-actions"><button className="button button-quiet" onClick={copyLink}><Link2 size={15} />{copied ? 'Copied' : 'Copy link'}</button><a className="button button-primary" href={paymentLink.url} target="_blank" rel="noreferrer">Open link <ArrowRight size={15} /></a>{order.customer.phone && <a className="button button-quiet" href={`https://wa.me/${order.customer.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>}</div><small className="helper-text">Payment status updates in this system after the Razorpay webhook is configured.</small></div>
  </Modal>;
}
