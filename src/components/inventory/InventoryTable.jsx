import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Search, Trash2, ShoppingCart, FileSpreadsheet, Printer, CarFront } from 'lucide-react';
import { inventoryWarehouseStock } from '../../inventory-stock.js';
import { productDisplayName } from '../../utils/app-constants.js';
import { startFitmentResearch, checkFitmentNumber, FitmentResearchModal } from '../fitment/FitmentResearchModal.jsx';

export function InventoryTable({ products, allProducts, warehouseFilter, canEdit, canViewFitment, onLocalFitment, canSell, allowZeroStockSales, page, pageSize, total, loading, localSearch, onPageChange, searching, onEdit, onAlternatives, onSell, onAddToCart, onDelete, onPrintLabel }) {
  const [contextMenu, setContextMenu] = useState(null);
  const [fitmentResearch, setFitmentResearch] = useState(null);
  const fitmentRequestRef = useRef({ runId: 0, busy: false });
  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = (event) => { if (event.type === 'keydown' && event.key !== 'Escape') return; setContextMenu(null); };
    window.addEventListener('click', close); window.addEventListener('keydown', close);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', close); };
  }, [contextMenu]);
  const openContextMenu = (event, product) => {
    if (!canEdit && !canViewFitment) return;
    event.preventDefault();
    const width = 260; const height = 200; const gap = 10;
    const x = event.clientX + width + gap <= window.innerWidth ? event.clientX + gap : Math.max(8, event.clientX - width - gap);
    const y = event.clientY + height + gap <= window.innerHeight ? event.clientY + gap : Math.max(8, event.clientY - height - gap);
    setContextMenu({ product, x, y });
  };
  const searchFitment = product => startFitmentResearch(product, fitmentRequestRef, setFitmentResearch);
  return <section className="table-region"><div className="table-scroll"><table className="inventory-table"><colgroup><col className="inventory-col-product" /><col className="inventory-col-sku" /><col className="inventory-col-oe" /><col className="inventory-col-brand" /><col className="inventory-col-category" /><col className="inventory-col-stock" /><col className="inventory-col-actions" /></colgroup><thead><tr><th>Product</th><th>SKU</th><th>OE</th><th>Brand</th><th>Category</th><th>Stock by warehouse</th><th>Action</th></tr></thead><tbody>{products.map((product) => {
    const qty = product.locations.filter((location) => warehouseFilter === 'all' || location.warehouse === warehouseFilter).reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
    const displayName = productDisplayName(product);
    return <tr key={product.id} className="inventory-product-row" tabIndex={0} onClick={() => onAlternatives(product, allProducts)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onAlternatives(product, allProducts); } }} onContextMenu={(event) => openContextMenu(event, product)}>
      <td className="product-cell"><button className="product-name" onClick={(event) => { event.stopPropagation(); onAlternatives(product, allProducts); }} title="View OE alternatives">{displayName}</button></td>
      <td className="mono sku-cell" title={product.sku}>{product.sku || '—'}</td><td className="mono oe-value" title={product.oe.join(', ')}>{product.oe.join(', ') || '—'}</td><td className="brand-cell" title={product.brand}>{product.brand || '—'}</td><td className="category-cell" title={product.category || ''}>{product.category || 'Uncategorised'}</td><td className="warehouse-stock-cell"><WarehouseStock product={product} warehouseFilter={warehouseFilter} /></td>
    <td className="inventory-actions">{canSell && <><button className="row-action cart-row-action" onClick={(event) => { event.stopPropagation(); onAddToCart(product); }} aria-label={`Add ${displayName} to cart`} title="Add to cart"><ShoppingCart size={15} /></button><button className="row-action sell-action" disabled={qty <= 0 && !allowZeroStockSales} onClick={(event) => { event.stopPropagation(); onSell(product); }} title={qty <= 0 && !allowZeroStockSales ? 'Zero-stock sales are disabled in System settings' : 'Sell ' + displayName}><span>Sell</span></button></>}</td></tr>;
  })}{!products.length && <tr><td className="no-results" colSpan="7">{loading ? <><strong>Searching products…</strong><span>Please wait for matching products.</span></> : <><Search size={20} /><strong>No matching products</strong><span>Try a different SKU, OE number, barcode or warehouse filter.</span></>}</td></tr>}</tbody></table></div><footer className="table-footer"><span>{localSearch ? 'Showing matches from this page; full catalog search is temporarily unavailable.' : <>Showing <strong>{total ? ((page - 1) * pageSize + 1).toLocaleString('en-IN') + ' to ' + Math.min(page * pageSize, total).toLocaleString('en-IN') : '0'}</strong> of <strong>{total.toLocaleString('en-IN')}</strong> products{searching ? ' matching search' : ''}</>}</span><div className="pagination"><button className="page-arrow" disabled={page <= 1 || localSearch || loading} aria-label="Previous page" onClick={() => onPageChange((value) => Math.max(1, value - 1))}><ChevronLeft size={17} /></button><button className="page-current">{page}</button><button className="page-arrow" disabled={page * pageSize >= total || localSearch || loading} aria-label="Next page" onClick={() => onPageChange((value) => value + 1)}><ChevronRight size={17} /></button></div></footer>{contextMenu && createPortal(<div className="inventory-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" onClick={(event) => event.stopPropagation()}>{canViewFitment && <button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); onLocalFitment(product); }}><CarFront size={15} /> Local Fitment</button>}<button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); searchFitment(product); }}><Search size={15} /> AI fitment research</button>{canEdit && <button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); onPrintLabel(product); }}><Printer size={15} /> Print product label</button>}{canEdit && <><button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); onEdit(product); }}><FileSpreadsheet size={15} /> Edit product</button>{onDelete && <button role="menuitem" className="context-delete" onClick={() => { const product = contextMenu.product; setContextMenu(null); onDelete(product); }}><Trash2 size={15} /> Delete product</button>}</>}</div>, document.body)}{fitmentResearch && <FitmentResearchModal research={fitmentResearch} onCheck={index => checkFitmentNumber(fitmentResearch, index, fitmentRequestRef, setFitmentResearch)} onClose={() => { fitmentRequestRef.current.runId += 1; fitmentRequestRef.current.busy = false; setFitmentResearch(null); }} />}</section>;
}

function WarehouseStock({ product, warehouseFilter }) {
  const stock = inventoryWarehouseStock(product.locations, warehouseFilter);
  if (!stock.length) return <span className="warehouse-stock-empty">—</span>;
  return <div className="warehouse-stock-list">{stock.map(({ warehouse, quantity, racks }) => {
    const status = quantity < 0 ? 'qty-backorder' : quantity === 0 ? 'qty-zero' : quantity <= Number(product.reorderPoint || 5) ? 'qty-low' : 'qty-good';
    const details = racks.map(({ rack, available }) => `${rack === 'BACKORDER' ? 'Backorder' : rack || 'No rack'}: ${available}`).join(' · ');
    return <span key={warehouse} className={`warehouse-stock-item ${status}`} title={`${warehouse}: ${quantity} ${product.unit || 'PCS'} available · ${details}`}><b>{warehouse}</b> <span>{quantity}</span></span>;
  })}</div>;
}
