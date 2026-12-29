import { useEffect, useState } from 'react';
import { ArrowRight, Box, ClipboardList, Package, PlugZap, RefreshCw, Search, Shield, XCircle } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';
import { api } from '../services/api.js';

export function WooCommercePage({ status, busy, canImportCatalog, onRefresh, onAction, onImportOrders, catalogOnly = false, searchQuery = '' }) {
  const configured = status?.configured, connected = status?.connected;
  const [storeProducts, setStoreProducts] = useState([]), [managerLoaded, setManagerLoaded] = useState(catalogOnly);
  const [managerPage, setManagerPage] = useState(1), [managerSearch, setManagerSearch] = useState(catalogOnly ? searchQuery : '');
  const [managerHasMore, setManagerHasMore] = useState(false), [revision, setRevision] = useState(0);
  const [managerLoading, setManagerLoading] = useState(false), [managerError, setManagerError] = useState('');
  useEffect(() => { if (catalogOnly) { setManagerLoaded(true); setManagerSearch(searchQuery); setManagerPage(1); } }, [catalogOnly, searchQuery]);
  useEffect(() => {
    if (!managerLoaded || !connected) return undefined;
    let active = true; setManagerLoading(true); setManagerError('');
    const timer = window.setTimeout(() => {
      api(`/integrations/woocommerce/products?page=${managerPage}&search=${encodeURIComponent(managerSearch.trim())}`)
        .then(result => { if (active) { setStoreProducts(result.items); setManagerHasMore(result.hasMore); } })
        .catch(failure => { if (active) setManagerError(failure.message); })
        .finally(() => { if (active) setManagerLoading(false); });
    }, managerSearch ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [managerLoaded, connected, managerPage, managerSearch, revision]);
  const showCatalog = () => { setManagerLoaded(true); setManagerPage(1); setRevision(n => n + 1); };
  const actions = [
    ...(canImportCatalog ? [{ title: 'Import catalog', description: 'Import SKUs, brands, OE numbers and prices.', icon: Package, label: 'Pull products', run: () => onAction('products/pull') }] : []),
    { title: 'Processing orders', description: 'Send processing orders to the packing queue.', icon: ClipboardList, label: 'Import processing', run: () => onImportOrders('processing') },
    { title: 'Cancelled orders', description: 'Import cancelled orders for customer follow-up.', icon: XCircle, label: 'Import cancelled', run: () => onImportOrders('cancelled') },
  ];
  return <div className="woo-workspace">
    <section className="page-heading"><div><h1>{catalogOnly ? 'Website products' : 'WooCommerce'}</h1><p>{catalogOnly ? 'Search the read-only store catalog.' : 'Manage store imports and warehouse handoff.'}</p></div>
      {!catalogOnly && <button className="button button-quiet" onClick={onRefresh}><RefreshCw size={15} /> Test connection</button>}</section>
    {!catalogOnly && <>
      <section className="woo-connection"><span className="woo-icon"><PlugZap size={19} /></span><div><h2>{connected ? 'Store connected' : configured ? 'Connection unverified' : 'Connect a store'}</h2>
        <p>{configured ? status.storeUrl : 'Configure the store URL and read-only API credentials on the server.'}</p>
        {connected && status.message && <p>{status.message}</p>}</div>
        <span className={`woo-state ${connected ? 'woo-state-ok' : ''}`}><i />{connected ? 'Connected' : 'Not connected'}</span>
        {status?.connectionError && !connected && <p className="woo-connection-error">{status.connectionError}</p>}
      </section>
      <section className="woo-actions-panel"><header><h2>Store operations</h2><p>Import data into your inventory system.</p></header>
        <div className="woo-operation-list">{actions.map(({ title, description, icon: Icon, label, run }) => <article key={title}>
          <span className="woo-icon"><Icon size={17} /></span><div><h3>{title}</h3><p>{description}</p></div>
          <button className="button button-quiet" disabled={!connected || busy} onClick={run}>{busy ? 'Working…' : label}</button>
        </article>)}</div>
      </section>
    </>}
    <section className="woo-catalog"><header><div><h2>{catalogOnly ? 'Website catalog' : 'Store catalog'}</h2><p>Product details, pricing, stock and vehicle fitment.</p></div>
      <button className="button button-quiet" disabled={!connected || managerLoading} onClick={showCatalog}><RefreshCw size={14} /> {managerLoaded ? 'Refresh products' : 'View products'}</button></header>
      {managerLoaded && <>
        {!catalogOnly && <label className="woo-search"><Search size={15} /><input value={managerSearch} onChange={event => { setManagerSearch(event.target.value); setManagerPage(1); }} placeholder="Search by name or SKU" /></label>}
        {managerError && <p className="form-error woo-manager-error" role="alert">{managerError}</p>}
        <div className="woo-catalog-scroll"><table className="woo-catalog-table"><thead><tr><th>Product</th><th>Fitment</th><th>Price</th><th>Status</th><th>Stock</th><th><span className="woo-sr-only">Store page</span></th></tr></thead><tbody>
          {storeProducts.map(product => <tr key={product.id}><td><div className="woo-product-identity"><span className="woo-thumb">{product.image?.src ? <img src={product.image.src} alt={product.image.alt || product.name} loading="lazy" /> : <Box size={18} />}</span><div><strong>{product.name}</strong><small>{product.sku || 'No SKU'} · ID {product.id}</small></div></div></td>
            <td>{product.ymmDetails?.length ? <div className="woo-fitment-lines">{product.ymmDetails.map((detail, index) => <span key={`${detail}-${index}`}>{detail}</span>)}</div> : <small>Not available</small>}</td>
            <td className="woo-price">{fmt(product.regularPrice)}{product.salePrice > 0 && <small>Sale {fmt(product.salePrice)}</small>}</td>
            <td><span className={`woo-badge ${product.status === 'publish' ? 'woo-badge-ok' : ''}`}>{product.status}</span></td>
            <td>{product.manageStock ? `${product.stockQuantity ?? 0} units` : product.stockStatus}</td>
            <td>{product.permalink && <a className="woo-store-link" href={product.permalink} target="_blank" rel="noreferrer">View <ArrowRight size={13} /></a>}</td></tr>)}
          {!storeProducts.length && <tr><td colSpan="6" className="woo-empty">{managerLoading ? 'Loading products…' : !connected ? 'Connect the store to view products.' : 'No products found.'}</td></tr>}
        </tbody></table></div>
        <footer className="woo-pagination"><span>Page {managerPage} · 25 products per request</span><div><button className="button button-quiet button-small" disabled={managerPage <= 1 || managerLoading} onClick={() => setManagerPage(n => Math.max(1, n - 1))}>Previous</button><button className="button button-quiet button-small" disabled={!managerHasMore || managerLoading} onClick={() => setManagerPage(n => n + 1)}>Next</button></div></footer>
      </>}
    </section>
    {!catalogOnly && <p className="woo-note"><Shield size={15} /> Store data stays read-only. Processing orders enter the packing workflow and cancelled orders enter follow-up.</p>}
  </div>;
}
