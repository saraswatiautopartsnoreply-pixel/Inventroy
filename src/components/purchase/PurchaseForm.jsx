import { useState } from 'react';
import { Package, PackagePlus, Truck, Wallet, X } from 'lucide-react';
import { PartyPicker } from '../accounts/PartyPicker.jsx';
import { PurchaseProductSearch } from './PurchaseProductSearch.jsx';

const warehouses = ['KG', 'SPB', 'BG', 'PB'];
const methods = { credit: 'Credit / pay later', cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', card: 'Card' };
const money = value => '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
let nextKey = 0;
const newLine = () => ({ key: ++nextKey, sku: '', brand: '', name: '', category: 'General', unit: 'PCS',
  oe: '', gstRate: 18, quantity: 1, unitCost: '', selectedSku: '' });

function Section({ icon: Icon, title, description, children }) {
  return <section className="purchase-form-section">
    <div className="purchase-section-heading"><span className="purchase-section-icon"><Icon size={17} /></span>
      <div><h3>{title}</h3><p>{description}</p></div></div>{children}
  </section>;
}

export function PurchaseForm({ user, api, onSaved, onCancel }) {
  const [form, setForm] = useState(() => ({ supplier: '', supplierMethod: 'credit', supplierDueDate: '',
    supplierReference: '', notes: '', warehouse: user?.warehouse || 'KG', items: [newLine()] }));
  const [supplier, setSupplier] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (key, value) => setForm(old => ({ ...old, [key]: value }));
  const changeLine = (key, field, value) => setForm(old => ({ ...old, items: old.items.map(line =>
    line.key === key ? { ...line, ...(field === 'sku' && line.selectedSku ? {
      brand: '', name: '', category: 'General', unit: 'PCS', oe: '', gstRate: 18, unitCost: '',
    } : {}), [field]: value, ...(field === 'sku' ? { selectedSku: '' } : {}) } : line) }));
  const selectProduct = (key, product) => setForm(old => ({ ...old, items: old.items.map(line => line.key === key ? {
    ...line, sku: product.sku, brand: product.brand, name: product.name || '', category: product.category || 'General',
    unit: product.unit || 'PCS', oe: (product.oe || []).join('; '), gstRate: product.gstRate || 18,
    unitCost: line.unitCost === '' && Number(product.cost) > 0 ? String(product.cost) : line.unitCost,
    selectedSku: product.sku,
  } : line) }));
  const field = (key, label, props = {}) => <label className="field"><span>{label}</span>
    <input value={form[key]} onChange={event => change(key, event.target.value)} {...props} /></label>;
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!supplier) { setError('Choose a saved supplier account.'); return; }
    setBusy(true); setError('');
    try {
      const items = form.items.map(({ key: _key, selectedSku: _sku, ...line }) => line);
      await api('/purchases', { method: 'POST', body: JSON.stringify({ ...form, supplier: supplier.name, supplierAccountId: supplier.id, items, delivery: 'store' }) });
      onSaved();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const total = form.items.reduce((sum, line) => sum + Math.round(Number(line.unitCost || 0) * 100) * Number(line.quantity || 0), 0) / 100;
  return <form className="purchase-form" onSubmit={submit}>
    <header><div><h2>New purchase entry</h2><p>Receive products from a supplier into warehouse stock.</p></div>
      <button className="button button-quiet button-small" type="button" disabled={busy} onClick={onCancel}><X size={15} /> Close</button></header>
    <Section icon={Truck} title="Purchase details" description="Supplier and receiving warehouse.">
      <div className="purchase-form-grid">
        <PartyPicker type="supplier" value={supplier} onChange={setSupplier} label="Supplier account" />
        <label className="field"><span>Warehouse</span><select value={form.warehouse} disabled={user.role !== 'Admin'} onChange={e => change('warehouse', e.target.value)}>
          {warehouses.map(code => <option key={code}>{code}</option>)}</select></label>
        {field('supplierReference', 'Supplier invoice / reference · optional', { maxLength: 100 })}
      </div>
    </Section>
    <Section icon={Package} title="Products" description="Search the catalog or enter a new product.">
      {form.items.map((line, index) => {
        const lineField = (key, label, props = {}) => <label className="field"><span>{label}</span>
          <input value={line[key]} onChange={e => changeLine(line.key, key, e.target.value)} {...props} /></label>;
        return <div className="purchase-product-line" key={line.key}>
          <div className="purchase-line-heading"><strong>Product {index + 1}</strong>
            <button type="button" className="button button-quiet button-small" disabled={form.items.length === 1}
              onClick={() => setForm(old => ({ ...old, items: old.items.filter(item => item.key !== line.key) }))}>Remove</button></div>
          <PurchaseProductSearch api={api} value={line.sku} selectedSku={line.selectedSku}
            onChange={value => changeLine(line.key, 'sku', value)} onSelect={product => selectProduct(line.key, product)} />
          {line.selectedSku && <p className="helper-text" role="status">Catalog details filled for {line.selectedSku}. Verify the purchase cost and quantity.</p>}
          <div className="purchase-form-grid">
            {lineField('brand', 'Brand', { required: true, maxLength: 100 })}
            {lineField('name', 'Product name · optional', { maxLength: 160 })}
            {lineField('category', 'Category', { maxLength: 100 })}
            {lineField('unit', 'Unit', { required: true, maxLength: 20 })}
            <label className="field"><span>GST rate</span><select value={line.gstRate} onChange={e => changeLine(line.key, 'gstRate', Number(e.target.value))}>
              <option value={5}>5%</option><option value={18}>18%</option></select></label>
            {lineField('oe', 'OE numbers · optional', { maxLength: 1000, placeholder: 'Separate with semicolons' })}
            {lineField('quantity', 'Purchased quantity', { type: 'number', min: 1, max: 100000, step: 1, required: true })}
            {lineField('unitCost', 'Cost per unit · incl. tax (₹)', { type: 'number', min: 0, step: '0.01', required: true })}
          </div>
        </div>;
      })}
      <button className="button button-quiet" type="button" disabled={form.items.length >= 50}
        onClick={() => setForm(old => ({ ...old, items: [...old.items, newLine()] }))}><PackagePlus size={16} /> Add product</button>
    </Section>
    <Section icon={Wallet} title="Supplier payment" description="Choose the payment method. Confirm any money already paid when receiving the purchase.">
      <div className="purchase-form-grid">
        <label className="field"><span>Payment method</span><select value={form.supplierMethod} onChange={e => change('supplierMethod', e.target.value)}>
          {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {field('supplierDueDate', 'Due date · optional', { type: 'date' })}
        {field('notes', 'Notes · optional', { maxLength: 1000 })}
      </div>
    </Section>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer><div><small>Purchase total · incl. tax</small><strong>{money(total)}</strong></div>
      <button className="button button-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit purchase'}</button></footer>
  </form>;
}
