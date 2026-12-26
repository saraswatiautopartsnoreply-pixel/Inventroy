import { Box, Printer } from 'lucide-react';
import { Modal } from '../Modal.jsx';
import { fmt } from '../../utils/app-constants.js';
import { warehouses } from '../../data.js';
import { LedgerPaymentContext } from '../accounts/LedgerPaymentContext.jsx';

export function PurchaseInvoiceModal({ entry, onClose, ledgerContext, onRecordPayment }) {
  const lines = entry.items?.length ? entry.items : [entry];
  const balance = entry.settlement.supplier;
  const warehouse = warehouses.find(item => item.code === entry.warehouse)?.name || entry.warehouse;
  return <Modal title="Purchase invoice details" onClose={onClose} wide>
    <div className="invoice-sheet">
      <LedgerPaymentContext entry={ledgerContext} />
      <header className="invoice-head"><div><div className="invoice-brand"><Box size={19} /> Saraswati Inventory System</div><span>Purchase record</span></div>
        <div className="invoice-number"><strong>{entry.number}</strong><span>{new Date(entry.reviewedAt || entry.createdAt).toLocaleDateString('en-IN')}</span></div></header>
      <div className="invoice-parties"><div><small>SUPPLIER</small><strong>{entry.supplier || 'Not recorded'}</strong>
        <span>Supplier invoice / reference: {entry.supplierReference || 'Not recorded'}</span></div>
        <div><small>RECEIVING WAREHOUSE</small><strong>{entry.warehouse} · {warehouse}</strong>
          <span>Payment status: {balance.status}</span>{entry.supplierDueDate && <span>Due: {entry.supplierDueDate}</span>}</div></div>
      <div className="invoice-table-scroll"><table className="invoice-lines"><thead><tr><th>Part / SKU</th><th>Qty</th><th>Unit cost incl. tax</th><th>Line total</th></tr></thead>
        <tbody>{lines.map((line, index) => <tr key={line.sku + '-' + index}><td><strong>{line.name || line.sku}</strong><small>{line.brand} · {line.sku}{line.gstRate != null ? ` · GST ${line.gstRate}%` : ''}</small></td>
          <td>{line.quantity} {line.unit || 'PCS'}</td><td>{fmt(line.unitCost)}</td><td>{fmt(Math.round(Number(line.unitCost) * 100) * Number(line.quantity) / 100)}</td></tr>)}</tbody></table></div>
      <div className="invoice-total"><strong>Purchase total · incl. tax</strong><strong>{fmt(balance.totalPaise / 100)}</strong>
        <span>Paid to supplier</span><b>{fmt(balance.paidPaise / 100)}</b><span>Outstanding</span><b>{fmt(balance.duePaise / 100)}</b></div>
      {entry.notes && <div className="invoice-note">Notes · {entry.notes}</div>}
      <div className="invoice-note">Internal purchase record. Refer to the supplier invoice for tax documentation.</div>
    </div>
    <footer className="modal-actions invoice-actions">{onRecordPayment && <button className="button button-quiet" onClick={onRecordPayment}>Record supplier payment</button>}<button className="button button-quiet" onClick={onClose}>Close</button>
      <button className="button button-primary" onClick={() => window.print()}><Printer size={15} /> Print record</button></footer>
  </Modal>;
}
