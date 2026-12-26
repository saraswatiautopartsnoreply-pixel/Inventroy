import { useEffect, useId, useState } from 'react';
import { Search } from 'lucide-react';

export function PurchaseProductSearch({ api, onSelect, value: query, onChange, selectedSku }) {
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState('');
  const id = useId();
  useEffect(() => {
    const value = query.trim();
    if (value.length < 2 || !open) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus('loading');
      try {
        const result = await api('/products/search?' + new URLSearchParams({ q: value, mode: 'product' }), { signal: controller.signal });
        if (!controller.signal.aborted) { setResults((result.items || []).slice(0, 8)); setStatus('ready'); }
      } catch {
        if (!controller.signal.aborted) { setResults([]); setStatus('error'); }
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, query, open]);
  const select = product => {
    onSelect(product); setResults([]); setOpen(false); setActive(-1); setStatus('');
  };
  const visible = open && query.trim().length >= 2;
  return <div className="purchase-product-search">
    <label className="field" htmlFor={id}><span>SKU / search inventory</span>
      <div className="purchase-search-input"><Search size={16} /><input id={id} role="combobox" aria-autocomplete="list"
        aria-expanded={visible} aria-controls={id + '-results'} aria-activedescendant={active >= 0 ? id + '-option-' + active : undefined}
        required maxLength={80} value={query} placeholder="Search SKU, OE, name or brand"
        onFocus={() => { if (query !== selectedSku) setOpen(true); }} onBlur={() => {
          const exact = results.find(product => String(product.sku).toUpperCase() === query.trim().toUpperCase());
          if (exact && !selectedSku) select(exact);
          else { setOpen(false); setActive(-1); }
        }}
        onChange={event => { onChange(event.target.value); setResults([]); setStatus(''); setActive(-1); setOpen(true); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { setOpen(false); setActive(-1); }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); setOpen(true);
            if (results.length) setActive(index => event.key === 'ArrowDown' ? Math.min(index + 1, results.length - 1) : Math.max(index - 1, 0));
          }
          if (event.key === 'Enter' && visible) {
            event.preventDefault();
            if (results[active >= 0 ? active : 0]) select(results[active >= 0 ? active : 0]);
          }
        }} /></div>
    </label>
    {visible && <div className="purchase-search-results" id={id + '-results'} role="listbox" aria-label="Inventory products">
      {results.map((product, index) => <button type="button" role="option" aria-selected={index === active}
        id={id + '-option-' + index} key={product.id || product.sku} onMouseDown={event => event.preventDefault()}
        onClick={() => select(product)}><strong>{product.brand} {product.sku}</strong><small>{product.name || 'Unnamed product'} · {product.category || 'General'}</small></button>)}
      {!results.length && <p role="status">{status === 'error' ? 'Search failed. Try again or enter a new SKU manually.' : status === 'ready' ? 'No matches. Enter the new product details below.' : 'Searching inventory…'}</p>}
    </div>}
  </div>;
}
