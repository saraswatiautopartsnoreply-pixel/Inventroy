import { useEffect, useState } from 'react';
import { Clock3, Search, ReceiptText, IndianRupee, Package, Trophy, SlidersHorizontal } from 'lucide-react';
import './sales-history.css';
import { SALES_DATE_FILTERS, todayInIndia, fmt } from '../utils/app-constants.js';
import { api } from '../services/api.js';
import { dateTime } from './Activity.jsx';
import { STATUS_LABELS } from './Orders.jsx';

function SalesWindowTimer({ window }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = globalThis.setInterval(() => setNow(Date.now()), 1000);
    return () => globalThis.clearInterval(timer);
  }, []);
  if (!window) return null;
  const seconds = Math.max(0, Math.ceil((new Date(window.nextResetAt).getTime() - new Date(window.serverNow).getTime() - (now - window.receivedAt)) / 1000));
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
  return <span className="sales-window-timer" title="The daily sales window resets at 11:59 pm India time"><Clock3 size={15} /> Resets in <strong>{clock}</strong> · 11:59 pm IST</span>;
}

export function SalesHistoryPage({ orders, onInvoice }) {
  const [data, setData] = useState({ items: [], page: 1, pages: 1, count: 0, summary: {} });
  const [page, setPage] = useState(1); const [query, setQuery] = useState(''); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [dateRange, setDateRange] = useState('24h'); const [cycle, setCycle] = useState(0);
  const [dates, setDates] = useState(() => ({ from: todayInIndia(), to: todayInIndia() }));
  const [appliedDates, setAppliedDates] = useState(null);
  const [dateError, setDateError] = useState('');
  useEffect(() => {
    if (dateRange === 'custom' && !appliedDates) return undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true); setError('');
      const params = new URLSearchParams({ page: String(page), range: dateRange, q: query.trim() });
      if (dateRange === 'custom') { params.set('from', appliedDates.from); params.set('to', appliedDates.to); }
      api(`/sales/history?${params}`).then((result) => {
        if (active) setData({ ...result, window: { ...result.window, receivedAt: Date.now() } });
      }).catch((failure) => { if (active) setError(failure.message || 'Could not load sales history.'); }).finally(() => { if (active) setLoading(false); });
    }, query ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [page, query, dateRange, cycle, appliedDates]);
  useEffect(() => {
    if (dateRange !== '24h' || !data.window?.nextResetAt) return undefined;
    const delay = new Date(data.window.nextResetAt).getTime() - new Date(data.window.serverNow).getTime();
    const elapsed = Date.now() - data.window.receivedAt;
    const timer = window.setTimeout(() => { setPage(1); setCycle(value => value + 1); }, Math.max(0, delay - elapsed) + 500);
    return () => window.clearTimeout(timer);
  }, [dateRange, data.window]);
  const legacyOrders = data.window ? orders.filter((order) => {
    const created = new Date(order.createdAt).getTime();
    const term = query.trim().toLowerCase();
    return !order.createdById && ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'].includes(order.status)
      && created >= new Date(data.window.since).getTime() && created <= new Date(data.window.until).getTime()
      && !data.items.some(event => event.orderNumber === order.orderNumber)
      && (!term || [order.orderNumber, order.customer?.name, ...order.items.flatMap(item => [item.sku, item.name])].some(value => String(value || '').toLowerCase().includes(term)));
  }) : [];
  const summary = data.summary || {};
  const resetFilters = () => {
    setQuery(''); setPage(1); setDateRange('24h'); setAppliedDates(null); setDateError('');
    setData({ items: [], page: 1, pages: 1, count: 0, summary: {} }); setLoading(true);
  };
  const metrics = [
    { label: 'Sales orders', value: (summary.orderCount || 0).toLocaleString('en-IN'), icon: ReceiptText },
    { label: 'Sales total', value: fmt(summary.salesTotal || 0), icon: IndianRupee },
    { label: 'Units sold', value: (summary.unitsSold || 0).toLocaleString('en-IN'), icon: Package },
    { label: 'Top product', value: summary.bestSeller || '—', icon: Trophy },
  ];
  const lines = data.items.flatMap(event => (event.items || []).map((item, index) => ({ event, item, key: (event.eventKey || event._id || event.orderNumber) + '-' + item.sku + '-' + index })));
  return <section className="sales-history-page">
    <section className="page-heading"><div><div className="sales-history-eyebrow"><ReceiptText size={15} /> Sales reporting</div><h1>Sales history</h1><p>Review sold parts, customers, pricing and warehouse activity.</p></div></section>
    <section className="sales-history-controls" aria-label="Sales history filters">
      <div className="sales-history-filter-title"><SlidersHorizontal size={16} /> Filters</div>
      <label className="sales-history-range"><span>Date range</span><select value={dateRange} onChange={event => {
        setDateRange(event.target.value); setPage(1); setAppliedDates(null); setDateError(''); setError(''); setLoading(event.target.value !== 'custom');
        setData({ items: [], page: 1, pages: 1, count: 0, summary: {} });
      }}>{SALES_DATE_FILTERS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      {dateRange === '24h' && <SalesWindowTimer window={data.window} />}
      {(query || dateRange !== '24h') && <button type="button" className="sales-history-reset" onClick={resetFilters}>Reset filters</button>}
    </section>
    {dateRange === 'custom' && <form className="sales-custom-dates" onSubmit={event => {
      event.preventDefault();
      if (!dates.from || !dates.to || dates.from > dates.to || dates.to > todayInIndia()) { setDateError('Choose valid dates with the start on or before the end.'); return; }
      setDateError(''); setPage(1); setLoading(true); setAppliedDates({ ...dates });
      setData({ items: [], page: 1, pages: 1, count: 0, summary: {} });
    }}>
      <label>From (IST)<input type="date" required max={todayInIndia()} value={dates.from} onChange={event => setDates(old => ({ ...old, from: event.target.value }))} /></label>
      <label>To (IST)<input type="date" required min={dates.from} max={todayInIndia()} value={dates.to} onChange={event => setDates(old => ({ ...old, to: event.target.value }))} /></label>
      <button className="button button-primary" type="submit">Apply dates</button>{dateError && <span className="form-error">{dateError}</span>}
    </form>}
    <div className="sales-history-metrics" aria-label="Sales summary">{metrics.map(({ label, value, icon: Icon }) => <div className="sales-history-metric" key={label}>
      <span className="sales-history-metric-icon"><Icon size={20} /></span><div><span>{label}</span><strong title={String(value)}>{value}</strong></div>
    </div>)}</div>
    <section className="sales-history-register">
      <header><div><h2>Product sales</h2><p>{(data.count || 0).toLocaleString('en-IN')} matching sale order{data.count === 1 ? '' : 's'} · {data.retentionDays || 210}-day retention</p></div>
        <label className="sales-history-search"><Search size={17} /><input aria-label="Search sales history" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} placeholder="Search customer, order, part or seller" /></label>
      </header>
      {error && <p className="form-error audit-error" role="alert">{error}</p>}
      <div className="sales-history-table-wrap" tabIndex={0} aria-label="Scrollable product sales table">
        <table className="sales-history-table"><thead><tr><th>Order / party</th><th>Product</th><th className="numeric">Qty</th><th className="numeric">Unit price</th><th className="numeric">Line total</th><th>Sold by / warehouse</th><th>Sold at</th></tr></thead>
          <tbody>{lines.map(({ event, item, key }) => <tr key={key}>
            <td><strong>{event.orderNumber}</strong><small>{event.customerName || 'Walk-in customer'}</small><small>Order total {fmt(event.total)}</small></td>
            <td><strong>{item.name || item.sku}</strong><small>{item.sku}{item.noGst ? ' · No GST' : item.gstRate != null ? ' · GST ' + item.gstRate + '% ' + (item.gstIncluded ? 'incl.' : 'added') : ''}</small></td>
            <td className="numeric">{item.quantity} <small className="inline-unit">{item.unit || 'PCS'}</small></td>
            <td className="numeric">{fmt(item.unitPrice)}</td><td className="numeric"><strong>{fmt(item.lineTotal)}</strong></td>
            <td><strong>{event.actorName || 'Not recorded'}</strong><small>{[event.actorRole, event.warehouse].filter(Boolean).join(' · ')}</small></td>
              <td>{event.saleDate ? new Date(event.saleDate + 'T12:00:00+05:30').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : dateTime(event.occurredAt)}</td>
          </tr>)}
          {!lines.length && <tr><td className="sales-history-empty" colSpan="7">{loading ? 'Loading sales history…' : error ? 'Sales history could not be loaded.' : dateRange === 'custom' && !appliedDates ? 'Choose dates and apply the range.' : query ? 'No sales match this search.' : 'No sales recorded for this period.'}</td></tr>}</tbody>
        </table>
      </div>
      <footer className="audit-pagination"><span>Page {data.page || page} of {data.pages || 1} · 100 orders per page</span><div><button className="button button-quiet button-small" disabled={page <= 1 || loading} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button><button className="button button-quiet button-small" disabled={page >= (data.pages || 1) || loading} onClick={() => setPage(value => value + 1)}>Next</button></div></footer>
    </section>
    {legacyOrders.length > 0 && <section className="sales-history-register sales-history-legacy"><header><div><h2>Earlier orders</h2><p>Orders from before structured sales history was enabled.</p></div><strong>{legacyOrders.length}</strong></header>
      <div className="sales-history-table-wrap"><table className="sales-history-table"><thead><tr><th>Order / party</th><th>Products</th><th className="numeric">Order total</th><th>Warehouse</th><th>Status</th><th>Order date</th><th>Invoice</th></tr></thead><tbody>
        {legacyOrders.map(order => <tr key={order.id}><td><strong>{order.orderNumber}</strong><small>{order.customer?.name || 'Walk-in customer'}</small></td><td>{order.items.map(item => item.name + ' (' + item.quantity + ')').join(', ')}</td><td className="numeric">{fmt(order.total)}</td><td>{order.warehouse}</td><td>{STATUS_LABELS[order.status] || order.status}</td><td>{dateTime(order.createdAt)}</td><td><button className="text-button" onClick={() => onInvoice(order)}>View invoice</button></td></tr>)}
      </tbody></table></div></section>}
  </section>;
}
