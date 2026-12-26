import { useEffect, useState } from 'react';
import { productDisplayName, availableFor } from '../../utils/app-constants.js';
import { api } from '../../services/api.js';

export function CartProductPicker({ products, value, warehouse, excludeSkus = [], onChoose }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const selected = products.find((product) => product.sku === value);
  useEffect(() => {
    const query = term.trim();
    if (query.length < 2) { setResults([]); setSearching(false); return undefined; }
    let active = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const response = await api(`/products/search?q=${encodeURIComponent(query)}&warehouse=all&stock=all&category=all&carType=all&page=1`);
        if (active) setResults(response.items || []);
      } catch {
        if (active) setResults(products.filter((product) => [product.sku, product.name, product.brand, product.barcode, ...(product.oe || [])].some((field) => String(field || '').toLowerCase().includes(query.toLowerCase()))));
      } finally { if (active) setSearching(false); }
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [term, products]);
  const uniqueResults = results.filter((product) => product.sku === value || !excludeSkus.includes(product.sku));
  return <div className="cart-product-picker">
    <input aria-label="Search product by name, SKU or OE number" required={!value} value={term} onChange={(event) => setTerm(event.target.value)} placeholder={selected ? `Selected: ${productDisplayName(selected)} · ${selected.sku}` : 'Search part, SKU or OE number'} />
    <small>{selected ? `${productDisplayName(selected)} · ${selected.sku} · ${availableFor(selected, warehouse)} available` : 'Search and choose a product'}</small>
    {term.trim().length >= 2 && <div className="cart-product-results">{searching ? <span>Searching…</span> : uniqueResults.length ? uniqueResults.map((product) => <button type="button" key={product.sku} onClick={() => { onChoose(product); setTerm(''); setResults([]); }}><strong>{productDisplayName(product)}</strong><small>{product.sku} · {product.brand || 'No brand'} · {availableFor(product, warehouse)} available</small></button>) : <span>{results.length ? 'This part is already in the cart' : 'No matching parts'}</span>}</div>}
  </div>;
}
