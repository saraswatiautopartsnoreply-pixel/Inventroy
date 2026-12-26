import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Box, Search, Shield, PlugZap } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';
import { api } from '../services/api.js';

export function WooCommercePage({ status, busy, canImportCatalog, onRefresh, onAction, onImportOrders, catalogOnly = false, searchQuery = '' }) {
  const configured = status?.configured; const connected = status?.connected;
  const [storeProducts, setStoreProducts] = useState([]); const [managerLoaded, setManagerLoaded] = useState(catalogOnly);
  const [managerPage, setManagerPage] = useState(1); const [managerSearch, setManagerSearch] = useState(catalogOnly ? searchQuery : ''); const [managerHasMore, setManagerHasMore] = useState(false);
  const [managerLoading, setManagerLoading] = useState(false); const [managerError, setManagerError] = useState('');
  useEffect(() => { if (catalogOnly) { setManagerLoaded(true); setManagerSearch(searchQuery); setManagerPage(1); } }, [catalogOnly, searchQuery]);
  useEffect(() => {
    if (!managerLoaded || !connected) return undefined;
    let active = true; setManagerLoading(true); setManagerError('');
    const timer = window.setTimeout(() => {
      api(`/integrations/woocommerce/products?page=${managerPage}&search=${encodeURIComponent(managerSearch.trim())}`)
        .then((result) => { if (active) { setStoreProducts(result.items); setManagerHasMore(result.hasMore); } })
        .catch((failure) => { if (active) setManagerError(failure.message); })
        .finally(() => { if (active) setManagerLoading(false); });
    }, managerSearch ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [managerLoaded, connected, managerPage, managerSearch]);
  return <>{!catalogOnly && <><section className="page-heading"><div><h1>WooCommerce</h1><p>Read your store catalog and send website orders to the warehouse packing queue.</p></div><button className="button button-quiet" onClick={onRefresh}><Activity size={15} /> Test connection</button></section>
    <section className="woo-connect-panel"><div className="woo-connection-mark"><PlugZap size={23} /></div><div className="woo-connection-copy"><h2>{connected ? 'WooCommerce connected' : configured ? 'Connection could not be verified' : 'Connect a WooCommerce store'}</h2><p>{configured ? status.storeUrl : 'Add your store URL and read-only REST API keys to the server environment. Credentials stay on the server.'}</p><span className={`connection-state ${connected ? 'connected' : 'not-connected'}`}><i /> {connected ? status.message || 'Connected and ready' : status?.connectionError || 'Not connected'}</span></div></section>
    <div className="woo-actions woo-read-actions">{canImportCatalog && <article><h3>Import catalog</h3><p>Read product names, SKUs, brands, OE numbers and prices into Saraswati Inventory System.</p><button className="button button-primary" disabled={!connected || busy} onClick={() => onAction('products/pull')}>{busy ? 'Syncing...' : 'Pull products from store'}</button></article>}<article><h3>Processing orders</h3><p>Read only orders currently marked Processing and add them to the warehouse packing queue.</p><button className="button button-primary" disabled={!connected || busy} onClick={() => onImportOrders('processing')}>{busy ? 'Syncing...' : 'Import processing orders'}</button></article><article><h3>Cancelled orders</h3><p>Read cancelled orders into a separate follow-up list so sales can contact customers.</p><button className="button button-quiet" disabled={!connected || busy} onClick={() => onImportOrders('cancelled')}>{busy ? 'Syncing...' : 'Import cancelled orders'}</button></article></div></>}
    {catalogOnly && <section className="page-heading"><div><h1>Website products</h1><p>Search the read-only WooCommerce product catalog.</p></div></section>}
    <section className="woo-product-manager"><header><div><h2>{catalogOnly ? 'Website catalog' : 'Store catalog'}</h2><p>Read-only product details, images, pricing, inventory status and available Year / Make / Model fitment data.</p></div><button className="button button-quiet" disabled={!connected || managerLoading} onClick={() => { setManagerLoaded(true); setManagerPage(1); }}><Activity size={14} /> {managerLoaded ? 'Refresh products' : 'View products'}</button></header>
      {managerLoaded && <>{!catalogOnly && <label className="woo-product-search"><Search size={15} /><input value={managerSearch} onChange={(event) => { setManagerSearch(event.target.value); setManagerPage(1); }} placeholder="Search store products by name or SKU" /></label>}
        {managerError && <p className="form-error woo-manager-error">{managerError}</p>}
        <div className="woo-product-table-wrap"><table className="woo-product-table"><thead><tr><th>Image</th><th>Product / SKU</th><th>YMM / fitment</th><th>Price</th><th>Status</th><th>Stock</th><th>Store page</th></tr></thead><tbody>{storeProducts.map((product) => <tr key={product.id}><td><div className="woo-product-image">{product.image?.src ? <img src={product.image.src} alt={product.image.alt || product.name} loading="lazy" /> : <Box size={18} aria-label="No product image" />}</div></td><td><strong>{product.name}</strong><small>{product.sku || 'No SKU'} · ID {product.id}</small></td><td>{product.ymmDetails?.length ? <div className="woo-ymm-lines">{product.ymmDetails.map((detail, index) => <span key={`${detail}-${index}`}>{detail}</span>)}</div> : <span className="woo-no-ymm">No YMM data in WooCommerce</span>}</td><td>{fmt(product.regularPrice)}{product.salePrice > 0 && <small>Sale {fmt(product.salePrice)}</small>}</td><td><span className={`order-status ${product.status === 'publish' ? 'status-completed' : ''}`}>{product.status}</span></td><td>{product.manageStock ? `${product.stockQuantity ?? 0} units` : product.stockStatus}</td><td>{product.permalink && <a className="text-button woo-view-link" href={product.permalink} target="_blank" rel="noreferrer">View <ArrowRight size={13} /></a>}</td></tr>)}{!storeProducts.length && <tr><td colSpan="7">{managerLoading ? 'Loading WooCommerce products…' : 'No products found.'}</td></tr>}</tbody></table></div>
        <footer className="audit-pagination"><span>Page {managerPage} · 25 products per request</span><div><button className="button button-quiet button-small" disabled={managerPage <= 1 || managerLoading} onClick={() => setManagerPage((page) => Math.max(1, page - 1))}>Previous</button><button className="button button-quiet button-small" disabled={!managerHasMore || managerLoading} onClick={() => setManagerPage((page) => page + 1)}>Next</button></div></footer>
      </>}
    </section>
    {!catalogOnly && <div className="integration-note"><Shield size={16} /><p>WooCommerce stays read-only. Processing orders go to packing assignment; cancelled orders go to the sales follow-up list.</p></div>}
  </>;
}
