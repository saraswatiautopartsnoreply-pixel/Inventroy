import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Modal } from '../Modal.jsx';
import { InvoiceDocument } from './InvoiceDocument.jsx';
import { InvoiceModal } from './InvoiceModal.jsx';
import { PurchaseInvoiceModal } from './PurchaseInvoiceModal.jsx';
import { api } from '../../services/api.js';

export function ReturnInvoiceModal({ entry, onClose }) {
  const [original, setOriginal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sale = entry.sourceType === 'sales';
  const openOriginal = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await api('/invoices/' + entry.sourceType + '/' + encodeURIComponent(entry.sourceId)
        + '?accountId=' + encodeURIComponent(entry.accountId));
      setOriginal(result.invoice);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  if (original) return sale ? <InvoiceModal order={original} accountId={entry.accountId} onClose={() => setOriginal(null)} />
    : <PurchaseInvoiceModal entry={original} accountId={entry.accountId} onClose={() => setOriginal(null)} />;
  return <Modal title={sale ? 'Sales return invoice' : 'Purchase return invoice'} onClose={onClose} wide>
    <InvoiceDocument title={sale ? 'Sales return invoice' : 'Purchase return invoice'}
      number={entry.reference} date={entry.date} recipientLabel={sale ? 'Customer' : 'Supplier'} recipient={entry.party}
      metadata={[{ label: 'Original invoice', value: entry.sourceReference }, { label: 'Warehouse', value: entry.warehouse },
        { label: 'Recorded by', value: entry.recordedBy }]}
      items={[{ ...entry.item, detail: [entry.item.sku, entry.item.brand].filter(Boolean).join(' · ') }]}
      hideGst totals={[]} grandLabel="Return total" grandTotal={entry.total} notes={entry.reason} onClose={onClose}
      actions={entry.sourceAvailable && <button type="button" className="button button-quiet" disabled={busy} onClick={openOriginal}>
        <ExternalLink size={15} /> View original invoice</button>} />
    {error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}
