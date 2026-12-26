import { ArrowRight, Trash2, ShoppingCart } from 'lucide-react';
import { productGstRate } from '../../../shared/gst.js';
import { productDisplayName, fmt, gstTotal, availableFor } from '../../utils/app-constants.js';
import { Modal } from '../Modal.jsx';

export function ShoppingCartModal({ items, warehouse = 'all', onClose, onQuantity, onRemove, onCheckout }) {
  const itemCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const estimate = items.reduce((sum, item) => sum + gstTotal(Number(item.product.price || 0), Boolean(item.product.priceIncludesGst), productGstRate(item.product.gstRate)) * Number(item.quantity || 0), 0);
  return <Modal title={`Your cart · ${itemCount} item${itemCount === 1 ? '' : 's'}`} onClose={onClose} wide className="shopping-cart-modal">
    {!items.length ? <div className="shopping-cart-empty"><span className="cart-empty-icon"><ShoppingCart size={25} /></span><strong>Your cart is empty</strong><span>Search inventory and add parts for this buyer.</span><button className="button button-quiet" onClick={onClose}>Continue shopping</button></div> : <div className="shopping-cart-content">
      <div className="shopping-cart-summary"><div><span>Order draft</span><strong>{items.length} product line{items.length === 1 ? '' : 's'} · {itemCount} unit{itemCount === 1 ? '' : 's'}</strong></div><small>Review quantities before entering buyer and payment details.</small></div>
      <div className="shopping-cart-items">{items.map(({ product, quantity }) => <article className="shopping-cart-item" key={product.sku}><div className="shopping-cart-product"><strong>{productDisplayName(product)}</strong><small>{product.brand || '—'} · SKU {product.sku}</small><small>{fmt(product.price || 0)} {product.priceIncludesGst ? `GST ${productGstRate(product.gstRate)}% included` : `+ ${productGstRate(product.gstRate)}% GST`} · {availableFor(product, warehouse)} available{warehouse !== 'all' ? ` at ${warehouse}` : ''}</small></div><div className="shopping-cart-quantity"><button type="button" aria-label={`Decrease ${product.sku} quantity`} disabled={quantity <= 1} onClick={() => onQuantity(product.sku, quantity - 1)}>−</button><span>{quantity}</span><button type="button" aria-label={`Increase ${product.sku} quantity`} onClick={() => onQuantity(product.sku, quantity + 1)}>+</button></div><strong className="shopping-cart-line-total">{fmt(gstTotal(Number(product.price || 0), Boolean(product.priceIncludesGst), productGstRate(product.gstRate)) * Number(quantity || 0))}</strong><button className="icon-button cart-remove-button" type="button" aria-label={`Remove ${product.sku}`} onClick={() => onRemove(product.sku)}><Trash2 size={15} /></button></article>)}</div>
      <footer className="shopping-cart-footer"><div><span>Estimated total at catalog prices</span><strong>{fmt(estimate)}</strong><small>Final prices, GST, buyer details and payment are confirmed at checkout.</small></div><button className="button button-primary" onClick={onCheckout}>Proceed to checkout <ArrowRight size={15} /></button></footer>
    </div>}
  </Modal>;
}
