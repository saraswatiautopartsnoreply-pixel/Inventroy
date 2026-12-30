import { useEffect, useState } from 'react';
import { warehouses } from '../../data.js';
import { Modal } from '../Modal.jsx';
import { InvoiceDocument } from './InvoiceDocument.jsx';
import { api } from '../../services/api.js';
import { isNoGstInvoice } from '../../../shared/invoice-tax.js';

export function InvoiceModal({ order, onClose, ledgerContext }) {
  const [catalog, setCatalog] = useState(null);
  useEffect(() => {
    if (!order.id || !order.items.some(item => !item.category)) return;
    const controller = new AbortController();
    api('/orders/' + encodeURIComponent(order.id) + '/print-categories', { signal: controller.signal })
      .then(result => setCatalog({ orderId: order.id, bySku: new Map(result.items.map(item => [item.sku, item])) }))
      .catch(() => { /* The print options can retry if the catalog is unavailable. */ });
    return () => controller.abort();
  }, [order]);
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
    const result = await api('/orders/' + encodeURIComponent(order.id) + '/print-categories');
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
    <InvoiceDocument title="Sales invoice" number={order.invoiceNumber} date={order.createdAt}
      recipientLabel="Bill to" recipient={customer.name}
      recipientDetails={[customer.address, customer.phone && 'Phone: ' + customer.phone,
        customer.email, customer.gstin && 'GSTIN: ' + customer.gstin]}
      metadata={[
        { label: 'Order', value: order.orderNumber },
        { label: 'Warehouse', value: warehouses.find(w => w.code === order.warehouse)?.name || order.warehouse },
        { label: 'Payment', value: [order.paymentStatus || 'unpaid', order.paymentMethod?.replaceAll('_', ' ')].filter(Boolean).join(' · ') }
      ]}
      items={items} hideGst={hideGst} loadCompactItems={loadCompactItems} archiveDocument={order.id ? { type: 'sales', id: order.id } : null}
      totals={totals} grandLabel="Invoice total" grandTotal={order.total}
      payment={[{ label: 'Amount paid', value: order.amountPaid || 0 },
        { label: 'Balance due', value: order.balanceDue ?? Math.max(0, order.total - (order.amountPaid || 0)), emphasis: true }]}
      ledgerContext={ledgerContext} onClose={onClose} />
  </Modal>;
}
