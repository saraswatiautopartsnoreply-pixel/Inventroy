import { useState } from 'react';
import { Modal } from '../Modal.jsx';
import { openInvoicePreview } from './invoice-preview.js';

export function InvoicePrintOptions({ element, items, loadCompactItems, onClose }) {
  const [compact, setCompact] = useState(false);
  const [compactItems, setCompactItems] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const prepare = async () => {
    setCompact(true); setError('');
    if (compactItems) return;
    setLoading(true);
    try { setCompactItems(loadCompactItems ? await loadCompactItems() : items); }
    catch (failure) { setError(failure.message || 'Could not load product categories.'); }
    finally { setLoading(false); }
  };
  const open = () => {
    if (!openInvoicePreview(element, { compact, items: compactItems || items })) {
      setError('Your browser blocked the new tab. Allow pop-ups for this site and try again.');
      return;
    }
    onClose();
  };
  return <Modal title="Invoice print options" onClose={onClose}>
    <div className="invoice-print-options">
      <label><input type="checkbox" checked={compact} disabled={loading}
        onChange={event => event.target.checked ? prepare() : setCompact(false)} />
        <span><strong>Brand and category only</strong><small>Hide product names, part numbers and SKUs in the printed item descriptions.</small></span>
      </label>
      {loading && <p role="status">Loading product categories…</p>}
      {error && <p className="form-error" role="alert">{error} {compact && !compactItems && !loading &&
        <button type="button" className="text-button" onClick={prepare}>Retry</button>}</p>}
    </div>
    <footer className="modal-actions">
      <button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
      <button type="button" className="button button-primary" disabled={loading || (compact && !compactItems)} onClick={open}>Open print preview</button>
    </footer>
  </Modal>;
}
