import { useEffect, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Link2 } from 'lucide-react';
import { productGstRate } from '../../shared/gst.js';
import { stockTotal } from '../data.js';
import { productDisplayName, fmt } from '../utils/app-constants.js';
import { api } from '../services/api.js';
import { BarcodeMark } from '../components/BarcodeMark.jsx';

export function OEMapping({ onAlternatives, onSearch }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ groups: [], total: 0, page: 1, pageSize: 30 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api(`/products/oe-mappings?page=${page}&limit=30`).then((result) => { if (active) setData(result); }).catch((failure) => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page]);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return <><section className="page-heading"><div><h1>OE mapping</h1><p>Compare compatible parts by original equipment number.</p></div></section><div className="oe-intro"><Link2 size={20} /><p>Parts sharing an OE number appear together, with live quantity and price across KG, SPB, BG and PB.</p><span>{data.total.toLocaleString('en-IN')} OE numbers</span></div>{error && <p className="search-feedback search-fallback">{error}</p>}{loading && !data.groups.length && <p className="search-feedback">Loading OE mappings?</p>}<section className="mapping-list">{data.groups.map(({ oe, products: matches }) => <article className="mapping-group" key={oe}><header><button className="mapping-number" onClick={() => onSearch(oe)}>{oe}</button><span>{matches.length} matching {matches.length === 1 ? 'part' : 'parts'}</span><button className="text-button" onClick={() => matches[0] && onAlternatives(matches[0], matches)}>Compare prices <ArrowRight size={15} /></button></header><div className="mapping-products">{matches.map((product) => <div className="mapping-product" key={product.id}><div className="mapping-product-name"><strong>{productDisplayName(product)}</strong><small>{product.brand} ? {product.sku}</small></div><div className="mapping-availability"><b className={stockTotal(product) ? 'stock-good' : 'stock-zero'}>{stockTotal(product)} units</b><small>{product.locations.map((location) => [location.warehouse, location.rack].filter(Boolean).join(' ? ')).filter(Boolean).join(', ') || 'Location not entered'}</small></div><div className="mapping-price">{fmt(product.price)}<small>{product.priceIncludesGst ? 'incl. GST' : `+ ${productGstRate(product.gstRate)}% GST`}</small></div><BarcodeMark value={product.barcode} compact /></div>)}</div></article>)}{!loading && !error && !data.groups.length && <div className="empty-state">No OE numbers have been added to your products yet.</div>}</section><footer className="table-footer"><span>Showing <strong>{data.total ? `${((page - 1) * data.pageSize + 1).toLocaleString('en-IN')} to ${Math.min(page * data.pageSize, data.total).toLocaleString('en-IN')}` : '0'}</strong> of <strong>{data.total.toLocaleString('en-IN')}</strong> OE numbers</span><div className="pagination"><button className="page-arrow" disabled={page <= 1 || loading} aria-label="Previous page" onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={17} /></button><button className="page-current">{page}</button><button className="page-arrow" disabled={page >= pages || loading} aria-label="Next page" onClick={() => setPage((value) => value + 1)}><ChevronRight size={17} /></button></div></footer></>;
}
