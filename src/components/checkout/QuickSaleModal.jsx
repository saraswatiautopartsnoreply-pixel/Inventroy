import { useEffect, useState } from 'react';
import { ArrowRight, ShoppingCart } from 'lucide-react';
import { calculateGstTotals, lineGstAmounts, productGstRate } from '../../../shared/gst.js';
import { warehouses } from '../../data.js';
import { productDisplayName, fmt, availableFor } from '../../utils/app-constants.js';
import { api } from '../../services/api.js';
import { AccountCustomerChoice } from '../accounts/PartyPicker.jsx';
import { Modal } from '../Modal.jsx';
import { useCreditBuyerWarning } from './CreditBuyerWarning.jsx';
import { GstRateControl } from './GstRateControl.jsx';
import { PricingHistoryPanel } from './PricingHistoryPanel.jsx';
import { SaleDateFields, useSaleDates } from './SaleDateFields.jsx';

export function QuickSaleModal({ product, packers, loading, allowZeroStockSales, salesRequest, user, onWarehouseChange, onClose, onSave }) {
  const dates = useSaleDates();
  const { confirmCreditBuyer, warning } = useCreditBuyerWarning();
  const stockLocations = product.locations.filter((location) => Number(location.qty || 0) - Number(location.reserved || 0) > 0);
  const [warehouse, setWarehouse] = useState(user?.role === 'Store Manager' ? (user.warehouse || 'KG') : (stockLocations[0]?.warehouse || user?.warehouse || 'KG'));
  const warehouseOptions = user?.role === 'Store Manager' ? warehouses.filter((location) => location.code === user.warehouse) : warehouses;
  const [quantity, setQuantity] = useState(1);
  const [useAccount, setUseAccount] = useState(false);
  const [account, setAccount] = useState(null);
  const selectAccount = value => { setAccount(value); setCustomerName(value?.name || ''); setCustomerPhone(value?.phone || ''); setCustomerAddress(value?.address || ''); setCustomerGstin(value?.gstin || ''); };
  const [customerName, setCustomerName] = useState('Walk-in customer');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [creditDueDate, setCreditDueDate] = useState('');
  const [packerId, setPackerId] = useState('');
  const [counterSale, setCounterSale] = useState(false);
  const canCounter = !salesRequest && ['Admin', 'Store Manager'].includes(user?.role);
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [salePrice, setSalePrice] = useState(product.price ? String(product.price) : '');
  const numericPrice = Number(salePrice || 0);
  const [gstIncluded, setGstIncluded] = useState(Boolean(product.priceIncludesGst));
  const [gstRate, setGstRate] = useState(productGstRate(product.gstRate));
  const [noGst, setNoGst] = useState(false);
  const [hasDiscount, setHasDiscount] = useState(false);
  const [discountInput, setDiscountInput] = useState('');
  const [complimentarySale, setComplimentarySale] = useState(false);
  const [updateCatalogPrice, setUpdateCatalogPrice] = useState(false);
  const [pricingHistory, setPricingHistory] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!packerId && packers[0]) setPackerId(packers[0].id); }, [packers, packerId]);
  const available = availableFor(product, warehouse);
  useEffect(() => { api(`/products/${encodeURIComponent(product.id)}/sales-pricing`).then(setPricingHistory).catch(() => setPricingHistory(null)); }, [product.id]);
  const effectiveRate = noGst ? 0 : gstRate;
  const quickTaxLine = { ...lineGstAmounts(numericPrice * Number(quantity || 0), !noGst && gstIncluded, effectiveRate), gstIncluded: !noGst && gstIncluded, gstRate: effectiveRate };
  const discountAmount = hasDiscount ? Number(discountInput || 0) : 0;
  const { total, taxAmount } = calculateGstTotals([quickTaxLine], discountAmount);
  const unassignedStock = product.locations.filter((location) => !location.warehouse).reduce((sum, location) => sum + Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)), 0);
  const submit = async (event) => {
    event.preventDefault(); if (!event.currentTarget.form?.reportValidity()) return; setError('');
    if (useAccount && !account) { setError('Choose a saved customer account.'); return; }
    if (salePrice === '') { setError('Enter a sale price.'); return; }
    if (numericPrice === 0 && !complimentarySale) { setError('Check complimentary sale to sell this product for ₹0.'); return; }
    if (hasDiscount && (!Number.isFinite(discountAmount) || discountAmount <= 0 || discountAmount > quickTaxLine.taxableAmount)) {
      setError('Enter a discount greater than zero and no more than the taxable subtotal.'); return;
    }
    setSaving(true);
    try {
      const customer = { email: useAccount ? account?.email || '' : '', name: customerName.trim(), address: customerAddress.trim(), gstin: customerGstin.trim(), phone: customerPhone.trim() };
      const buyerChoice = await confirmCreditBuyer(customer, paymentMethod === 'upi_link' ? 'credit' : paymentMethod, useAccount);
      if (!buyerChoice) return;
      await onSave({ warehouse, saleDate: dates.saleDate, invoiceIssueDate: dates.invoiceIssueDate, customer, ...buyerChoice, ...(useAccount ? { customerAccountId: account.id } : {}), items: [{ sku: product.sku, quantity: Number(quantity), unitPrice: numericPrice, gstIncluded: !noGst && gstIncluded, gstRate: effectiveRate, noGst, complimentarySale, updateCatalogPrice }], discountAmount, paymentMethod, ...(paymentMethod === 'credit' ? { creditDueDate } : {}), amountPaid: ['credit', 'razorpay', 'upi_link'].includes(paymentMethod) ? 0 : total, ...(salesRequest ? {} : counterSale ? { counterSale: true } : { packerId }) });
    }
    catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  };
  return <><Modal title="Quick sale" onClose={onClose}>
    <form className="quick-sale-form" onSubmit={(event) => event.preventDefault()} onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.target.tagName === 'TEXTAREA') return;
      event.preventDefault();
      const fields = [...event.currentTarget.querySelectorAll('input:not(:disabled), select:not(:disabled), button:not(:disabled)')].filter(element => element.getClientRects().length);
      const index = fields.indexOf(event.target);
      if (index >= 0 && index < fields.length - 1) fields[index + 1].focus();
    }}>
      <div className="quick-sale-product"><span className="quick-sale-icon"><ShoppingCart size={20} /></span><div><strong>{productDisplayName(product)}</strong><small>{product.brand} · {product.sku} · {noGst ? 'No GST' : gstIncluded ? `GST ${gstRate}% included` : `plus ${gstRate}% GST`}</small></div><b>{fmt(numericPrice)}</b></div>
      <SaleDateFields dates={dates} />
      <AccountCustomerChoice enabled={useAccount} onToggle={enabled => { setUseAccount(enabled); if (!enabled) setAccount(null); }} account={account} onChange={selectAccount} />
      {!useAccount && <><label className="field"><span>Customer</span><input autoFocus value={customerName} onChange={(event) => setCustomerName(event.target.value)} required /></label>
      <label className="field"><span>Customer phone <small>Optional</small></span><input type="tel" value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} placeholder="Contact number" maxLength={40} /></label>
      <label className="field"><span>Customer address <small>Optional</small></span><input value={customerAddress} onChange={(event) => setCustomerAddress(event.target.value)} placeholder="Billing / delivery address" maxLength={500} autoComplete="street-address" /></label>
      <label className="field"><span>Customer GSTIN <small>Optional</small></span><input value={customerGstin} onChange={(event) => setCustomerGstin(event.target.value.toUpperCase())} placeholder="Enter GST number" maxLength={15} autoCapitalize="characters" /></label></>}
      <label className="field"><span>Sale price per {product.unit || 'PCS'} (₹)</span><input type="number" min="0" step="0.01" required placeholder="Enter price" value={salePrice} onChange={(event) => { const next = event.target.value; setSalePrice(next); if (Number(next) > 0) setComplimentarySale(false); }} /></label>
      <div className="gst-rate-options"><GstRateControl rate={noGst ? null : gstRate} onChange={value => { setNoGst(false); setGstRate(value); }} /><label className="inline-check"><input type="checkbox" checked={noGst} onChange={event => setNoGst(event.target.checked)} /><span>No GST</span></label></div>
      {!noGst && <label className="gst-checkbox-control"><input type="checkbox" checked={gstIncluded} onChange={(event) => setGstIncluded(event.target.checked)} /><span><strong>Price includes {gstRate}% GST</strong><small>{gstIncluded ? 'GST is included in the entered sale price.' : `${gstRate}% GST will be added to the entered sale price.`}</small></span></label>}
      {numericPrice === 0 && <label className="gst-checkbox-control"><input type="checkbox" checked={complimentarySale} onChange={(event) => setComplimentarySale(event.target.checked)} /><span><strong>Complimentary sale</strong><small>Required to record a ₹0 sale.</small></span></label>}
      <label className="gst-checkbox-control"><input type="checkbox" checked={hasDiscount} onChange={event => { setHasDiscount(event.target.checked); if (!event.target.checked) setDiscountInput(''); }} /><span><strong>Apply discount</strong><small>Deduct a fixed amount from the bill before GST.</small></span></label>
      {hasDiscount && <label className="field"><span>Discount amount (₹)</span><input type="number" min="0.01" max={quickTaxLine.taxableAmount} step="0.01" required value={discountInput} onChange={event => setDiscountInput(event.target.value)} placeholder="Enter discount" /></label>}

      <PricingHistoryPanel data={pricingHistory} />
      <div className="quick-sale-grid"><label className="field"><span>Warehouse</span><select value={warehouse} onChange={(event) => { const selected = event.target.value; setWarehouse(selected); setPackerId(''); setQuantity(salesRequest ? quantity : Math.min(quantity, availableFor(product, selected) || 1)); if (!salesRequest) onWarehouseChange(selected); }}>{warehouseOptions.map((location) => <option key={location.code} value={location.code} disabled={!salesRequest && !allowZeroStockSales && !stockLocations.some((entry) => entry.warehouse === location.code)}>{location.code} · {location.name} ({availableFor(product, location.code)} available)</option>)}</select></label><label className="field"><span>Quantity ({product.unit || 'PCS'})</span><input type="number" min="1" max={salesRequest || allowZeroStockSales ? undefined : available} value={quantity} onChange={(event) => setQuantity(salesRequest || allowZeroStockSales ? Math.max(1, Number(event.target.value) || 1) : Math.min(available || 1, Math.max(1, Number(event.target.value) || 1)))} /></label></div>
      {!salesRequest && <div className="checkout-packer-choice">{!counterSale && <label className="field"><span>Packer ID</span><select required value={packerId} disabled={loading || !packers.length} onChange={(event) => setPackerId(event.target.value)}><option value="">{loading ? 'Loading packers…' : 'Select a packer'}</option>{packers.map((packer) => <option key={packer.id} value={packer.id}>{packer.name} · {packer.id}</option>)}</select></label>}
        {canCounter && <label className="inline-check"><input type="checkbox" checked={counterSale} onChange={event => setCounterSale(event.target.checked)} /><span>Counter</span></label>}</div>}
      <label className="field"><span>Payment</span><select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value); if (['credit', 'upi_link'].includes(event.target.value) && /^walk[ -]?in customer$/i.test(customerName.trim())) setCustomerName(''); }}><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="razorpay">Razorpay payment link</option><option value="upi_link">UPI payment link</option><option value="credit">Credit / pay later</option></select></label>
      {paymentMethod === 'upi_link' && <p className="helper-text">Create the UPI link after saving. Payment remains outstanding until bank verification.</p>}
      {paymentMethod === 'credit' && <><label className="field"><span>Payment due date <small>Optional</small></span><input type="date" value={creditDueDate} onChange={event => setCreditDueDate(event.target.value)} /></label><p className="helper-text">This sale will appear in Credit Buyer for payment tracking.</p></>}
      <div className="quick-sale-total">{hasDiscount && discountAmount > 0 && <span>Discount · {fmt(Math.min(discountAmount, quickTaxLine.taxableAmount))}</span>}<span>{noGst ? 'No GST' : `GST (${gstRate}%) · ${gstIncluded ? 'included' : 'added'}`}</span><small>{fmt(taxAmount)} · {available} available at {warehouse}</small><strong>Total due {fmt(total)}</strong></div>
      {!salesRequest && !counterSale && !packers.length && !loading && <p className="form-error">No approved packers are assigned to {warehouse}. Ask an admin to approve a packer at this warehouse.</p>}
      {salesRequest ? <p className="order-stock-warning">This request goes to {warehouse} for manager approval. Warehouse stock will not change until it is approved.</p> : available < quantity && (allowZeroStockSales ? <p className="order-stock-warning">{Math.max(0, quantity - available)} {product.unit || 'PCS'} will be recorded as a warehouse backorder.</p> : <p className="form-error">{unassignedStock > 0 ? `${unassignedStock} units have no warehouse assigned. Assign them to a warehouse before selling.` : 'This product does not have enough available stock at the selected warehouse.'}</p>)}
      {error && <p className="form-error">{error}</p>}
      <footer className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="button" className="button button-primary" onClick={submit} disabled={saving || (!salesRequest && ((!counterSale && (loading || !packers.length || !packerId)) || (!allowZeroStockSales && (available < 1 || quantity > available)))) || (salePrice === '' || (numericPrice === 0 && !complimentarySale))}>{saving ? 'Saving…' : salesRequest ? 'Request manager approval' : counterSale ? 'Complete counter sale' : 'Sell & assign to packer'} <ArrowRight size={15} /></button></footer>
    </form>
  </Modal>{warning}</>;
}
