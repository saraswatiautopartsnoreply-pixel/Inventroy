import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Activity, Link2, Search, Trash2, ShoppingCart, FileSpreadsheet, Printer, CarFront } from 'lucide-react';
import { productGstRate } from '../../../shared/gst.js';
import { productDisplayName, fmt, availableFor } from '../../utils/app-constants.js';
import { Modal } from '../Modal.jsx';
import { startFitmentResearch, checkFitmentNumber, FitmentResearchModal } from '../fitment/FitmentResearchModal.jsx';

export function AlternativesModal({ product, products, loading, error, onClose, onSell, onAddToCart, canSell, allowZeroStockSales, onEdit, onDelete, onPrintLabel, onLocalFitment, canViewFitment }) {
  const [contextMenu, setContextMenu] = useState(null);
  const [fitmentResearch, setFitmentResearch] = useState(null);
  const fitmentRequestRef = useRef({ runId: 0, busy: false });
  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = (event) => { if (event.type === 'keydown' && event.key !== 'Escape') return; setContextMenu(null); };
    window.addEventListener('click', close); window.addEventListener('keydown', close);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', close); };
  }, [contextMenu]);
  const openContextMenu = (event, part) => {
    event.preventDefault();
    const width = 260; const height = 200; const gap = 10;
    const x = event.clientX + width + gap <= window.innerWidth ? event.clientX + gap : Math.max(8, event.clientX - width - gap);
    const y = event.clientY + height + gap <= window.innerHeight ? event.clientY + gap : Math.max(8, event.clientY - height - gap);
    setContextMenu({ product: part, x, y });
  };
  const searchFitment = part => startFitmentResearch(part, fitmentRequestRef, setFitmentResearch);
  const alternatives = [...new Map([product, ...products.filter((item) => item.id !== product.id)].map((item) => [item.id, item])).values()];
  return <><Modal title="OE number alternatives" onClose={onClose} wide>
    <div className="oe-modal-intro"><div className="oe-symbol"><Link2 size={19} /></div><div><strong>{productDisplayName(product)}</strong><p>Matching OE number{product.oe.length === 1 ? '' : 's'}: {product.oe.join(' · ') || 'None added'}</p>{canSell && <button className="button button-primary button-small" onClick={() => onAddToCart(product)}><ShoppingCart size={14} /> Add to cart</button>}{canViewFitment && <button className="button button-quiet button-small" onClick={() => { onClose(); onLocalFitment(product); }}><CarFront size={14} /> Local Fitment</button>}</div></div>
    <div className="alternatives-list">{loading ? <div className="alternative-loading" role="status"><Activity size={18} /><span>Loading all parts with matching OE numbers…</span></div> : error ? <div className="form-error" role="alert">{error}</div> : alternatives.length ? <>
      <div className="alternative-heading" aria-hidden="true"><span>Part</span><span>Category</span><span>Available</span><span>Price</span><span>Action</span></div>
      {alternatives.map((alt) => {
      const stock = availableFor(alt);
      const stockLocations = alt.locations.filter((location) => Number(location.qty || 0) - Number(location.reserved || 0) > 0);
      return <div className="alternative-row" key={alt.id} onContextMenu={(event) => openContextMenu(event, alt)}>
        <div className="alternative-main"><strong>{productDisplayName(alt)}</strong><span>{alt.brand} <i>·</i> {alt.sku}</span></div>
        <div className="alternative-category">{alt.category || 'Uncategorised'}</div>
        <div className="alternative-stock"><strong className={stock ? 'stock-good' : 'stock-zero'}>{stock} {alt.unit || 'PCS'}</strong><span>{stockLocations.map((location) => `${location.warehouse || 'Unassigned'}${location.rack ? ` · ${location.rack}` : ''}`).join(', ') || 'No available stock'}</span></div>
        <div className="alternative-price">{fmt(alt.price)}<small>{alt.priceIncludesGst ? 'GST included' : `plus ${productGstRate(alt.gstRate)}% GST`}</small></div>
        {canSell && <div className="alternative-actions"><button className="button button-quiet" onClick={() => onAddToCart(alt)} title={`Add ${productDisplayName(alt)} to cart`}><ShoppingCart size={14} /> Add to cart</button><button className={`button ${stock || allowZeroStockSales ? 'button-primary' : 'button-quiet'}`} disabled={!stock && !allowZeroStockSales} onClick={() => { onSell(alt); onClose(); }} title={stock ? `Sell ${productDisplayName(alt)}` : allowZeroStockSales ? 'Create a backorder sale' : 'No available stock'}><ShoppingCart size={14} />{stock ? 'Sell' : allowZeroStockSales ? 'Backorder' : 'Out of stock'}</button></div>}
      </div>;
    })}</> : <div className="empty-state"><Link2 size={22} /><strong>No alternatives yet</strong><span>Add the same OE number to another product to link them.</span></div>}</div>
    <footer className="modal-actions"><span className="helper-text">Prices and availability update with inventory.</span><button className="button button-primary" onClick={onClose}>Done</button></footer>
  </Modal>{contextMenu && createPortal(<div className="inventory-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" onClick={(event) => event.stopPropagation()}>{canViewFitment && <button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onLocalFitment(part); }}><CarFront size={15} /> Local Fitment</button>}<button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); searchFitment(part); }}><Search size={15} /> AI fitment research</button><button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onPrintLabel(part); }}><Printer size={15} /> Print product label</button>{onEdit && <button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onEdit(part); }}><FileSpreadsheet size={15} /> Edit product</button>}{onDelete && <button role="menuitem" className="context-delete" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onDelete(part); }}><Trash2 size={15} /> Delete product</button>}</div>, document.body)}{fitmentResearch && <FitmentResearchModal research={fitmentResearch} onCheck={index => checkFitmentNumber(fitmentResearch, index, fitmentRequestRef, setFitmentResearch)} onClose={() => { fitmentRequestRef.current.runId += 1; fitmentRequestRef.current.busy = false; setFitmentResearch(null); }} />}</>;
}
