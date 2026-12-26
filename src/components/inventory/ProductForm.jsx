import { useEffect, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { productGstRate } from '../../../shared/gst.js';
import { warehouses } from '../../data.js';
import { displayProductNumber } from '../../utils/app-constants.js';
import { api } from '../../services/api.js';
import { Modal } from '../Modal.jsx';
import { GstRateControl } from '../checkout/GstRateControl.jsx';

export function ProductForm({ product, racks, user, onClose, onSave }) {
  const [form, setForm] = useState(() => product ? { unit: 'PCS', carType: '', ...structuredClone(product), locations: structuredClone(product.locations).filter((location) => location.rack !== 'BACKORDER') } : { name: '', sku: '', brand: '', category: 'General', carType: '', unit: 'PCS', oe: [], price: '', priceIncludesGst: false, gstRate: 18, cost: '', reorderPoint: 0, barcode: '', vehicleFitment: [], locations: [{ warehouse: user?.role === 'Store Manager' ? user.warehouse : 'KG', rack: 'G-1A', qty: 0 }] });
  const [oeText, setOeText] = useState((product?.oe || []).join(', '));
  const [localRows, setLocalRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState(product?.id);
  const [existingFitments, setExistingFitments] = useState(null);
  useEffect(() => {
    if (!product?.sku) return undefined;
    let active = true;
    api('/local-fitments?sku=' + encodeURIComponent(product.sku)).then(result => { if (active) setExistingFitments(result); }).catch(() => {});
    return () => { active = false; };
  }, [product?.sku]);
  const addVehicle = () => setLocalRows(old => [...old, { make: '', model: '', year: '', chassis: '', kw: '', hp: '', ccm: '' }]);
  const updateVehicle = (index, key, value) => setLocalRows(old => old.map((row, i) => i === index ? { ...row, [key]: value } : row));
  const [error, setError] = useState('');
  const update = (key, value) => setForm((old) => ({ ...old, [key]: value }));
  const updateLoc = (i, key, value) => setForm((old) => ({ ...old, locations: old.locations.map((loc, n) => n === i ? { ...loc, [key]: value } : loc) }));
  const visibleLocations = form.locations.map((location, index) => ({ location, index })).filter(({ location }) => location.rack !== 'BACKORDER' && (user?.role !== 'Store Manager' || location.warehouse === user.warehouse));
  const submit = async (event) => {
    event.preventDefault();
    if (!form.sku.trim() || !form.brand.trim()) return setError('SKU and brand are required. Product name is optional.');
    const normalizedSku = form.sku.trim().toUpperCase();
    if (!form.barcode.trim()) form.barcode = `890571${normalizedSku.replace(/\D/g, '').padStart(7, '0').slice(-7)}`;
    const vehicleFitment = form.vehicleFitment || [];
    const rows = localRows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value.trim()]))).filter(row => Object.values(row).some(Boolean));

    setError(''); setSaving(true);
    try { await onSave({ ...form, id: savedId, localRows: rows, sku: normalizedSku, price: Number(form.price || 0), priceIncludesGst: Boolean(form.priceIncludesGst), gstRate: productGstRate(form.gstRate), cost: Number(form.cost || 0), reorderPoint: Number(form.reorderPoint || 0), oe: oeText.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean), vehicleFitment, locations: form.locations.map((x) => ({ ...x, qty: Math.max(0, Number(x.qty || 0)) })) });
    } catch (failure) { if (failure.savedId) setSavedId(failure.savedId); setError(failure.message); }
    finally { setSaving(false); }
  };
  return <Modal title={product ? 'Edit product' : 'Add product'} onClose={onClose} wide>
    <form className="product-form" onSubmit={submit} onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.target.tagName === 'TEXTAREA' || event.target.tagName === 'BUTTON') return;
      event.preventDefault();
      const fields = [...event.currentTarget.querySelectorAll('input:not(:disabled):not([readonly]), select:not(:disabled), button:not(:disabled)')].filter(el => el.getClientRects().length);
      fields[fields.indexOf(event.target) + 1]?.focus();
    }}>
      <div className="form-grid">
        {product?.id && <label className="field"><span>Product ID <small>System generated · read only</small></span><input value={displayProductNumber(product)} readOnly /></label>}
        <label className="field"><span>Product name <small>Optional</small></span><input autoFocus value={form.name || ''} onChange={(e) => update('name', e.target.value)} placeholder="Optional description" /></label>
        <label className="field"><span>SKU <small>Required</small></span><input required value={form.sku} onChange={(e) => update('sku', e.target.value)} placeholder="e.g. BRK-1180" /></label>
        <label className="field"><span>Brand <small>Required</small></span><input required value={form.brand} onChange={(e) => update('brand', e.target.value)} placeholder="e.g. Bosch" /></label>
        <label className="field"><span>Sell unit</span><select value={form.unit || 'PCS'} onChange={(e) => update('unit', e.target.value)}>{[...new Set(['PCS', 'SET', 'KIT', 'PAIR', 'LTR', 'MTR', 'CYL', form.unit].filter(Boolean))].map((unit) => <option value={unit} key={unit}>{unit}</option>)}</select><small>Used for stock, sales and packing quantities.</small></label>
        <label className="field"><span>Price (₹)</span><input type="number" min="0" step="0.01" value={form.price} onChange={(e) => update('price', e.target.value)} placeholder="0" /></label>
        <label className="field"><span>Category</span><input value={form.category || ''} onChange={(e) => update('category', e.target.value)} placeholder="e.g. Brakes, Engine, Suspension" /></label>
        <label className="field"><span>Car type <small>Optional</small></span><select value={form.carType || ''} onChange={(e) => update('carType', e.target.value)}><option value="">Not specified</option><option value="Diesel">Diesel</option><option value="Petrol">Petrol</option><option value="EV">EV</option></select></label>
        <div className="field gst-checkbox-field"><span>GST treatment</span><GstRateControl rate={productGstRate(form.gstRate)} onChange={value => update('gstRate', value)} /><label className="gst-checkbox-control"><input type="checkbox" checked={Boolean(form.priceIncludesGst)} onChange={(e) => update('priceIncludesGst', e.target.checked)} /><span><strong>Price includes {productGstRate(form.gstRate)}% GST</strong><small>Checked: entered price is final. Unchecked: GST is added at sale.</small></span></label></div>
        <label className="field"><span>Reorder point</span><input type="number" min="0" value={form.reorderPoint || 0} onChange={(e) => update('reorderPoint', e.target.value)} placeholder="0" /></label>
        <label className="field form-span"><span>OE number(s) <small>Separate alternatives with commas</small></span><input value={oeText} onChange={(e) => setOeText(e.target.value)} placeholder="e.g. 8K0698151, 8K0698151A" /></label>
        <section className="form-span product-local-fitments">
          <div className="location-editor-head"><div><h3>Local fitment</h3><p>Enter any vehicle fields you know. Applications are shared by SKU.{existingFitments ? ` ${existingFitments.total} saved.` : ''}</p></div><button type="button" className="text-button" onClick={addVehicle}><Plus size={15} /> Add vehicle</button></div>
          {existingFitments?.items?.length > 0 && <div className="saved-fitment-list">{existingFitments.items.slice(0, 3).map((row, index) => <small key={index}>{[row.make, row.model, row.year, row.chassis, row.kw && row.kw + ' kW', row.hp && row.hp + ' HP', row.ccm && row.ccm + ' CCM'].filter(Boolean).join(' | ')}</small>)}<small>Manage saved rows in Local Fitment.</small></div>}
          {localRows.map((row, index) => <div className="product-fitment-row" key={index}>
            {[['make','Make'], ['model','Model'], ['year','Year / range'], ['chassis','Chassis'], ['kw','kW'], ['hp','HP'], ['ccm','CCM']].map(([key, label]) => <label className="field" key={key}><span>{label}</span><input value={row[key]} onChange={event => updateVehicle(index, key, event.target.value)} placeholder={label} maxLength={{make:120, model:240, year:100, chassis:160, kw:40, hp:40, ccm:40}[key]} /></label>)}
            <button type="button" className="icon-button" aria-label="Remove vehicle" onClick={() => setLocalRows(old => old.filter((_row, i) => i !== index))}><Trash2 size={15} /></button>
          </div>)}
        </section>
        <label className="field form-span"><span>Barcode number</span><input value={form.barcode} onChange={(e) => update('barcode', e.target.value)} placeholder="Generated from SKU if left blank" /></label>
      </div>
      <div className="location-editor-head"><div><h3>Stock locations</h3><p>{user?.role === 'Store Manager' ? `Stock can be added or adjusted only at ${user.warehouse}.` : 'Set warehouse, rack and quantity for each shelf.'}</p></div><button type="button" className="text-button" onClick={() => setForm((old) => ({ ...old, locations: [...old.locations, { warehouse: user?.role === 'Store Manager' ? user.warehouse : 'KG', rack: 'G-1A', qty: 0 }] }))}><Plus size={15} /> Add location</button></div>
      <div className="allocation-list">{visibleLocations.map(({ location: loc, index: i }) => <div className="allocation-row" key={i}>
        <select aria-label="Warehouse" value={loc.warehouse} disabled={user?.role === 'Store Manager'} onChange={(e) => updateLoc(i, 'warehouse', e.target.value)}>{(user?.role === 'Store Manager' ? warehouses.filter((w) => w.code === user.warehouse) : warehouses).map((w) => <option key={w.code} value={w.code}>{w.code} · {w.name}</option>)}</select>
        <select aria-label="Rack location" value={loc.rack} onChange={(e) => updateLoc(i, 'rack', e.target.value)}>{racks.map((rack) => <option key={rack} value={rack}>{rack}</option>)}</select>
        <input aria-label="Quantity" type="number" min="0" value={loc.qty} onChange={(e) => updateLoc(i, 'qty', e.target.value)} />
        <button type="button" className="icon-button remove-allocation" disabled={visibleLocations.length === 1} onClick={() => setForm((old) => ({ ...old, locations: old.locations.filter((_, n) => n !== i) }))} aria-label="Remove location"><Trash2 size={16} /></button>
      </div>)}</div>
      {error && <div className="form-error">{error}</div>}
      <footer className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={saving}><Check size={16} /> Save product</button></footer>
    </form>
  </Modal>;
}
