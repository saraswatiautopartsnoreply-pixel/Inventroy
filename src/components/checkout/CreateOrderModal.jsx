import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { calculateGstTotals, lineGstAmounts, productGstRate } from '../../../shared/gst.js';
import { warehouses } from '../../data.js';
import { fmt, availableFor, productDisplayName } from '../../utils/app-constants.js';
import { api } from '../../services/api.js';
import { AccountCustomerChoice } from '../accounts/PartyPicker.jsx';
import { Modal } from '../Modal.jsx';
import { useCreditBuyerWarning } from './CreditBuyerWarning.jsx';
import { PricingHistoryPanel } from './PricingHistoryPanel.jsx';
import { CartProductPicker } from './CartProductPicker.jsx';
import { SaleDateFields, useSaleDates } from './SaleDateFields.jsx';

export function CreateOrderModal({ products, cartItems = [], packers, loading, initialWarehouse, user, salesRequest = false, allowZeroStockSales, onWarehouseChange, onClose, onSave }) {
  const dates = useSaleDates();
  const { confirmCreditBuyer, warning } = useCreditBuyerWarning();
  const nextLineId = useRef(0);
  const makeLine = (values = {}) => ({ lineId: ++nextLineId.current, sku: '', quantity: 1, unitPrice: '', priceIncludesGst: false, gstRate: 18, noGst: false, complimentarySale: false, updateCatalogPrice: false, ...values });
  const [catalogProducts, setCatalogProducts] = useState(() => [...new Map([...products, ...cartItems.map((item) => item.product)].map((product) => [product.sku, product])).values()]);
  const [warehouse, setWarehouse] = useState(initialWarehouse);
  const [packerId, setPackerId] = useState('');
  const [counterSale, setCounterSale] = useState(false);
  const canCounter = !salesRequest && ['Admin', 'Store Manager'].includes(user?.role);
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '', address: '', gstin: '' });
  const [useAccount, setUseAccount] = useState(false);
  const [account, setAccount] = useState(null);
  const selectAccount = value => { setAccount(value); setCustomer({ name: value?.name || '', phone: value?.phone || '', email: value?.email || '', address: value?.address || '', gstin: value?.gstin || '' }); };
  const [creditDueDate, setCreditDueDate] = useState('');
  const warehouseOptions = user?.role === 'Store Manager' ? warehouses.filter((location) => location.code === user.warehouse) : warehouses;
  const [items, setItems] = useState(() => cartItems.length ? cartItems.map(({ product, quantity }) => makeLine({ sku: product.sku, quantity, unitPrice: product.price ? String(product.price) : '', priceIncludesGst: Boolean(product.priceIncludesGst), gstRate: productGstRate(product.gstRate) })) : [makeLine()]);
  const [discountAmount, setDiscountAmount] = useState(''); const [shippingAmount, setShippingAmount] = useState(''); const [paymentMethod, setPaymentMethod] = useState('cash'); const [amountPaid, setAmountPaid] = useState(''); const [priceHistory, setPriceHistory] = useState({}); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const changeItem = (index, key, value) => setItems((old) => old.map((item, position) => position === index ? { ...item, [key]: value } : item));
  const chooseProduct = (index, product) => { if (!product) return; if (items.some((item, position) => position !== index && item.sku === product.sku)) { setError(`${product.sku} is already in this cart. Change its quantity on the existing line.`); return; } setError(''); setCatalogProducts((old) => [...new Map([...old, product].map((entry) => [entry.sku, entry])).values()]); setItems((old) => old.map((item, position) => position === index ? { ...item, sku: product.sku, unitPrice: product.price ? String(product.price) : '', priceIncludesGst: Boolean(product.priceIncludesGst), gstRate: productGstRate(product.gstRate), complimentarySale: false, updateCatalogPrice: false } : item)); };
  const selectedSkus = [...new Set(items.map((item) => item.sku).filter(Boolean))].sort().join('|');
  useEffect(() => { let active = true; const selected = selectedSkus.split('|').filter(Boolean).map((sku) => catalogProducts.find((product) => product.sku === sku)).filter(Boolean); Promise.all(selected.map(async (product) => { try { return [product.sku, await api(`/products/${encodeURIComponent(product.id)}/sales-pricing`)]; } catch { return [product.sku, null]; } })).then((entries) => { if (active) setPriceHistory((old) => ({ ...old, ...Object.fromEntries(entries) })); }); return () => { active = false; }; }, [selectedSkus, catalogProducts]);
  const taxLines = items.map(item => ({ ...lineGstAmounts(Number(item.quantity || 0) * Number(item.unitPrice || 0), !item.noGst && item.priceIncludesGst, item.noGst ? 0 : productGstRate(item.gstRate)), gstIncluded: !item.noGst && item.priceIncludesGst, gstRate: item.noGst ? 0 : productGstRate(item.gstRate) }));
  const { taxAmount, total } = calculateGstTotals(taxLines, discountAmount, shippingAmount);
  const hasStockShortage = items.some((item) => { const product = catalogProducts.find((entry) => entry.sku === item.sku); return product && Number(item.quantity || 0) > availableFor(product, warehouse); });
  const hasUnmarkedZeroPrice = items.some((item) => (item.unitPrice === '' || Number(item.unitPrice) === 0) && !item.complimentarySale);
  const hasInvalidComplimentary = items.some((item) => Number(item.unitPrice) > 0 && item.complimentarySale);

  const submit = async (event) => {
    event.preventDefault(); setError('');
    if (useAccount && !account) { setError('Choose a saved customer account.'); return; }
    if (!items.length || items.some(item => !item.sku || !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1)) {
      setError('Choose a product and enter a valid quantity for every line.'); return;
    }
    if (hasUnmarkedZeroPrice) { setError('Enter a price or mark the item as complimentary.'); return; }
    if (hasInvalidComplimentary) { setError('Complimentary sale can only be selected for an item priced at zero.'); return; }
    setSaving(true);
    try {
      const buyerChoice = await confirmCreditBuyer(customer, paymentMethod === 'upi_link' ? 'credit' : paymentMethod, useAccount);
      if (!buyerChoice) return;
      await onSave({ warehouse, saleDate: dates.saleDate, invoiceIssueDate: dates.invoiceIssueDate, ...(salesRequest ? {} : counterSale ? { counterSale: true } : { packerId }), customer, ...buyerChoice, ...(useAccount ? { customerAccountId: account.id } : {}),
        items: items.map(({ lineId: _lineId, ...item }) => ({ ...item, ...(item.noGst ? { gstRate: 0, priceIncludesGst: false } : {}), quantity: Number(item.quantity), unitPrice: Number(item.unitPrice || 0) })),
        discountAmount: Number(discountAmount), shippingAmount: Number(shippingAmount), paymentMethod,
        ...(paymentMethod === 'credit' ? { creditDueDate } : {}), amountPaid: paymentMethod === 'upi_link' ? 0 : amountPaid === '' ? undefined : Number(amountPaid) });
    } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  };
  return <><Modal title={salesRequest ? 'Build sale cart' : 'New sale / cart'} onClose={onClose} wide className="checkout-modal">
    <form className="product-form order-form checkout-form" onSubmit={submit}>
      <section className="checkout-section">
        <h3>Sale details</h3>
        <div className="checkout-details">
          <SaleDateFields dates={dates} />
          {!useAccount && <label className="field"><span>Customer name</span><input autoFocus required value={customer.name} onChange={event => setCustomer({ ...customer, name: event.target.value })} placeholder="Customer or company" /></label>}
          <label className="field"><span>Warehouse</span><select value={warehouse} onChange={event => { setWarehouse(event.target.value); setPackerId(''); if (!salesRequest) onWarehouseChange(event.target.value); }}>{warehouseOptions.map(location => <option key={location.code} value={location.code}>{location.code} - {location.name}</option>)}</select></label>
          {!salesRequest && <div className="checkout-packer-choice">{!counterSale && <label className="field"><span>Packer</span><select required value={packerId} disabled={loading || !packers.length} onChange={event => setPackerId(event.target.value)}><option value="">{loading ? 'Loading packers...' : 'Select a packer'}</option>{packers.map(packer => <option key={packer.id} value={packer.id}>{packer.name}</option>)}</select></label>}
            {canCounter && <label className="inline-check"><input type="checkbox" checked={counterSale} onChange={event => setCounterSale(event.target.checked)} /><span>Counter</span></label>}</div>}
        </div>
        <AccountCustomerChoice enabled={useAccount} onToggle={enabled => { setUseAccount(enabled); if (!enabled) setAccount(null); }} account={account} onChange={selectAccount} />
        {!useAccount && <details className="checkout-details-toggle">
          <summary>Customer contact &amp; billing{customer.phone || customer.email || customer.address || customer.gstin ? ' · added' : ' · optional'}</summary>
          <div className="checkout-details">
            <label className="field"><span>Phone</span><input type="tel" value={customer.phone} onChange={event => setCustomer({ ...customer, phone: event.target.value })} placeholder="Optional" /></label>
            <label className="field"><span>Email</span><input type="email" value={customer.email} onChange={event => setCustomer({ ...customer, email: event.target.value })} placeholder="Optional" /></label>
            <label className="field"><span>GSTIN</span><input value={customer.gstin} onChange={event => setCustomer({ ...customer, gstin: event.target.value.toUpperCase() })} placeholder="Optional" /></label>
            <label className="field checkout-address"><span>Billing / delivery address</span><input value={customer.address} onChange={event => setCustomer({ ...customer, address: event.target.value })} placeholder="Optional for counter sale" /></label>
          </div>
        </details>}
        {!salesRequest && !counterSale && !packers.length && !loading && <p className="form-error">No approved packers are assigned to {warehouse}. Select Counter or ask an admin to approve a packer.</p>}
        {salesRequest && <p className="order-stock-warning">The manager reviews each line before stock is reduced.</p>}
      </section>
      <section className="checkout-section">
        <h3>Payment</h3>
        <div className="checkout-details">
          <label className="field"><span>Payment method</span><select value={paymentMethod} onChange={event => { setPaymentMethod(event.target.value); setAmountPaid(''); }}><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="razorpay">Razorpay payment link</option><option value="upi_link">UPI payment link</option><option value="credit">Credit / pay later</option></select></label>
          <label className="field"><span>Amount paid <small>{['credit', 'razorpay', 'upi_link'].includes(paymentMethod) ? 'Blank = unpaid' : 'Blank = full'}</small></span><input type="number" min="0" step="0.01" disabled={paymentMethod === 'upi_link'} value={amountPaid} onChange={event => setAmountPaid(event.target.value)} placeholder={['credit', 'razorpay', 'upi_link'].includes(paymentMethod) ? '0' : fmt(total)} /></label>
          {paymentMethod === 'credit' && <label className="field"><span>Due date · optional</span><input type="date" value={creditDueDate} onChange={event => setCreditDueDate(event.target.value)} /></label>}
        </div>
        {paymentMethod === 'upi_link' && <p className="helper-text">Create the UPI link after saving the sale. Payment remains outstanding until bank verification.</p>}
        <details className="checkout-details-toggle">
          <summary>Discount &amp; shipping{Number(discountAmount) || Number(shippingAmount) ? ' · added' : ' · optional'}</summary>
          <div className="checkout-details">
            <label className="field"><span>Discount (₹)</span><input type="number" min="0" step="0.01" value={discountAmount} onChange={event => setDiscountAmount(event.target.value)} placeholder="0" /></label>
            <label className="field"><span>Shipping (₹)</span><input type="number" min="0" step="0.01" value={shippingAmount} onChange={event => setShippingAmount(event.target.value)} placeholder="0" /></label>
          </div>
        </details>
      </section>
      <section className="checkout-section">
        <div className="checkout-section-heading"><div><h3>Cart items</h3><small>{items.length} product{items.length === 1 ? '' : 's'}</small></div>
          <button type="button" className="button button-quiet button-small" onClick={() => setItems(old => [...old, makeLine({ noGst: old.length > 0 && old.every(item => item.noGst) })])}><Plus size={15} /> Add product</button>
        </div>
        <label className="inline-check"><input type="checkbox" checked={items.length > 0 && items.every(item => item.noGst)} onChange={event => { const noGst = event.target.checked; setItems(old => old.map(item => ({ ...item, noGst }))); }} /><span>No GST for entire bill</span></label>
        {!items.length && <p className="checkout-empty">Add a product to start the cart.</p>}
        <div className="checkout-lines">{items.map((item, index) => {
          const product = catalogProducts.find(entry => entry.sku === item.sku);
          const rate = productGstRate(item.gstRate);
          const history = priceHistory[item.sku];
          return <article className="checkout-line-card" key={item.lineId}>
            <div className="checkout-item-heading">
              {product ? <div className="checkout-item-identity"><strong>{productDisplayName(product)}</strong>
                <small>SKU {product.sku}{product.brand ? ` · ${product.brand}` : ''} · {availableFor(product, warehouse)} available</small></div>
                : <div className="checkout-product"><span>Product</span><CartProductPicker products={catalogProducts} value={item.sku} warehouse={warehouse} excludeSkus={items.filter((_entry, position) => position !== index).map(entry => entry.sku)} onChoose={entry => chooseProduct(index, entry)} /></div>}
              <button type="button" className="icon-button checkout-item-remove" aria-label={`Remove ${product ? productDisplayName(product) : 'item'}`} title="Remove item" onClick={() => setItems(old => old.filter(entry => entry.lineId !== item.lineId))}><Trash2 size={17} /></button>
            </div>
            <div className="checkout-line">
              <label className="field"><span>Qty</span><input aria-label={'Quantity (' + (product?.unit || 'PCS') + ')'} type="number" min="1" step="1" required value={item.quantity} onChange={event => changeItem(index, 'quantity', event.target.value)} /></label>
              <label className="field"><span>Unit price (₹)</span><input aria-label="Unit price" type="number" min="0" step="0.01" required={!item.complimentarySale} value={item.unitPrice} placeholder="0" onChange={event => {
                const value = event.target.value;
                changeItem(index, 'unitPrice', value);
                if (Number(value) > 0) changeItem(index, 'complimentarySale', false);
              }} /></label>
              <label className="field checkout-tax"><span>GST</span><select disabled={item.noGst} value={item.noGst ? 'none' : rate + ':' + (item.priceIncludesGst ? 'included' : 'added')} onChange={event => {
                const [nextRate, treatment] = event.target.value.split(':');
                changeItem(index, 'gstRate', Number(nextRate)); changeItem(index, 'priceIncludesGst', treatment === 'included');
              }}><option value="none" disabled>No GST</option>{[18, 5].flatMap(value => ['added', 'included'].map(treatment => <option key={value + treatment} value={value + ':' + treatment}>{value}% {treatment}</option>))}</select></label>
            </div>
            <div className="checkout-line-options">
              <label className="inline-check"><input type="checkbox" checked={item.noGst} onChange={event => changeItem(index, 'noGst', event.target.checked)} /><span>No GST</span></label>
              {(item.unitPrice === '' || Number(item.unitPrice) === 0) && <label className="inline-check"><input type="checkbox" checked={item.complimentarySale} onChange={event => {
                changeItem(index, 'complimentarySale', event.target.checked);
                if (event.target.checked) changeItem(index, 'unitPrice', '0');
              }} /><span>Complimentary sale</span></label>}
              {!salesRequest && <label className="inline-check"><input type="checkbox" checked={item.updateCatalogPrice} onChange={event => changeItem(index, 'updateCatalogPrice', event.target.checked)} /><span>Update catalog price</span></label>}
              {history?.history?.length > 0 && <details className="checkout-history"><summary>Price history</summary><PricingHistoryPanel data={history} /></details>}
            </div>
          </article>;
        })}</div>
        {hasStockShortage && !salesRequest && <p className="order-stock-warning">{allowZeroStockSales ? 'Quantities above stock will be recorded as backorders.' : 'One or more items exceed available stock. Reduce quantities or ask an admin to enable zero-stock sales.'}</p>}
      </section>
      {error && <div className="form-error" role="alert">{error}</div>}
      <footer className="checkout-footer">
        <div className="checkout-total"><small>Sale total · GST {fmt(taxAmount)}</small><strong>{fmt(total)}</strong></div>
        <div className="checkout-footer-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>
          <button className="button button-primary" disabled={saving || !items.length || (!salesRequest && ((!counterSale && (loading || !packers.length || !packerId)) || (hasStockShortage && !allowZeroStockSales))) || hasUnmarkedZeroPrice || hasInvalidComplimentary}>{saving ? 'Saving...' : salesRequest ? 'Send for approval' : counterSale ? 'Complete counter sale' : 'Create cart & assign packer'} <ArrowRight size={15} /></button></div>
      </footer>
    </form>
  </Modal>{warning}</>;
}
