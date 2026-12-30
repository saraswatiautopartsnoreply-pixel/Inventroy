import { useState } from 'react';
import { Check, ChevronDown, ClipboardList, MoreHorizontal } from 'lucide-react';
import { AdminDeleteButton } from '../admin/AdminDeleteButton.jsx';
import { fmt } from '../../utils/app-constants.js';
import { paymentLinkStatusLabel } from '../../pages/PaymentLinks.jsx';

const itemLabels = { pending: 'Waiting review', approved: 'Approved', rejected: 'Rejected' };

function ItemLine({ item }) {
  return <span className="order-item-line"><strong>{item.sku}</strong><span>× {item.quantity}</span>
    {item.approvalStatus && item.approvalStatus !== 'approved' && <em className={`cart-item-${item.approvalStatus}`}>{itemLabels[item.approvalStatus]}</em>}
  </span>;
}

function OrderItems({ order }) {
  const items = order.items || [];
  const backordered = items.filter(item => item.backorderedQuantity > 0);
  const unreserved = order.source === 'woocommerce' ? items.filter(item => !item.allocations?.length) : [];
  return <div className="order-item-list">
    {items.slice(0, 2).map((item, index) => <ItemLine key={index} item={item} />)}
    {items.length > 2 && <details className="order-item-details"><summary>+{items.length - 2} more items</summary>
      {items.slice(2).map((item, index) => <ItemLine key={index} item={item} />)}
    </details>}
    {(backordered.length > 0 || unreserved.length > 0) && <details className="order-stock-details">
      <summary>{backordered.length > 0 ? 'Backorder' : 'Stock not reserved'}</summary>
      {backordered.length > 0 && <small>Backordered: {backordered.map(item => `${item.sku} × ${item.backorderedQuantity}`).join(', ')}</small>}
      {unreserved.length > 0 && <small>Not reserved: {unreserved.map(item => item.sku).join(', ')}</small>}
    </details>}
  </div>;
}

function ReviewOrder({ order, renderApproval }) {
  const [open, setOpen] = useState(false);
  return <details className="order-review" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Review items <ChevronDown size={14} /></summary>
    {open && renderApproval(order)}
  </details>;
}

export function OrdersTable({ orders, packingOnly, user, canReview, canPaymentLink, labels, nextStatus,
  onAccept, onStatus, onInvoice, onPaymentLink, onPhotos, renderApproval }) {
  return <section className="orders-table-wrap" aria-label="Order register">
    <div className="orders-register-heading"><div><strong>Order register</strong><span>Order details and fulfillment</span></div>
      <span className="orders-register-count">{orders.length} on this page</span></div>
    <table className="orders-table"><thead><tr><th>Order / date</th><th>Customer</th><th>Items</th><th>Payment</th><th>Fulfillment</th><th>Actions</th></tr></thead>
      <tbody>{orders.map(order => {
        const transition = nextStatus[order.status];
        const assigned = !user || !order.assignedTo || order.assignedTo === user.id || canReview;
        const canAdvance = Boolean(transition && assigned && (canReview || (user?.role === 'Packer' && order.assignedTo === user.id && order.warehouse === user.warehouse && ['accepted', 'packing', 'packed'].includes(order.status))));
        const invoice = !['pending_approval', 'rejected'].includes(order.status) && onInvoice;
        const payLink = canPaymentLink && Number(order.balanceDue || 0) > 0 && !['cancelled', 'rejected'].includes(order.status);
        const cancel = canReview && ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status);
        const hasMore = payLink || onPhotos || user?.role === 'Admin' || cancel;
        return <tr key={order.id}>
          <td data-label="Order"><strong className="order-reference">{order.orderNumber}</strong>
            <small>{order.invoiceNumber}{order.source === 'woocommerce' && <em className="order-source">Website</em>}</small>
            <small>{order.warehouse} · {new Date(order.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</small></td>
          <td data-label="Customer"><strong>{order.customer?.name || 'In-store sale'}</strong>
            <small>{order.createdByName ? `By ${order.createdByName}` : order.customer?.phone || order.customer?.email || 'In-store sale'}</small></td>
          <td data-label="Items"><OrderItems order={order} /></td>
          <td data-label="Payment" className="order-total"><strong>{fmt(order.total)}</strong>
            <span className={`payment-state payment-${order.paymentStatus || 'unpaid'}`}>{order.paymentStatus || 'unpaid'}</span>
            <small>{order.paymentMethod?.replaceAll('_', ' ')}</small>
            {order.paymentLink?.id && <small className={`payment-link-inline payment-${order.paymentLink.status || 'created'}`}>{paymentLinkStatusLabel(order.paymentLink.status)}</small>}
            {order.paymentLink?.lastFailureAt && ['created', 'issued', 'partially_paid'].includes(order.paymentLink.status) && <small className="payment-order-failure" title={order.paymentLink.lastFailureReason || 'Customer payment attempt failed'}>Payment attempt failed</small>}</td>
          <td data-label="Fulfillment"><span className={`order-status status-${order.status}`}>{labels[order.status] || order.status}</span>
            {order.assignedName && <small>With {order.assignedName}</small>}</td>
          <td data-label="Actions"><div className="order-actions">
            {canReview && order.status === 'pending_approval' && <ReviewOrder order={order} renderApproval={renderApproval} />}
            {order.status === 'ready_to_pack' && user?.role === 'Packer' && <button className="button button-primary button-small" onClick={() => onAccept(order)}><Check size={14} /> Accept</button>}
            {canAdvance && <button className="button button-quiet button-small" onClick={() => onStatus(order, transition[0])}>{transition[1]}</button>}
            {invoice && <button className="order-action-link" onClick={() => onInvoice(order)}>Invoice</button>}
            {hasMore && <details className="order-more"><summary aria-label={`More actions for ${order.orderNumber}`}><MoreHorizontal size={16} /> More</summary>
              <div className="order-more-panel">
                {payLink && <button onClick={() => onPaymentLink(order)}>{order.paymentLink?.url && ['created', 'partially_paid'].includes(order.paymentLink.status) ? 'View pay link' : 'Create pay link'}</button>}
                {onPhotos && <button onClick={() => onPhotos(order)}>Photos</button>}
                {cancel && <button className="cancel-order" onClick={() => onStatus(order, 'cancelled')}>Cancel order</button>}
                {user?.role === 'Admin' && <AdminDeleteButton type="sales" id={order.id} compact />}
              </div></details>}
          </div></td>
        </tr>;
      })}
      {!orders.length && <tr className="orders-empty-row"><td colSpan="6"><div className="empty-state"><ClipboardList size={22} /><strong>{packingOnly ? 'Nothing to pack for these filters' : 'No matching orders'}</strong><span>Try another warehouse, status or a longer period.</span></div></td></tr>}
      </tbody></table>
  </section>;
}
