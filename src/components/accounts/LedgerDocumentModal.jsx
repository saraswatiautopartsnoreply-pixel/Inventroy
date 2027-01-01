import { useEffect, useState } from 'react';
import { FileText, Printer } from 'lucide-react';
import { api } from '../../services/api.js';
import { fmt } from '../../utils/app-constants.js';
import { Modal } from '../Modal.jsx';
import { InvoiceModal } from '../billing/InvoiceModal.jsx';
import { PurchaseInvoiceModal } from '../billing/PurchaseInvoiceModal.jsx';
import { ReturnInvoiceModal } from '../billing/ReturnInvoiceModal.jsx';

const dateLabel = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—';

export function LedgerDocumentModal({ accountId, row, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [recording, setRecording] = useState(false);
  const { type, id } = row.document;
  const invoice = type === 'sales' || type === 'purchases';
  const returnType = row.kind === 'Sales return' ? 'sales' : row.kind === 'Purchase return' ? 'purchases' : '';
  useEffect(() => {
    const controller = new AbortController();
    const path = returnType ? '/return-invoices/' + returnType + '/' + encodeURIComponent(id) + '?accountId=' + encodeURIComponent(accountId)
      : invoice ? '/invoices/' + type + '/' + encodeURIComponent(id) + '?warehouse=' + encodeURIComponent(row.warehouse) + '&accountId=' + encodeURIComponent(accountId)
      : '/accounts/' + encodeURIComponent(accountId) + '/documents/' + type + '/' + encodeURIComponent(id);
    api(path, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setData(result); setError(''); }
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [accountId, type, id, invoice, returnType, row.warehouse, revision]);
  const context = ['Receipt', 'Payment', 'Purchase customer sale'].includes(row.kind) ? {
    label: row.kind, reference: row.reference, amount: row.amountPaise / 100, date: row.date, method: row.detail,
  } : null;
  if (data?.invoice && returnType) return <ReturnInvoiceModal entry={data.invoice} onClose={onClose} />;
  if (data?.invoice && type === 'sales') return <InvoiceModal order={data.invoice} onClose={onClose} ledgerContext={context} accountId={accountId} />;
  if (data?.invoice && type === 'purchases') {
    const entry = data.invoice;
    const canRecord = row.kind === 'Purchase' && String(entry.supplierAccountId) === accountId && entry.settlement?.supplier?.duePaise > 0;
    if (recording && canRecord) return <LedgerSupplierPayment entry={entry} accountId={accountId} onCancel={() => setRecording(false)} onSaved={onChanged || onClose} />;
    return <PurchaseInvoiceModal entry={entry} onClose={onClose} ledgerContext={context} accountId={accountId} onRecordPayment={canRecord ? () => setRecording(true) : null} />;
  }
  const document = data?.document;
  return <Modal title={invoice ? 'Document details' : type === 'note' ? 'Note details' : 'Posting details'} onClose={onClose}>
    {document ? <div className="account-document-sheet invoice-sheet">
      <div className="account-document-title"><FileText size={20} /><div><strong>{document.number || document.reference}</strong><small>{row.kind}</small></div></div>
      <dl><dt>Date</dt><dd>{dateLabel(document.date || document.createdAt)}</dd>
        <dt>Warehouse</dt><dd>{document.warehouse}</dd>
        <dt>Reference</dt><dd>{document.reference || '—'}</dd>
        <dt>Amount</dt><dd>{fmt(document.amountPaise / 100)} · {row.side === 'debit' ? 'Debit' : 'Credit'}</dd>
        {document.method && <><dt>Method</dt><dd>{document.method.replaceAll('_', ' ')}</dd></>}
        {document.returnItem?.sku && <><dt>Returned item</dt><dd>{document.returnItem.sku} · {document.returnItem.quantity} units</dd></>}
        <dt>Reason</dt><dd>{document.reason || '—'}</dd>
        <dt>Recorded by</dt><dd>{document.recordedByName || document.createdByName || '—'}</dd></dl>
    </div> : <div className="account-form">
      {error ? <><p className="form-error" role="alert">{error}</p><button className="button button-quiet" onClick={() => { setError(''); setRevision(n => n + 1); }}>Try again</button></>
        : <p role="status">Loading document…</p>}
    </div>}
    {document && <footer className="modal-actions invoice-actions"><button className="button button-quiet" onClick={onClose}>Close</button>
      <button className="button button-primary" onClick={() => window.print()}><Printer size={15} /> Print details</button></footer>}
  </Modal>;
}

function LedgerSupplierPayment({ entry, accountId, onCancel, onSaved }) {
  const [amount, setAmount] = useState(String(entry.settlement.supplier.duePaise / 100));
  const [method, setMethod] = useState(entry.supplierMethod && entry.supplierMethod !== 'credit' ? entry.supplierMethod : 'cash');
  const [reference, setReference] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const save = async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      await api('/purchases/' + encodeURIComponent(entry.id) + '/payments', { method: 'POST',
        body: JSON.stringify({ accountId, side: 'supplier', amount: Number(amount), method, reference, requestId }) });
      onSaved();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <Modal title="Record supplier payment" onClose={onCancel}><form className="account-form" onSubmit={save}>
    <p>Record money already paid to {entry.supplier} for {entry.number}. This updates the purchase and party ledger.</p>
    <label className="field"><span>Amount paid (₹)</span><input type="number" required min="0.01" step="0.01" max={entry.settlement.supplier.duePaise / 100} value={amount} onChange={e => setAmount(e.target.value)} /></label>
    <label className="field"><span>Method</span><select value={method} onChange={e => setMethod(e.target.value)}>
      <option value="cash">Cash</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="card">Card</option></select></label>
    <label className="field"><span>Reference · optional</span><input maxLength={200} value={reference} onChange={e => setReference(e.target.value)} /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer className="account-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button>
      <button className="button button-primary" disabled={busy}>Confirm payment recorded</button></footer>
  </form></Modal>;
}
