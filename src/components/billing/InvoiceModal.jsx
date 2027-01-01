import { useEffect, useState } from 'react';
import { warehouses } from '../../data.js';
import { Modal } from '../Modal.jsx';
import { InvoiceDocument } from './InvoiceDocument.jsx';
import { api } from '../../services/api.js';
import { isNoGstInvoice } from '../../../shared/invoice-tax.js';
import { effectiveInvoiceDay, effectiveSaleDay } from '../../../shared/sale-dates.js';
import { todayInIndia } from '../../utils/app-constants.js';

export function InvoiceModal({ order: initialOrder, onClose, ledgerContext, accountId, canEditIssueDate = false, onUpdated }) {
  const [updatedOrder, setUpdatedOrder] = useState(null);
  const order = updatedOrder || initialOrder;
  const [editingDate, setEditingDate] = useState(false);
  const [draftDate, setDraftDate] = useState('');
  const [dateError, setDateError] = useState('');
  const [savingDate, setSavingDate] = useState(false);
  const saveDate = async event => {
    event.preventDefault(); setSavingDate(true); setDateError('');
    try {
      const result = await api('/invoices/sales/' + encodeURIComponent(order.id) + '/issue-date', {
        method: 'PATCH', body: JSON.stringify({ invoiceIssueDate: draftDate })
      });
      setUpdatedOrder(result.invoice); setEditingDate(false); onUpdated?.(result.invoice);
    } catch (failure) { setDateError(failure.message); }
    finally { setSavingDate(false); }
  };
  const [catalog, setCatalog] = useState(null);
  useEffect(() => {
    if (!order.id || !order.items.some(item => !item.category)) return;
    const controller = new AbortController();
    api('/orders/' + encodeURIComponent(order.id) + '/print-categories' + (accountId ? '?accountId=' + encodeURIComponent(accountId) : ''), { signal: controller.signal })
      .then(result => setCatalog({ orderId: order.id, bySku: new Map(result.items.map(item => [item.sku, item])) }))
      .catch(() => { /* The print options can retry if the catalog is unavailable. */ });
    return () => controller.abort();
  }, [order, accountId]);
  const lines = order.items.some(item => item.approvalStatus)
    ? order.items.filter(item => item.approvalStatus === 'approved') : order.items;
  const customer = order.customer || {};
  const bySku = catalog && catalog.orderId === order.id ? catalog.bySku : null;
  const items = lines.map((item, index) => {
    const brand = item.brand || bySku?.get(item.sku)?.brand || '';
    const category = item.category || bySku?.get(item.sku)?.category || '';
    return { ...item, brand, category, key: item.sku + '-' + index,
      detail: [brand, category].filter(Boolean).join(' · ') };
  });
  const loadCompactItems = async () => {
    if (bySku || items.every(item => item.category) || !order.id) return items;
    const result = await api('/orders/' + encodeURIComponent(order.id) + '/print-categories' + (accountId ? '?accountId=' + encodeURIComponent(accountId) : ''));
    const resolved = new Map(result.items.map(item => [item.sku, item]));
    return items.map(item => ({ ...item, brand: item.brand || resolved.get(item.sku)?.brand || '',
      category: item.category || resolved.get(item.sku)?.category || '' }));
  };
  const hideGst = isNoGstInvoice(items);
  const totals = [
    { label: hideGst ? 'Subtotal' : 'Taxable subtotal', value: order.subtotal },
    ...(order.discountAmount > 0 ? [{ label: 'Discount', value: -order.discountAmount }] : []),
    ...(order.shippingAmount > 0 ? [{ label: 'Shipping', value: order.shippingAmount }] : []),
    ...(!hideGst ? [{ label: 'GST total', value: order.taxAmount }] : [])
  ];
  return <Modal title="Sales invoice" onClose={onClose} wide>
    {editingDate && <form className="product-form" onSubmit={saveDate}>
      <label className="field"><span>Invoice issue date</span><input type="date" required max={todayInIndia()} value={draftDate} onChange={event => setDraftDate(event.target.value)} /></label>
      {dateError && <p className="form-error" role="alert">{dateError}</p>}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setEditingDate(false)}>Cancel</button>
        <button className="button button-primary" disabled={savingDate}>{savingDate ? 'Saving…' : 'Save issue date'}</button></div>
    </form>}
    <InvoiceDocument title="Sales invoice" number={order.invoiceNumber} date={effectiveInvoiceDay(order)}
      recipientLabel="Bill to" recipient={customer.name}
      recipientDetails={[customer.address, customer.phone && 'Phone: ' + customer.phone,
        customer.email, customer.gstin && 'GSTIN: ' + customer.gstin]}
      metadata={[
        { label: 'Order', value: order.orderNumber },
        ...(order.saleDate ? [{ label: 'Sale date', value: effectiveSaleDay(order) }] : []),
        { label: 'Warehouse', value: warehouses.find(w => w.code === order.warehouse)?.name || order.warehouse },
        { label: 'Payment', value: [order.paymentStatus || 'unpaid', order.paymentMethod?.replaceAll('_', ' ')].filter(Boolean).join(' · ') }
      ]}
      items={items} hideGst={hideGst} loadCompactItems={loadCompactItems} archiveDocument={order.id ? { type: 'sales', id: order.id, accountId } : null}
      totals={totals} grandLabel="Invoice total" grandTotal={order.total}
      payment={[{ label: 'Amount paid', value: order.amountPaid || 0 },
        { label: 'Balance due', value: order.balanceDue ?? Math.max(0, order.total - (order.amountPaid || 0)), emphasis: true }]}
      ledgerContext={ledgerContext} onClose={onClose}
      actions={canEditIssueDate && order.id && !editingDate && <button type="button" className="button button-quiet" onClick={() => {
        setDraftDate(effectiveInvoiceDay(order)); setDateError(''); setEditingDate(true);
      }}>Edit issue date</button>} />
  </Modal>;
}
