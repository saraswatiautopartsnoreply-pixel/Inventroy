import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Search, Trash2, ShoppingCart, FileSpreadsheet, Printer, CarFront, MoreHorizontal } from 'lucide-react';
import { inventoryWarehouseStock } from '../../inventory-stock.js';
import { productDisplayName } from '../../utils/app-constants.js';
import { startFitmentResearch, checkFitmentNumber, FitmentResearchModal } from '../fitment/FitmentResearchModal.jsx';

export function InventoryTable({ products, allProducts, warehouseFilter, canEdit, canViewFitment, onLocalFitment, canSell, allowZeroStockSales, page, pageSize, total, loading, localSearch, onPageChange, searching, onEdit, onAlternatives, onSell, onAddToCart, onDelete, onPrintLabel }) {
  const [contextMenu, setContextMenu] = useState(null);
  const [fitmentResearch, setFitmentResearch] = useState(null);
  const fitmentRequestRef = useRef({ runId: 0, busy: false });
  const menuRef = useRef(null);
  const openerRef = useRef(null);
  useEffect(() => {
    if (!contextMenu) return undefined;
    menuRef.current?.querySelector('button')?.focus();
    const close = () => setContextMenu(null);
    const keydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault(); setContextMenu(null); openerRef.current?.focus();
      }
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', keydown);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('resize', close);
    };
  }, [contextMenu]);
  const openMenu = (event, product, fromButton = false) => {
    if (!canEdit && !canViewFitment && !onDelete) return;
    event.preventDefault(); event.stopPropagation();
    const rect = fromButton ? event.currentTarget.getBoundingClientRect() : null;
    openerRef.current = fromButton ? event.currentTarget : null;
    const x = rect ? rect.right - 220 : event.clientX;
    const y = rect ? rect.bottom + 4 : event.clientY;
    setContextMenu({ product, x: Math.max(8, Math.min(x, window.innerWidth - 228)), y: Math.max(8, Math.min(y, window.innerHeight - 210)) });
  };
  const menuKeys = event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) return;
    if (event.key === 'Tab') { setContextMenu(null); openerRef.current?.focus(); return; }
    event.preventDefault();
    const buttons = [...menuRef.current.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  const runAction = action => {
    const product = contextMenu.product;
    setContextMenu(null);
    action(product);
  };
  const searchFitment = product => startFitmentResearch(product, fitmentRequestRef, setFitmentResearch);
  return <section className="table-region inventory-register" aria-label="Product inventory">
    <header className="inventory-register-heading">
      <h2>{localSearch ? 'Local search results' : 'Product register'}</h2>
      <span className="inventory-result-count">{total.toLocaleString('en-IN')} {total === 1 ? 'product' : 'products'}</span>
    </header>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable product inventory">
      <table className="inventory-table" role="table" aria-label="Products and warehouse stock">
        <colgroup><col className="inventory-col-product" /><col className="inventory-col-identifiers" /><col className="inventory-col-category" /><col className="inventory-col-stock" /><col className="inventory-col-actions" /></colgroup>
        <thead><tr><th scope="col">Product</th><th scope="col">Part identifiers</th><th scope="col">Category</th><th scope="col">Available stock</th><th scope="col">Actions</th></tr></thead>
        <tbody>{products.map(product => {
          const qty = (product.locations || []).filter(location => warehouseFilter === 'all' || location.warehouse === warehouseFilter)
            .reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
          const displayName = productDisplayName(product);
          const brand = String(product.brand || '').trim();
          const brandInName = brand && displayName.toLowerCase().startsWith(brand.toLowerCase() + ' ');
          const oe = (product.oe || []).join(', ');
          return <tr key={product.id} className="inventory-product-row" onClick={() => onAlternatives(product, allProducts)} onContextMenu={event => openMenu(event, product)}>
            <td className="product-cell"><button className="product-name" onClick={event => { event.stopPropagation(); onAlternatives(product, allProducts); }} title="View product and OE alternatives">{displayName}</button>
              <small className={`inventory-cell-secondary${brandInName ? ' redundant-brand' : ''}`}>{brand || 'Brand not specified'}</small></td>
            <td className="inventory-identifiers"><div><span>SKU</span><code title={product.sku}>{product.sku || '—'}</code></div>
              <div><span>OE</span><code title={oe}>{oe || '—'}</code></div></td>
            <td className="category-cell" title={product.category || ''}>{product.category || 'Uncategorised'}</td>
            <td className="warehouse-stock-cell"><WarehouseStock product={product} warehouseFilter={warehouseFilter} /></td>
            <td className="inventory-actions">
              {canSell && <><button type="button" className="row-action cart-row-action" onClick={event => { event.stopPropagation(); onAddToCart(product); }} aria-label={`Add ${displayName} to cart`} title="Add to cart"><ShoppingCart size={16} /></button>
                <button type="button" className="row-action sell-action" disabled={qty <= 0 && !allowZeroStockSales} onClick={event => { event.stopPropagation(); onSell(product); }} title={qty <= 0 && !allowZeroStockSales ? 'Zero-stock sales are disabled in System settings' : 'Sell ' + displayName}>Sell</button></>}
              {(canEdit || canViewFitment || onDelete) && <button type="button" className="row-action inventory-more" aria-label={`More actions for ${displayName}`} aria-haspopup="menu" aria-expanded={contextMenu?.product.id === product.id} onClick={event => openMenu(event, product, true)}><MoreHorizontal size={18} /></button>}
            </td>
          </tr>;
        })}
        {!products.length && <tr><td className="no-results" colSpan={5}>{loading ? <><strong>Searching products…</strong><span>Please wait for matching products.</span></> : <><Search size={20} /><strong>No matching products</strong><span>Try a different SKU, OE number, barcode or warehouse filter.</span></>}</td></tr>}</tbody>
      </table>
    </div>
    <footer className="table-footer"><span>{localSearch ? 'Showing matches from this page; full catalog search is temporarily unavailable.' : <>Showing <strong>{total ? ((page - 1) * pageSize + 1).toLocaleString('en-IN') + ' to ' + Math.min(page * pageSize, total).toLocaleString('en-IN') : '0'}</strong> of <strong>{total.toLocaleString('en-IN')}</strong> products{searching ? ' matching search' : ''}</>}</span>
      <div className="pagination"><button type="button" className="page-arrow" disabled={page <= 1 || localSearch || loading} aria-label="Previous page" onClick={() => onPageChange(value => Math.max(1, value - 1))}><ChevronLeft size={17} /></button>
        <span className="page-current" aria-label={`Current page ${page}`}>{page}</span><button type="button" className="page-arrow" disabled={page * pageSize >= total || localSearch || loading} aria-label="Next page" onClick={() => onPageChange(value => value + 1)}><ChevronRight size={17} /></button></div>
    </footer>
    {contextMenu && createPortal(<div ref={menuRef} className="inventory-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" onKeyDown={menuKeys} onClick={event => event.stopPropagation()}>
      {canEdit && <button role="menuitem" onClick={() => runAction(onEdit)}><FileSpreadsheet size={15} /> Edit product</button>}
      {canViewFitment && <button role="menuitem" onClick={() => runAction(onLocalFitment)}><CarFront size={15} /> Local Fitment</button>}
      <button role="menuitem" onClick={() => runAction(searchFitment)}><Search size={15} /> AI fitment research</button>
      {canEdit && <button role="menuitem" onClick={() => runAction(onPrintLabel)}><Printer size={15} /> Print product label</button>}
      {onDelete && <button role="menuitem" className="context-delete" onClick={() => runAction(onDelete)}><Trash2 size={15} /> Delete product</button>}
    </div>, document.body)}
    {fitmentResearch && <FitmentResearchModal research={fitmentResearch} onCheck={index => checkFitmentNumber(fitmentResearch, index, fitmentRequestRef, setFitmentResearch)} onClose={() => { fitmentRequestRef.current.runId += 1; fitmentRequestRef.current.busy = false; setFitmentResearch(null); }} />}
  </section>;
}

function WarehouseStock({ product, warehouseFilter }) {
  const stock = inventoryWarehouseStock(product.locations, warehouseFilter);
  if (!stock.length) return <span className="warehouse-stock-empty">No stock location</span>;
  return <div className="warehouse-stock-list">{stock.map(({ warehouse, quantity, racks }) => {
    const status = quantity < 0 ? 'qty-backorder' : quantity === 0 ? 'qty-zero' : quantity <= Number(product.reorderPoint || 5) ? 'qty-low' : 'qty-good';
    const details = racks.map(({ rack, available }) => `${rack === 'BACKORDER' ? 'Backorder' : rack || 'No rack'}: ${available}`).join(' · ');
    return <span key={warehouse} className={`warehouse-stock-item ${status}`} title={`${warehouse}: ${quantity} ${product.unit || 'PCS'} · ${details}`} aria-label={`${warehouse}: ${quantity} available`}>
      <b>{warehouse}</b><span>{quantity}</span></span>;
  })}</div>;
}
