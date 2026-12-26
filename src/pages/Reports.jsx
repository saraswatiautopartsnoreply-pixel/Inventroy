import { Activity, BarChart3 } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';

export function ReportsPage({ report, onRefresh }) {
  const maxUnits = Math.max(1, ...(report?.bestSellers || []).map((item) => item.units));
  return <div className="reports-page">
    <section className="page-heading"><div><h1>Sales reports</h1><p>Revenue and top moving car parts from the last 30 days.</p></div><button className="button button-quiet" onClick={onRefresh}><Activity size={15} /> Refresh report</button></section>
    <div className="order-summary report-summary"><div><span>Sales revenue</span><strong>{fmt(report?.revenue || 0)}</strong></div><div><span>Fulfilled orders</span><strong>{report?.orderCount || 0}</strong></div><div><span>Units sold</span><strong>{report?.itemsSold || 0}</strong></div><div><span>Top SKU</span><strong className="best-seller-value">{report?.bestSellers?.[0]?.sku || '—'}</strong></div></div>
    <section className="report-section"><div className="section-title"><div><h2>Best products in sales</h2><p>Ranked by units sold in fulfilled orders.</p></div></div>{report?.bestSellers?.length ? <div className="seller-list">{report.bestSellers.map((item, index) => <div className="seller-row" key={item.sku}><span className="seller-rank">{String(index + 1).padStart(2, '0')}</span><div className="seller-main"><strong>{item.name}</strong><small>{item.sku}</small><div className="seller-track"><i style={{ width: `${item.units / maxUnits * 100}%` }} /></div></div><div className="seller-units"><strong>{item.units}</strong><small>units</small></div><div className="seller-revenue">{fmt(item.revenue)}</div></div>)}</div> : <div className="empty-state"><BarChart3 size={22} /><strong>No sales data yet</strong><span>Reports populate after orders are packed and fulfilled.</span></div>}</section>
  </div>;
}
