import { fmt } from '../../utils/app-constants.js';

export function PricingHistoryPanel({ data }) {
  if (!data) return null;
  return <section className="pricing-history"><div><strong>Previous sale prices</strong>{data.averagePaidPrice != null && <span>Average paid: {fmt(data.averagePaidPrice)} · {data.paidSales} sale{data.paidSales === 1 ? '' : 's'}</span>}</div>{data.history?.length ? <ul>{data.history.slice(0, 4).map((entry, index) => <li key={`${entry.orderNumber}-${index}`}><span>{new Date(entry.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} · {entry.orderNumber}{entry.complimentarySale ? ' · Complimentary' : ''}</span><strong>{fmt(entry.unitPrice)} <small>{entry.gstIncluded ? 'GST incl.' : '+ GST'}</small></strong></li>)}</ul> : <p>No previous sales recorded for this product.</p>}</section>;
}
