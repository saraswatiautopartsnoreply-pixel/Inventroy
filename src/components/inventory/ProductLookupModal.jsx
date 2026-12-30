import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FilePenLine, Search } from 'lucide-react';
import { api } from '../../services/api.js';
import { productLookupAction } from '../../utils/product-lookup.js';
import { Modal } from '../Modal.jsx';
import './product-lookup.css';

export function ProductLookupModal({ onClose, onEdit, onNew }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  async function search(page = 1) {
    const term = query.trim();
    if (term.length < 2) { setError('Enter at least 2 characters to search.'); return; }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError(''); setResult(null);
    try {
      const params = new URLSearchParams({ q: term, mode: 'product', page: String(page) });
      const found = await api('/products/search?' + params, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const action = productLookupAction(found, page);
      if (action === 'new') { onNew(); return; }
      if (action === 'edit') { onEdit(found.items[0]); return; }
      setResult(found);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || 'Product search failed. Please try again.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function changeQuery(value) {
    request.current?.abort();
    setQuery(value); setResult(null); setError(''); setLoading(false);
  }

  return <Modal title="Find product before adding" onClose={onClose} className="product-lookup-modal">
    <div className="product-lookup">
      <p>Check the catalog first to avoid duplicate entries. Search by product name, SKU or part / OE number.</p>
      <form onSubmit={event => { event.preventDefault(); search(); }}>
        <label className="field"><span>Product name or number</span>
          <input autoFocus value={query} maxLength={100} onChange={event => changeQuery(event.target.value)} placeholder="e.g. Bosch oil filter or BRK-1180" />
        </label>
        <button className="button button-primary" disabled={loading || query.trim().length < 2}><Search size={16} /> {loading ? 'Searching…' : 'Search catalog'}</button>
      </form>
      {error && <div className="form-error" role="alert">{error}</div>}
      {result && <section className="product-lookup-results" aria-label="Matching products">
        <header><strong>{result.total.toLocaleString('en-IN')} matching products</strong><span>Select a product to edit.</span></header>
        <div className="product-lookup-list">{result.items.map(product => <button type="button" key={product.id} onClick={() => onEdit(product)}>
          <span><strong>{product.name || [product.brand, product.sku].filter(Boolean).join(' ')}</strong>
            <small>{[product.sku, product.brand, ...(product.oe || []).slice(0, 3)].filter(Boolean).join(' · ')}</small></span>
          <span className="product-lookup-edit"><FilePenLine size={15} /> Edit</span>
        </button>)}</div>
        {result.total > result.pageSize && <footer>
          <button type="button" className="button button-quiet" disabled={loading || result.page <= 1} onClick={() => search(result.page - 1)}><ChevronLeft size={15} /> Previous</button>
          <span>Page {result.page} of {Math.ceil(result.total / result.pageSize)}</span>
          <button type="button" className="button button-quiet" disabled={loading || result.page * result.pageSize >= result.total} onClick={() => search(result.page + 1)}>Next <ChevronRight size={15} /></button>
        </footer>}
        <footer className="product-lookup-new"><span>None of these is the product?</span>
          <button type="button" className="button button-quiet" onClick={onNew}>Add new product</button>
        </footer>
      </section>}
      <div className="product-lookup-help" aria-live="polite">A single match opens the edit form. If no match is found, the new product form opens.</div>
    </div>
  </Modal>;
}
