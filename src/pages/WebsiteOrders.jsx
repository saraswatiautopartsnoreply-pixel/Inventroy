import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Shield, ClipboardList, MessageCircle } from 'lucide-react';
import { warehouses } from '../data.js';
import { fmt } from '../utils/app-constants.js';
import { api } from '../services/api.js';
import { STATUS_LABELS } from './Orders.jsx';
import { getWhatsAppNumber } from '../components/website/WhatsAppMessageModal.jsx';

export function WebsiteOrdersPage({ orders, busy, connected, onImport, onAssign, onWhatsApp }) {
  const [filter, setFilter] = useState('processing');
  const processingOrders = orders.filter((order) => (order.wooCommerceStatus || 'processing') === 'processing');
  const cancelledOrders = orders.filter((order) => order.wooCommerceStatus === 'cancelled');
  const visibleOrders = filter === 'cancelled' ? cancelledOrders : filter === 'all' ? orders : processingOrders;
  const pending = processingOrders.filter((order) => order.status === 'ready_to_pack' && !order.assignedTo);
  const lines = pending.reduce((total, order) => total + order.items.reduce((sum, item) => sum + item.quantity, 0), 0);
  const value = pending.reduce((total, order) => total + order.total, 0);
  return <div className="website-orders-page">
    <section className="page-heading"><div><h1>Website Orders</h1><p>Process incoming orders and follow up on cancellations from WooCommerce.</p></div><div className="website-import-actions"><button className="button button-primary" disabled={busy || !connected} onClick={() => onImport('processing')}><Activity size={15} /> {busy ? 'Importing...' : 'Import processing'}</button><button className="button button-quiet" disabled={busy || !connected} onClick={() => onImport('cancelled')}><MessageCircle size={15} /> {busy ? 'Importing...' : 'Import cancelled'}</button></div></section>
    <div className="summary-strip website-order-summary"><div><span>Processing to assign</span><strong>{pending.length}</strong></div><div><span>Items to pack</span><strong>{lines}</strong></div><div><span>Processing value</span><strong>{fmt(value)}</strong></div><div><span>Cancelled follow-ups</span><strong>{cancelledOrders.length}</strong></div></div>
    <section className="website-orders-panel"><header><div><h2>{filter === 'cancelled' ? 'Cancelled orders · customer follow-up' : filter === 'all' ? 'All website orders' : 'Processing orders · packing queue'}</h2><p>Imports only read WooCommerce. Contact links open WhatsApp with a message draft for your team to review.</p></div><span className="website-pending-count">{filter === 'cancelled' ? `${cancelledOrders.length} to contact` : `${pending.length} to assign`}</span></header>
      <nav className="website-order-tabs" aria-label="Website order status filters"><button className={filter === 'processing' ? 'active' : ''} onClick={() => setFilter('processing')}>Processing <b>{processingOrders.length}</b></button><button className={filter === 'cancelled' ? 'active' : ''} onClick={() => setFilter('cancelled')}>Cancelled <b>{cancelledOrders.length}</b></button><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All <b>{orders.length}</b></button></nav>
      <div className="website-orders-table-wrap"><table className="website-orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Products</th><th>Total</th><th>Received</th><th>Warehouse</th><th>Packer</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleOrders.map((order) => <WebsiteOrderRow key={order.id} order={order} busy={busy} onAssign={onAssign} onWhatsApp={onWhatsApp} />)}{!visibleOrders.length && <tr><td colSpan="9"><div className="empty-state"><ClipboardList size={24} /><strong>{filter === 'cancelled' ? 'No cancelled orders imported' : 'No website orders here yet'}</strong><span>{filter === 'cancelled' ? 'Import cancelled orders to give sales a list to follow up with.' : 'Import Processing orders from WooCommerce. They will appear here for warehouse and packer assignment.'}</span><button className="button button-primary" disabled={busy || !connected} onClick={() => onImport(filter === 'cancelled' ? 'cancelled' : 'processing')}>{filter === 'cancelled' ? 'Import cancelled orders' : 'Import processing orders'}</button></div></td></tr>}</tbody></table></div>
    </section>
    <div className="integration-note"><Shield size={16} /><p>Processing orders can be assigned to a warehouse packer. Cancelled orders stay out of the packing queue; sales can open WhatsApp and review a personalized follow-up before sending.</p></div>
  </div>;
}

function WebsiteOrderRow({ order, busy, onAssign, onWhatsApp }) {
  const [warehouse, setWarehouse] = useState(order.warehouse || 'KG');
  const [packers, setPackers] = useState([]);
  const [packerId, setPackerId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const websiteStatus = order.wooCommerceStatus || 'processing';
  const canAssign = websiteStatus === 'processing' && order.status === 'ready_to_pack' && !order.assignedTo;
  useEffect(() => {
    if (!canAssign) { setLoading(false); return undefined; }
    let active = true;
    setLoading(true); setError(''); setPackerId('');
    api(`/users/packers?warehouse=${encodeURIComponent(warehouse)}`)
      .then((result) => { if (active) { setPackers(result.items); setPackerId(result.items[0]?.id || ''); } })
      .catch((failure) => { if (active) { setPackers([]); setError(failure.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [warehouse, canAssign]);
  return <tr>
    <td><strong>{order.orderNumber}</strong><small>{order.invoiceNumber} · Website</small></td>
    <td><strong>{order.customer.name}</strong><small>{order.customer.phone || order.customer.email || 'Website customer'}</small></td>
    <td>{order.items.map((item, index) => <span className="website-order-item" key={`${item.sku}-${index}`}><strong>{item.name}</strong><small>{item.sku} × {item.quantity} {item.unit || 'PCS'}</small></span>)}</td>
    <td className="order-total">{fmt(order.total)}</td>
    <td>{new Date(order.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
    <td>{canAssign ? <select className="website-assign-select" aria-label={`Fulfilment warehouse for ${order.orderNumber}`} value={warehouse} disabled={busy} onChange={(event) => setWarehouse(event.target.value)}>{warehouses.map((item) => <option value={item.code} key={item.code}>{item.code} - {item.name}</option>)}</select> : <><strong>{order.warehouse}</strong><small>Fulfilment warehouse</small></>}</td>
    <td>{canAssign ? <>{loading ? <span className="website-muted">Loading packers...</span> : <select className="website-assign-select" aria-label={`Packer for ${order.orderNumber}`} value={packerId} disabled={busy || !packers.length} onChange={(event) => setPackerId(event.target.value)}><option value="">Choose packer</option>{packers.map((packer) => <option value={packer.id} key={packer.id}>{packer.name} · {packer.id}</option>)}</select>}{error && <small className="form-error">{error}</small>}{!loading && !error && !packers.length && <small className="form-error">No approved packer at {warehouse}.</small>}</> : <strong>{order.assignedName || 'Unassigned'}</strong>}</td>
    <td>{websiteStatus === 'cancelled' ? <span className="order-status status-cancelled">Cancelled on website</span> : <span className={`order-status status-${order.status}`}>{STATUS_LABELS[order.status] || order.status}</span>}</td>
    <td><div className="website-order-row-actions"><button className="button button-quiet button-small website-whatsapp-button" disabled={!getWhatsAppNumber(order.customer.phone)} onClick={() => onWhatsApp(order, websiteStatus)} title={getWhatsAppNumber(order.customer.phone) ? 'Review a WhatsApp message for this customer' : 'A valid phone number is required'}><MessageCircle size={13} /> WhatsApp</button>{canAssign && <button className="button button-primary button-small" disabled={busy || loading || !packerId} onClick={() => onAssign(order.id, warehouse, packerId)}>Assign <ArrowRight size={13} /></button>}{!canAssign && websiteStatus === 'processing' && <span className="website-muted">{order.assignedName || '—'}</span>}</div></td>
  </tr>;
}
