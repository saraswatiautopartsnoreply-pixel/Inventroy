import { useState } from 'react';
import { Modal } from '../Modal.jsx';
import { openInvoicePreview } from './invoice-preview.js';
import { api } from '../../services/api.js';

export function InvoicePrintOptions({ element, items, loadCompactItems, archiveDocument, onClose }) {
  const [compact, setCompact] = useState(false);
  const [compactItems, setCompactItems] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [archiving, setArchiving] = useState(false);
  const prepare = async () => {
    setCompact(true); setError('');
    if (compactItems) return;
    setLoading(true);
    try { setCompactItems(loadCompactItems ? await loadCompactItems() : items); }
    catch (failure) { setError(failure.message || 'Could not load product categories.'); }
    finally { setLoading(false); }
  };
  const openWithQr = async () => {
    if (archiveDocument) {
      const tab = window.open('', '_blank');
      if (!tab) { setError('Your browser blocked the new tab. Allow pop-ups and try again.'); return; }
      tab.opener = null;
      setArchiving(true); setError('');
      try {
        const result = await api('/invoices/' + archiveDocument.type + '/' + encodeURIComponent(archiveDocument.id) + '/archive' + (archiveDocument.accountId ? '?accountId=' + encodeURIComponent(archiveDocument.accountId) : ''),
          { method: 'POST', body: JSON.stringify({ compact }) });
        tab.location.href = result.previewUrl;
        onClose();
      } catch (failure) {
        tab.close(); setError(failure.message || 'Could not archive the bill in Backblaze.');
      } finally { setArchiving(false); }
      return;
    }
    setError('This invoice has no archive reference for a verification QR.');
  };
  const openWithoutArchive = () => {
    if (!openInvoicePreview(element, { compact, items: compactItems || items })) {
      setError('Your browser blocked the new tab. Allow pop-ups for this site and try again.');
      return;
    }
    onClose();
  };
  return <Modal title="Invoice print options" onClose={onClose}>
    <div className="invoice-print-options">
      <p>Print with a verification QR and store the bill in Backblaze for six months, or print without a QR.</p>
      <label><input type="checkbox" checked={compact} disabled={loading}
        onChange={event => event.target.checked ? prepare() : setCompact(false)} />
        <span><strong>Brand and category only</strong><small>Hide product names, part numbers and SKUs in the printed item descriptions.</small></span>
      </label>
      {loading && <p role="status">Loading product categories…</p>}
      {error && <p className="form-error" role="alert">{error} {compact && !compactItems && !loading &&
        <button type="button" className="text-button" onClick={prepare}>Retry</button>}</p>}
    </div>
    <footer className="modal-actions">
      <button type="button" className="button button-quiet" disabled={archiving} onClick={onClose}>Cancel</button>
      <button type="button" className="button button-quiet" disabled={loading || archiving || (compact && !compactItems)} onClick={openWithoutArchive}>Print without QR</button>
      <button type="button" className="button button-primary" disabled={loading || archiving || !archiveDocument || (compact && !compactItems)} onClick={openWithQr}>{archiving ? 'Archiving bill…' : 'Print with QR'}</button>
    </footer>
  </Modal>;
}
