import { useState } from 'react';
import { BarChart3, CalendarDays, ClipboardList, IndianRupee, Package, RefreshCw, Trophy } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';

export function ReportsPage({ report, onRefresh }) {
  const [refreshing, setRefreshing] = useState(false);
  const sellers = report?.bestSellers || [];
  const maxUnits = Math.max(1, ...sellers.map(item => Number(item.units) || 0));
  const metrics = [
    { label: 'Sales revenue', value: fmt(report?.revenue || 0), icon: IndianRupee },
    { label: 'Fulfilled orders', value: report?.orderCount || 0, icon: ClipboardList },
    { label: 'Units sold', value: report?.itemsSold || 0, icon: Package },
    { label: 'Top SKU', value: sellers[0]?.sku || '—', icon: Trophy },
  ];
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try { await onRefresh(); } finally { setRefreshing(false); }
  };
  return <div className="sales-report">
    <section className="page-heading report-heading"><div><h1>Sales reports</h1><p>Revenue and product performance across fulfilled orders.</p></div>
      <div className="report-tools"><span className="report-period"><CalendarDays size={14} /> Last 30 days</span>
      <button className="button button-quiet report-refresh" onClick={refresh} disabled={refreshing}><RefreshCw size={15} /> {refreshing ? 'Refreshing…' : 'Refresh report'}</button></div></section>
    <section className="report-metrics" aria-label="Sales summary">{metrics.map(({ label, value, icon: Icon }) => <div className="report-metric" key={label}>
      <span className="report-metric-icon"><Icon size={17} /></span><div><span>{label}</span><strong>{value}</strong></div>
    </div>)}</section>
    <section className="report-ranking"><header><div><h2>Top selling products</h2><p>Ranked by units sold in fulfilled orders.</p></div><span className="report-result-count">{sellers.length} products</span></header>
      {sellers.length ? <div className="report-table-wrap"><table className="report-table"><thead><tr><th>Rank</th><th>Product / SKU</th><th>Units sold</th><th>Revenue</th></tr></thead>
        <tbody>{sellers.map((item, index) => <tr key={item.sku || index}>
          <td><span className={`report-rank ${index === 0 ? 'report-rank-first' : ''}`}>{String(index + 1).padStart(2, '0')}</span></td>
          <td className="report-product"><strong>{item.name || item.sku || 'Unnamed product'}</strong>{item.sku && item.sku !== item.name && <small>{item.sku}</small>}</td>
          <td className="report-units"><strong>{item.units}</strong><span className="report-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Number(item.units) || 0) / maxUnits * 100}%` }} /></span></td>
          <td className="report-revenue">{fmt(item.revenue)}</td>
        </tr>)}</tbody></table></div> : <div className="report-empty"><BarChart3 size={22} /><strong>No sales data yet</strong><span>Reports populate after orders are packed and fulfilled.</span></div>}
    </section>
  </div>;
}
