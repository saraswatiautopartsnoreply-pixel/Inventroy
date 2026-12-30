import { OrdersTable } from '../components/orders/OrdersTable.jsx';
import { useEffect, useRef, useState } from 'react';
import { Plus, ClipboardList, PackageCheck, PackageOpen, CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { warehouses } from '../data.js';
import { ORDER_DATE_FILTERS, fmt } from '../utils/app-constants.js';
import { api, conditionalApi } from '../services/api.js';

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
    <div className="order-summary" aria-label="Order overview">
      {[
        { label: 'Orders', value: summary.total ?? '—', icon: ClipboardList, tone: 'all' },
        { label: 'Ready to pack', value: result ? readyCount : '—', icon: PackageCheck, tone: 'ready' },
        { label: 'Being packed', value: result ? summary.packing || 0 : '—', icon: PackageOpen, tone: 'packing' },
        { label: 'Fulfilled', value: result ? summary.fulfilled || 0 : '—', icon: CheckCircle2, tone: 'fulfilled' },
      ].map(({ label, value, icon: Icon, tone }) => <div key={tone} className={'order-metric metric-' + tone}>
        <span className="order-metric-icon"><Icon size={19} /></span><div><span>{label}</span><strong>{value}</strong></div>
      </div>)}
    </div>
    <div className="orders-toolbar"><div className="orders-filter-title"><SlidersHorizontal size={16} /> Filters</div><div className="orders-toolbar-options">
      <label><span>Status</span><select value={filter} onChange={event => changeFilter(setFilter, event.target.value)}>{['all', 'pending_approval', 'rejected', 'ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed', 'cancelled'].map(status => <option key={status} value={status}>{status === 'all' ? 'All orders' : STATUS_LABELS[status]}</option>)}</select></label>
      <label><span>Warehouse</span><select value={fixedWarehouse || warehouseFilter} onChange={event => changeFilter(setWarehouseFilter, event.target.value)} disabled={Boolean(fixedWarehouse)}>{!fixedWarehouse && <option value="all">All warehouses</option>}{warehouseOptions.map(location => <option key={location.code} value={location.code}>{location.code} - {location.name}</option>)}</select></label>
      <label><span>Received</span><select value={dateRange} onChange={(event) => changeFilter(setDateRange, event.target.value)}>{ORDER_DATE_FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <span className="orders-shown">{visibleOrders.length} of {result?.count || 0} shown</span>
      <button type="button" className="orders-reset" disabled={filter === 'all' && warehouseFilter === 'all' && dateRange === '24h'}
        onClick={() => { setResult(null); setPage(1); setFilter('all'); setWarehouseFilter('all'); setDateRange('24h'); }}>Reset</button></div></div>
    {loadError && <p className="form-error" role="alert">{loadError}</p>}
    {!result && !loadError && <p className="helper-text">Loading orders…</p>}
    {result && <OrdersTable orders={visibleOrders} packingOnly={packingOnly} user={user} canReview={canReview}
      canPaymentLink={canPaymentLink} labels={STATUS_LABELS} nextStatus={NEXT_STATUS} onAccept={onAccept}
      onStatus={onStatus} onInvoice={onInvoice} onPaymentLink={onPaymentLink} onPhotos={onPhotos}
      renderApproval={order => <PendingSaleApproval order={order} onApproved={onApproved} />} />}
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
