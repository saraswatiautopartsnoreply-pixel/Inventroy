import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { fmt } from '../../utils/app-constants.js';
import { Modal } from '../Modal.jsx';

export function getWhatsAppNumber(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : '';
}

export function defaultWhatsAppMessage(order, kind) {
  const firstName = String(order.customer?.name || 'there').trim().split(/\s+/)[0] || 'there';
  const itemDetails = order.items.map((item) => `• ${item.name} (${item.sku}) × ${item.quantity} ${item.unit || 'PCS'}`).join('\n');
  if (kind === 'cancelled') return `Hello ${firstName}, we noticed that your website order ${order.orderNumber} for the following item(s) was cancelled:\n${itemDetails}\nAre you still looking for this item? If you need help or would like to place the order again, please reply here. — Saraswati Auto Parts`;
  return `Hello ${firstName}, we received your order ${order.orderNumber}:\n${itemDetails}\nOrder total: ${fmt(order.total)}. We hope everything is in order. If you have any questions, suggestions, or special instructions, please reply here and our team will be happy to help. — Saraswati Auto Parts`;
}

export function WhatsAppMessageModal({ order, kind, onClose }) {
  const [message, setMessage] = useState(() => defaultWhatsAppMessage(order, kind));
  const phone = getWhatsAppNumber(order.customer?.phone);
  const href = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : '';
  return <Modal title={`WhatsApp customer · ${order.orderNumber}`} onClose={onClose} wide>
    <div className="whatsapp-compose">
      <div className="whatsapp-customer"><MessageCircle size={17} /><div><strong>{order.customer?.name || 'Website customer'}</strong><span>{order.customer?.phone || 'No phone number provided on the order'}</span></div><span className={`order-status ${kind === 'cancelled' ? 'status-cancelled' : 'status-ready_to_pack'}`}>{kind === 'cancelled' ? 'Cancelled order' : 'Processing order'}</span></div>
      <label className="field"><span>Message draft <small>Edit before opening WhatsApp</small></span><textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={8} /></label>
      <p className="whatsapp-note">This opens WhatsApp with the customer number and your draft. Your team reviews and sends the message in WhatsApp; nothing is sent automatically.</p>
    </div>
    <footer className="modal-actions whatsapp-modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>{phone && message.trim() ? <a className="button button-primary whatsapp-open-link" href={href} target="_blank" rel="noreferrer" onClick={onClose}><MessageCircle size={15} /> Open WhatsApp</a> : <button type="button" className="button button-primary" disabled><MessageCircle size={15} /> {phone ? 'Write a message' : 'Phone required'}</button>}</footer>
  </Modal>;
}
