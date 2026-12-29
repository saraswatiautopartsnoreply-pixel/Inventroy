import { useEffect, useState } from 'react';
import { ArrowRight, Plus, FileUp, Boxes, PackageCheck, TriangleAlert, ClipboardList, IndianRupee } from 'lucide-react';
import { warehouses } from '../data.js';
import { isOrderWithin, productDisplayName, fmt, availableFor } from '../utils/app-constants.js';
import { api } from '../services/api.js';

export function Overview({ products, totalSkus, productSummary, activity, orders, orderStats, report, totalUnits, lowStock, inventoryRevision = 0, canEdit, canSell, allowZeroStockSales, onInventory, onImport, onAddProduct, onSell, onPacking, onActivity, onSalesHistory, onOpenProduct }) {
  const [warehouse, setWarehouse] = useState('all');
  const [reorder, setReorder] = useState({ warehouse: '', items: [], error: '' });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true, timer;
    const load = async () => {
      try {
        const result = await api(`/products/overview-reorder?warehouse=${encodeURIComponent(warehouse)}`);
        if (active) setReorder({ warehouse, items: result.items || [], error: '' });
      } catch (error) {
        if (active) setReorder({ warehouse, items: [], error: error.message });
      }
      if (active) timer = window.setTimeout(load, 25000);
    };
    load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [warehouse, inventoryRevision, retry]);
  const low = reorder.warehouse === warehouse ? reorder.items : [];
  const queue = orders.filter((order) => ['ready_to_pack', 'accepted', 'packing'].includes(order.status)).slice(0, 4);
  const todayKey = new Date().toLocaleDateString('en-CA');
  const todayOrders = orders.filter((order) => new Date(order.createdAt).toLocaleDateString('en-CA') === todayKey && order.status !== 'cancelled');
  const todaySales = orderStats?.todayTotal ?? todayOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
  const todayCount = orderStats?.todayCount ?? todayOrders.length;
  const packingCount = orderStats?.packingCount ?? orders.filter((order) => isOrderWithin(order) && ['ready_to_pack', 'accepted', 'packing'].includes(order.status)).length;
  const bestSellers = report?.bestSellers || [];
  const maxUnits = Math.max(1, ...bestSellers.map((item) => item.units));
  const warehouseName = (code) => warehouses.find((item) => item.code === code)?.name || code;
  const metrics = [
    { label: 'Total SKUs', value: totalSkus.toLocaleString('en-IN'), detail: 'Across all warehouses', icon: Boxes },
    { label: 'Available units', value: totalUnits.toLocaleString('en-IN'), detail: 'After reservations', icon: PackageCheck },
    { label: 'Low or out of stock', value: lowStock.toLocaleString('en-IN'), detail: 'At or below reorder point', icon: TriangleAlert, alert: true },
    { label: 'Orders to pack', value: packingCount.toLocaleString('en-IN'), detail: 'Received in last 24 hours', icon: ClipboardList },
    { label: 'Sales today', value: fmt(todaySales), detail: `${todayCount} ${todayCount === 1 ? 'order' : 'orders'}`, icon: IndianRupee },
  ];
  return <div className="overview-workspace">
    <section className="page-heading dashboard-heading"><div><h1>Overview</h1><p>Stock across Kashmiri Gate, Samaypur Badli, Bangalore and Palika Bazaar.</p></div><div className="dashboard-actions">{canEdit && <button className="button button-quiet" onClick={onImport}><FileUp size={16} /> Import stock</button>}{canEdit && <button className="button button-primary" onClick={onAddProduct}><Plus size={16} /> Add product</button>}</div></section>
    <section className="dashboard-kpis" aria-label="Inventory summary">{metrics.map(({ label, value, detail, icon: Icon, alert }) => <article key={label} className={alert ? 'kpi-alert' : ''}><span className="overview-metric-icon"><Icon size={17} /></span><div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></article>)}</section>
    <div className="dashboard-feature-grid">
      <section className="dashboard-panel">
        <header className="dashboard-panel-header"><div><h2>Top selling products</h2><p>Units sold, last 30 days</p></div><button className="text-button" onClick={onSalesHistory}>Sales history <ArrowRight size={14} /></button></header>
        {bestSellers.length ? <div className="dashboard-best-list">{bestSellers.slice(0, 4).map((item, index) => <button className="dashboard-best-row" key={item.sku} onClick={() => onOpenProduct(products.find((product) => product.sku === item.sku) || { sku: item.sku })}><span className="best-rank">{String(index + 1).padStart(2, '0')}</span><span className="best-product"><strong>{item.name}</strong><small>{item.sku}</small><i><b style={{ width: `${item.units / maxUnits * 100}%` }} /></i></span><span className="best-stats"><strong>{item.units} units</strong><small>{fmt(item.revenue)}</small></span></button>)}</div> : <div className="dashboard-empty">Sales rankings appear after orders are packed.</div>}
      </section>
      <section className="dashboard-panel">
        <header className="dashboard-panel-header"><div><h2>Ready to pack</h2><p>Orders assigned to your packing team</p></div><button className="text-button" onClick={onPacking}>Open packing <ArrowRight size={14} /></button></header>
        {queue.length ? <div className="dashboard-queue-list">{queue.map((order) => <div className="dashboard-queue-row" key={order.id}><span className="queue-order">{order.orderNumber}</span><div><strong>{order.customer.name}</strong><small>{order.items.length} {order.items.length === 1 ? 'item' : 'items'} · {order.assignedName || 'Waiting for assignment'}</small></div><span className={`order-status status-${order.status}`}>{order.status === 'ready_to_pack' ? 'Unassigned' : order.status.replaceAll('_', ' ')}</span></div>)}</div> : <div className="dashboard-empty">No orders are waiting to be packed.</div>}
      </section>
    </div>
    <div className="dashboard-lower-grid">
      <section className="dashboard-panel dashboard-reorder">
        <header className="dashboard-panel-header"><div><h2>Reorder list</h2><p>Parts at or below their reorder point</p></div><div className="dashboard-warehouse-tabs"><button className={warehouse === 'all' ? 'active' : ''} onClick={() => setWarehouse('all')}>All</button>{warehouses.map((item) => <button key={item.code} className={warehouse === item.code ? 'active' : ''} onClick={() => setWarehouse(item.code)}>{item.code}</button>)}</div></header>
        <div className="dashboard-table-wrap"><table className="dashboard-table"><thead><tr><th>Part</th><th>Part no.</th><th>Warehouse</th><th>Available</th><th>Min</th><th /></tr></thead><tbody>{low.map((product) => { const location = product.locations.find((entry) => (warehouse === 'all' || entry.warehouse === warehouse) && Number(entry.qty || 0) - Number(entry.reserved || 0) > 0) || product.locations.find((entry) => warehouse === 'all' || entry.warehouse === warehouse); const available = availableFor(product, warehouse); return <tr key={product.id}><td><button className="dashboard-product-link" onClick={() => onOpenProduct(product)}>{productDisplayName(product)}<small>{product.brand}</small></button></td><td className="mono">{product.sku}</td><td>{location ? warehouseName(location.warehouse) : '—'}</td><td><span className={`quantity ${available === 0 ? 'qty-zero' : 'qty-low'}`}>{available}</span></td><td>{product.reorderPoint ?? 5}</td><td>{canSell && <button className="button button-quiet button-small" disabled={!availableFor(product) && !allowZeroStockSales} onClick={() => onSell(product)}>Sell</button>}</td></tr>; })}{!low.length && <tr><td colSpan="6"><div className="dashboard-empty">{reorder.error && reorder.warehouse === warehouse ? <><span>Could not load reorder items.</span><button className="button button-quiet button-small" onClick={() => setRetry(n => n + 1)}>Retry</button></> : reorder.warehouse !== warehouse ? 'Loading reorder items…' : 'No products need attention in this warehouse.'}</div></td></tr>}</tbody></table></div>
      </section>
      <section className="dashboard-panel dashboard-activity"><header className="dashboard-panel-header"><div><h2>Recent activity</h2><p>Latest changes from your team</p></div><button className="text-button" onClick={onActivity}>View all <ArrowRight size={14} /></button></header><div className="dashboard-activity-list">{activity.slice(0, 4).map((item) => <article className="dashboard-activity-row" key={item.id}><span className="activity-dot" /><div><strong>{item.action}</strong><p>{item.detail}</p><small>{item.user} · {item.time}</small></div></article>)}{!activity.length && <div className="dashboard-empty">Inventory updates will appear here.</div>}</div></section>
    </div>
    <section className="dashboard-panel dashboard-warehouses"><header className="dashboard-panel-header"><div><h2>Warehouse stock</h2><p>Available units by location</p></div><button className="text-button" onClick={() => onInventory()}>Manage stock <ArrowRight size={14} /></button></header><div className="dashboard-warehouse-grid">{warehouses.map((item) => { const qty = productSummary?.warehouses?.[item.code] ?? products.reduce((sum, product) => sum + availableFor(product, item.code), 0); const share = totalUnits > 0 ? Math.max(0, Math.min(100, qty / totalUnits * 100)) : 0; const lowCount = productSummary?.warehouseLowStock?.[item.code]; return <article key={item.code}><div><span className="warehouse-code">{item.code}</span><small>{item.name}</small></div><strong>{qty.toLocaleString('en-IN')} <small>units</small></strong><i><b style={{ width: `${share}%` }} /></i><footer><span>{Math.round(share)}% of stock</span><span>{lowCount == null ? '—' : lowCount.toLocaleString('en-IN')} low</span></footer></article>; })}</div></section>
  </div>;
}
