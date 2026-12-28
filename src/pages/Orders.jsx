import { AdminDeleteButton } from '../components/admin/AdminDeleteButton.jsx';
import { useEffect, useRef, useState } from 'react';
import { Check, Plus, ClipboardList } from 'lucide-react';
import { warehouses } from '../data.js';
import { ORDER_DATE_FILTERS, fmt } from '../utils/app-constants.js';
import { api, conditionalApi } from '../services/api.js';
import { paymentLinkStatusLabel } from './PaymentLinks.jsx';

export const STATUS_LABELS = { pending_approval: 'Awaiting review', rejected: 'All items rejected', ready_to_pack: 'Ready to pack', accepted: 'Accepted', packing: 'Packing', packed: 'Packed', shipped: 'Shipped', completed: 'Completed', cancelled: 'Cancelled' };

export const NEXT_STATUS = { accepted: ['packing', 'Start packing'], packing: ['packed', 'Mark packed'], packed: ['shipped', 'Mark shipped'], shipped: ['completed', 'Complete order'] };

export function OrdersPage({ canCreate, canPaymentLink = false, packingOnly = false, user, onCreate, onAccept: acceptOrder, onStatus: changeStatus, onInvoice, onPaymentLink, onPhotos, onApproved: approveOrder }) {
  const [filter, setFilter] = useState('all');
  const [dateRange, setDateRange] = useState('24h');
  const fixedWarehouse = ['Store Manager', 'Packer'].includes(user?.role) && user?.warehouse ? user.warehouse : '';
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const warehouseOptions = fixedWarehouse ? warehouses.filter(location => location.code === fixedWarehouse) : warehouses;
  const canReview = ['Admin', 'Store Manager'].includes(user?.role);
  const [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null), [loadError, setLoadError] = useState('');
  const tag = useRef(null);
  useEffect(() => {
    const refresh = () => setRevision(n => n + 1);
    window.addEventListener('stockroom:orders-changed', refresh);
    return () => window.removeEventListener('stockroom:orders-changed', refresh);
  }, []);
  const query = new URLSearchParams({ status: filter, period: dateRange, warehouse: fixedWarehouse || warehouseFilter,
    packing: packingOnly ? '1' : '0', page: String(page) }).toString();
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    tag.current = null;
    const refresh = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const response = await conditionalApi('/orders/paged?' + query, tag.current, controller.signal);
          if (!controller.signal.aborted) {
            tag.current = response.etag;
            if (response.data) {
              setResult(response.data);
              if (page > response.data.pages) setPage(response.data.pages);
            }
            setLoadError('');
          }
        }
      } catch (failure) { if (!controller.signal.aborted) setLoadError(failure.message); }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 20000 + Math.random() * 5000);
    };
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, page, revision]);
  const changeFilter = (setter, value) => { setResult(null); setPage(1); setter(value); };
  const refreshAfter = callback => async (...args) => { await callback?.(...args); setRevision(n => n + 1); };
  const onAccept = refreshAfter(acceptOrder), onStatus = refreshAfter(changeStatus), onApproved = refreshAfter(approveOrder);
  const visibleOrders = result?.items || [];
  const summary = result?.summary || {};
  const readyCount = summary.ready || 0;
  return <section className="orders-page">
    <section className="page-heading"><div><h1>{packingOnly ? 'Packing queue' : 'Sales orders'}</h1><p>{packingOnly ? 'Pick your assigned parts, then confirm packing and dispatch.' : user?.role === 'Sales Person' ? 'Track your sale carts, item decisions, and approved sales.' : 'Review carts item by item, assign packing, and track orders.'}</p></div>{canCreate && !packingOnly && <button className="button button-primary" onClick={onCreate}><Plus size={17} />{user?.role === 'Sales Person' ? ' New cart' : ' New sale / cart'}</button>}</section>
    <div className="order-summary"><div><span>Orders</span><strong>{summary.total ?? '—'}</strong></div><div><span>Ready to pack</span><strong className={readyCount ? 'summary-green' : ''}>{readyCount}</strong></div><div><span>Being packed</span><strong>{summary.packing || 0}</strong></div><div><span>Fulfilled</span><strong>{summary.fulfilled || 0}</strong></div></div>
    <div className="orders-toolbar"><div className="orders-toolbar-options">
      <label><span>Status</span><select value={filter} onChange={event => changeFilter(setFilter, event.target.value)}>{['all', 'pending_approval', 'rejected', 'ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed', 'cancelled'].map(status => <option key={status} value={status}>{status === 'all' ? 'All orders' : STATUS_LABELS[status]}</option>)}</select></label>
      <label><span>Warehouse</span><select value={fixedWarehouse || warehouseFilter} onChange={event => changeFilter(setWarehouseFilter, event.target.value)} disabled={Boolean(fixedWarehouse)}>{!fixedWarehouse && <option value="all">All warehouses</option>}{warehouseOptions.map(location => <option key={location.code} value={location.code}>{location.code} - {location.name}</option>)}</select></label>
      <label><span>Received</span><select value={dateRange} onChange={(event) => changeFilter(setDateRange, event.target.value)}>{ORDER_DATE_FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <span className="orders-shown">{visibleOrders.length} of {result?.count || 0} shown</span></div></div>
    {loadError && <p className="form-error" role="alert">{loadError}</p>}
    {!result && !loadError && <p className="helper-text">Loading orders…</p>}
    <section className="orders-table-wrap"><table className="orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total / payment</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleOrders.map((order) => {
      const transition = NEXT_STATUS[order.status];
      const assigned = !user || !order.assignedTo || order.assignedTo === user.id || canReview;
      const canAdvance = Boolean(transition && assigned && (canReview || (user?.role === 'Packer' && order.assignedTo === user.id && order.warehouse === user.warehouse && ['accepted', 'packing', 'packed'].includes(order.status))));
      const unreservedSkus = order.items.filter((item) => !item.allocations?.length).map((item) => item.sku);
      return <tr key={order.id}>
        <td data-label="Order"><strong>{order.orderNumber}</strong><small>{order.invoiceNumber}{order.source === 'woocommerce' && <em>Website order</em>}</small><small>{order.warehouse} · {new Date(order.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</small></td>
        <td data-label="Customer"><strong>{order.customer.name}</strong><small>{order.createdByName ? `By ${order.createdByName}` : order.customer.phone || order.customer.email || 'In-store sale'}</small></td>
        <td data-label="Items" className="cart-items-cell">{order.items.map((item) => <span className="cart-line-summary" key={item.sku}><strong>{item.sku}</strong> × {item.quantity}{item.approvalStatus && <em className={`cart-item-${item.approvalStatus}`}>{({ pending: 'Waiting review', approved: 'Approved', rejected: 'Rejected' })[item.approvalStatus] || ''}</em>}</span>)}{order.items.some((item) => item.backorderedQuantity > 0) && <small className="order-stock-warning">Backordered: {order.items.filter((item) => item.backorderedQuantity > 0).map((item) => `${item.sku} × ${item.backorderedQuantity}`).join(', ')}</small>}{order.source === 'woocommerce' && unreservedSkus.length > 0 && <small className="order-stock-warning">Stock not reserved: {unreservedSkus.join(', ')}</small>}</td>
        <td data-label="Total" className="order-total"><strong>{fmt(order.total)}</strong><span className={`payment-state payment-${order.paymentStatus || 'unpaid'}`}>{order.paymentStatus || 'unpaid'}</span><small className="assigned-label">{order.paymentMethod?.replaceAll('_', ' ')}</small>{order.paymentLink?.id && <small className={`payment-link-inline payment-${order.paymentLink.status || 'created'}`}>{paymentLinkStatusLabel(order.paymentLink.status)}</small>}{order.paymentLink?.lastFailureAt && ['created', 'issued', 'partially_paid'].includes(order.paymentLink.status) && <small className="payment-order-failure" title={order.paymentLink.lastFailureReason || 'Customer payment attempt failed'}>Payment attempt failed · {order.paymentLink.failedAttempts || 1}</small>}</td>
        <td data-label="Status"><span className={`order-status status-${order.status}`}>{STATUS_LABELS[order.status] || order.status}</span>{order.assignedName && <small className="assigned-label">with {order.assignedName}</small>}</td>
        <td data-label="Actions"><div className="order-actions">{canReview && order.status === 'pending_approval' && <PendingSaleApproval order={order} onApproved={onApproved} />}{order.status !== 'pending_approval' && order.status !== 'rejected' && <button className="text-button invoice-action" onClick={() => onInvoice(order)}>Invoice</button>}{canPaymentLink && Number(order.balanceDue || 0) > 0 && !['cancelled', 'rejected'].includes(order.status) && <button className="text-button invoice-action" onClick={() => onPaymentLink(order)}>{order.paymentLink?.url && ['created', 'partially_paid'].includes(order.paymentLink.status) ? 'View pay link' : 'Create pay link'}</button>}{onPhotos && <button className="text-button invoice-action" onClick={() => onPhotos(order)}>Photos</button>}{order.status === 'ready_to_pack' && user?.role === 'Packer' && <button className="button button-primary button-small" onClick={() => onAccept(order)}><Check size={13} /> Accept</button>}{canAdvance && <button className="button button-quiet button-small" onClick={() => onStatus(order, transition[0])}>{transition[1]}</button>}{user?.role === 'Admin' && <AdminDeleteButton type="sales" id={order.id} label={order.orderNumber} />}{canReview && ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status) && <button className="cancel-order" onClick={() => onStatus(order, 'cancelled')}>Cancel</button>}</div></td>
      </tr>;
    })}{!visibleOrders.length && <tr><td colSpan="6"><div className="empty-state"><ClipboardList size={22} /><strong>{packingOnly ? 'Nothing to pack for these filters' : 'No matching orders'}</strong><span>Try another warehouse, status or a longer period.</span></div></td></tr>}</tbody></table></section>
    {result && <footer className="audit-pagination"><span>Page {page} of {result.pages}</span><div>
      <button className="button button-quiet button-small" disabled={page <= 1} onClick={() => { setResult(null); setPage(n => n - 1); }}>Previous</button>
      <button className="button button-quiet button-small" disabled={page >= result.pages} onClick={() => { setResult(null); setPage(n => n + 1); }}>Next</button>
    </div></footer>}
  </section>;
}

export function PendingSaleApproval({ order, onApproved }) {
  const [packers, setPackers] = useState([]); const [packerId, setPackerId] = useState(order.approvalPackerId || ''); const [loading, setLoading] = useState(true); const [savingSku, setSavingSku] = useState(''); const [error, setError] = useState('');
  useEffect(() => { let active = true; api(`/users/packers?warehouse=${encodeURIComponent(order.warehouse)}`).then((result) => { if (!active) return; const items = result.items || []; setPackers(items); if (!order.approvalPackerId && items[0]) setPackerId(items[0].id); }).catch((failure) => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [order.id, order.warehouse, order.approvalPackerId]);
  const decide = async (sku, decision) => { if (decision === 'approved' && !packerId) { setError(`Select a packer assigned to ${order.warehouse} first.`); return; } setSavingSku(sku); setError(''); try { const result = await api(`/orders/${encodeURIComponent(order.id)}/approve`, { method: 'POST', body: JSON.stringify({ sku, decision, ...(decision === 'approved' ? { packerId } : {}) }) }); onApproved(result.order, result.message); } catch (failure) { setError(failure.message); } finally { setSavingSku(''); } };
  const pendingItems = order.items.filter((item) => (item.approvalStatus || 'pending') === 'pending');
  return <div className="approval-controls"><select aria-label={`Packer for ${order.orderNumber}`} value={packerId} disabled={loading || savingSku !== '' || !packers.length || Boolean(order.approvalPackerId)} onChange={(event) => setPackerId(event.target.value)}><option value="">{loading ? 'Loading packers…' : 'Choose packer for approved items'}</option>{packers.map((packer) => <option key={packer.id} value={packer.id}>{packer.name} · {packer.warehouse}</option>)}</select>{pendingItems.map((item) => <div className="cart-review-line" key={item.sku}><strong>{item.sku} × {item.quantity}</strong><span>{fmt(item.unitPrice)} each</span><div><button className="button button-primary button-small" disabled={savingSku !== '' || loading || !packerId} onClick={() => decide(item.sku, 'approved')}>{savingSku === item.sku ? 'Saving…' : 'Approve item'}</button><button className="button button-quiet button-small" disabled={savingSku !== ''} onClick={() => decide(item.sku, 'rejected')}>Reject</button></div></div>)}{!pendingItems.length && <small>All items reviewed. Finalizing packer assignment…</small>}{order.items.filter((item) => item.approvalStatus === 'rejected').map((item) => <small className="cart-rejection-note" key={`rejected-${item.sku}`}>{item.sku} rejected{item.approvalNote ? ` · ${item.approvalNote}` : ''}</small>)}{error && <small className="form-error">{error}</small>}</div>;
}
