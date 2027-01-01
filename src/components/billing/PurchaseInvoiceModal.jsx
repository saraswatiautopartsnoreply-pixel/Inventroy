import { Modal } from '../Modal.jsx';
import { warehouses } from '../../data.js';
import { InvoiceDocument, invoiceDate } from './InvoiceDocument.jsx';

export function PurchaseInvoiceModal({ entry, onClose, ledgerContext, onRecordPayment, accountId }) {
  const lines = entry.items?.length ? entry.items : [entry];
  const balance = entry.settlement.supplier;
  const warehouse = warehouses.find(item => item.code === entry.warehouse)?.name || entry.warehouse;
  return <Modal title="Purchase invoice details" onClose={onClose} wide>
    <InvoiceDocument title="Purchase record" number={entry.number} date={entry.reviewedAt || entry.createdAt}
      recipientLabel="Supplier" recipient={entry.supplier}
      recipientDetails={[entry.supplierReference && 'Supplier reference: ' + entry.supplierReference]}
      metadata={[
        { label: 'Warehouse', value: warehouse },
        { label: 'Payment status', value: balance.status },
        { label: 'Due date', value: entry.supplierDueDate && invoiceDate(entry.supplierDueDate) }
      ]}
      items={lines.map((line, index) => {
        const category = line.category || (lines.length === 1 ? entry.category : '');
        return { ...line, category, key: line.sku + '-' + index, unitPrice: line.unitCost,
          gstIncluded: true, lineTotal: Math.round(Number(line.unitCost) * 100) * Number(line.quantity) / 100,
          detail: [line.brand, category].filter(Boolean).join(' · ') };
      })}
      archiveDocument={entry.id ? { type: 'purchases', id: entry.id, accountId } : null}
      totals={[]} grandLabel="Purchase total · incl. tax" grandTotal={balance.totalPaise / 100}
      payment={[{ label: 'Paid to supplier', value: balance.paidPaise / 100 },
        { label: 'Outstanding', value: balance.duePaise / 100, emphasis: true }]}
      notes={[entry.notes, 'Internal purchase record. Refer to the supplier invoice for tax documentation.'].filter(Boolean).join(' ')}
      ledgerContext={ledgerContext} onClose={onClose} printLabel="Print record"
      actions={onRecordPayment && <button type="button" className="button button-quiet" onClick={onRecordPayment}>Record supplier payment</button>} />
  </Modal>;
}
