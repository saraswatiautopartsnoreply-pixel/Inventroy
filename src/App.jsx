import { splitOeNumbers } from '../shared/oe-numbers.js';
import { calculateGstTotals, DEFAULT_GST_RATE, lineGstAmounts, productGstRate } from '../shared/gst.js';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, ArrowDownUp, ArrowRight, Box, Check, ChevronDown, ChevronLeft,
  ChevronRight, Clock3, LayoutDashboard, Link2, LogOut, MapPin, Menu, Plus,
  Search, Settings2, Shield, SlidersHorizontal, Users, Warehouse, X, KeyRound,
  ScanLine, Trash2, AlertTriangle, ClipboardList, PackageCheck, PackagePlus, ShoppingCart,
  BarChart3, FileSpreadsheet, PlugZap, Printer, FileUp, FileDown, UserRound, CarFront, MessageCircle, Moon, Sun, PanelLeftClose, PanelLeftOpen,
} from 'lucide-react';
import { defaultRacks, stockTotal, warehouses } from './data';
import { inventoryWarehouseStock } from './inventory-stock.js';
import { parseProductCsv } from './csv';
import { LocalFitmentContent } from './LocalFitment';
import { InventoryAssistant } from './InventoryAssistant';
import { CreditBuyersPage } from './CreditBuyers';
import { PurchasesPage } from './Purchases';
import './orders-compact.css';
import './checkout-compact.css';
import JsBarcode from 'jsbarcode';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

const NAV = [
  { id: 'Overview', icon: LayoutDashboard }, { id: 'Inventory assistant', icon: MessageCircle }, { id: 'Inventory', icon: Box, section: 'Stock' },
  { id: 'OE mapping', icon: Link2, section: 'Stock' }, { id: 'Local Fitment', icon: CarFront, section: 'Stock' }, { id: 'VIN Decoder', icon: ScanLine, section: 'Stock' }, { id: 'Locations', icon: Warehouse, section: 'Stock' },
  { id: 'Import / export', icon: FileSpreadsheet, section: 'Stock' }, { id: 'Sticker labels', icon: Printer, section: 'Stock' },
  { id: 'Purchase', icon: PackagePlus, section: 'Stock' },
  { id: 'Orders', icon: ClipboardList, section: 'Sales' }, { id: 'Packing', icon: PackageCheck, section: 'Sales' },
  { id: 'Sales history', icon: ShoppingCart, section: 'Sales' }, { id: 'Credit Buyer', icon: Users, section: 'Sales' }, { id: 'Payment Links', icon: Link2, section: 'Sales' }, { id: 'WooCommerce', icon: PlugZap, section: 'Sales' }, { id: 'Website Products', icon: Box, section: 'Sales', parent: 'WooCommerce' }, { id: 'Website Orders', icon: ClipboardList, section: 'Sales', parent: 'WooCommerce' }, { id: 'Car Check', icon: CarFront, section: 'Sales', parent: 'WooCommerce' },
  { id: 'Reports', icon: BarChart3, section: 'Admin' }, { id: 'Team', icon: Users, section: 'Admin' }, { id: 'Activity', icon: Clock3, section: 'Admin' }, { id: 'System settings', icon: Settings2, section: 'Admin' },
];
const pageSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pageFromHash = () => NAV.find(({ id }) => pageSlug(id) === window.location.hash.slice(1))?.id || 'Overview';
const allowedPageFor = (page, user) => user?.role === 'Packer'
  ? ['Orders', 'Packing', 'Inventory assistant'].includes(page) ? page : 'Packing'
  : (['Credit Buyer', 'Purchase'].includes(page) && !canInquire(user)) || (user?.role !== 'Admin' && ['Team', 'Activity', 'System settings'].includes(page)) ? 'Overview' : page;
const ROLE_PERMISSIONS = {
  Admin: { edit: true, sell: true, team: true }, 'Store Manager': { edit: true, sell: true, team: false }, 'Sales Person': { edit: false, sell: true, team: false }, Packer: { edit: false, sell: false, team: false },
};
const canInquire = (user) => ['Admin', 'Store Manager', 'Sales Person'].includes(user?.role);
const PRODUCT_PAGE_SIZE = 25;
const SALES_DATE_FILTERS = [
  { id: '24h', label: 'Daily cycle · 11:59 pm reset' },
  { id: '1d', label: 'Last 24 hours' },
  { id: '7d', label: 'Last week · 7 days' },
  { id: '30d', label: 'Last month · 30 days' },
  { id: '90d', label: 'Last 3 months · 90 days' },
  { id: '180d', label: 'Last 6 months · 180 days' },
  { id: 'custom', label: 'Custom dates' },
];
const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const ORDER_DATE_FILTERS = [{ id: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000 }, { id: '30d', label: 'Last 30 days', ms: 30 * 24 * 60 * 60 * 1000 }, { id: '90d', label: 'Last 90 days', ms: 90 * 24 * 60 * 60 * 1000 }];
const isOrderWithin = (order, range = '24h') => { const filter = ORDER_DATE_FILTERS.find((item) => item.id === range) || ORDER_DATE_FILTERS[0]; const createdAt = new Date(order.createdAt).getTime(); return Number.isFinite(createdAt) && createdAt >= Date.now() - filter.ms; };
const normalizeSearchValue = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const productDisplayName = (product) => String(product?.name || '').trim() || (product?.brand && product?.sku ? `${product.brand} ${product.sku}` : product?.sku || product?.brand || 'Unnamed product');
const displayProductNumber = (product) => Number(product?.productNumber) > 0 ? Number(product.productNumber).toLocaleString('en-IN') : product?.id || '';
const fmt = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;
const GST_RATE = DEFAULT_GST_RATE;
const roundMoney = (amount) => Math.round((Number(amount || 0) + Number.EPSILON) * 100) / 100;
const gstTotal = (amount, includesGst, rate = GST_RATE) => includesGst ? Number(amount || 0) : Number(amount || 0) * (1 + rate / 100);
const totalForWarehouse = (product, code) => product.locations.filter((loc) => loc.warehouse === code).reduce((sum, loc) => sum + Number(loc.qty || 0), 0);
const availableFor = (product, code = 'all') => Math.max(0, product.locations.filter((loc) => code === 'all' || loc.warehouse === code).reduce((sum, loc) => sum + Number(loc.qty || 0) - Number(loc.reserved || 0), 0));
async function api(path, options = {}) {
  const isBinary = options.body instanceof Blob || options.body instanceof FormData || options.body instanceof ArrayBuffer;
  const headers = { Accept: 'application/json', ...(options.body && !isBinary ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', ...options, headers });
  if (response.status === 204) return null;
  const contentType = response.headers.get('content-type') || '';
  const result = contentType.includes('application/json') ? await response.json() : await response.blob();
  if (!response.ok) {
    const failure = new Error(result?.error || `Request failed (${response.status})`);
    failure.code = result?.code;
    failure.status = response.status;
    if (response.status === 401) window.dispatchEvent(new CustomEvent('stockroom:auth-expired', { detail: { code: result?.code, message: result?.error } }));
    throw failure;
  }
  return result;
}


function BarcodeMark({ value, compact = false }) {
  const barcodeRef = useRef(null);
  useEffect(() => { if (barcodeRef.current && value) JsBarcode(barcodeRef.current, value, { format: 'CODE128', displayValue: false, width: compact ? 1 : 1.25, height: compact ? 22 : 29, margin: 3, lineColor: '#1d252b' }); }, [value, compact]);
  return <div className={`barcode ${compact ? 'barcode-compact' : ''}`} aria-label={`Code 128 barcode ${value}`}><svg ref={barcodeRef} role="img" aria-label={`Code 128 barcode ${value}`} /><span>{value}</span></div>;
}

const openModals = [];
let previousBodyStyles;

function Modal({ title, onClose, children, wide = false, className = '' }) {
  const modalId = useRef(Symbol('modal'));
  useEffect(() => {
    const id = modalId.current;
    if (!openModals.length) {
      previousBodyStyles = { overflow: document.body.style.overflow, overscroll: document.body.style.overscrollBehavior };
    }
    openModals.push(id);
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
    return () => {
      const index = openModals.indexOf(id);
      if (index !== -1) openModals.splice(index, 1);
      if (!openModals.length && previousBodyStyles) {
        document.body.style.overflow = previousBodyStyles.overflow;
        document.body.style.overscrollBehavior = previousBodyStyles.overscroll;
        previousBodyStyles = undefined;
      }
    };
  }, []);
  useEffect(() => { const close = (event) => { if (event.key === 'Escape' && openModals.at(-1) === modalId.current) { event.preventDefault(); onClose(); } }; window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close); }, [onClose]);
  return createPortal(<div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && openModals.at(-1) === modalId.current && onClose()}><section className={`modal ${wide ? 'modal-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title}><header className="modal-header"><div><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></header>{children}</section></div>, document.body);
}

function useCreditBuyerWarning() {
  const [matches, setMatches] = useState(null);
  const resolver = useRef(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; resolver.current?.(false); }; }, []);
  const [creditMode, setCreditMode] = useState(false);
  const confirmCreditBuyer = async (customer, paymentMethod) => {
    if (!customer?.name?.trim() && !customer?.phone?.trim() && !customer?.gstin?.trim()) return {};
    if (/^walk[ -]?in customer$/i.test(customer.name?.trim() || '') && !customer.phone?.trim() && !customer.gstin?.trim()) return {};
    const result = await api('/credit-buyers/checkout-check', { method: 'POST', body: JSON.stringify({
      name: customer.name, phone: customer.phone, gstin: customer.gstin,
    }) });
    if (!mounted.current) return null;
    if (!result.matches?.length) return {};
    return new Promise(resolve => { resolver.current = resolve; setCreditMode(paymentMethod === 'credit'); setMatches(result.matches); });
  };
  const decide = (proceed) => { const resolve = resolver.current; resolver.current = null; setMatches(null); resolve?.(proceed); };
  const warning = matches && <Modal title="Credit buyer outstanding" onClose={() => decide(false)} className="checkout-credit-warning">
    <div className="checkout-credit-body" role="alert">
      <p>Matching by name, phone or GSTIN found an outstanding balance. {creditMode ? 'Choose the existing buyer to use their saved name and add this sale to their balance.' : 'Check the buyer before continuing.'}</p>
      {matches.map((match, index) => <div className="checkout-credit-match" key={index}>
        <div><strong>{match.name}</strong><small>{match.phoneEnding ? `Phone ending ${match.phoneEnding} · ` : ''}{match.orders} outstanding order{match.orders === 1 ? '' : 's'}{match.matchedBy === 'name' ? ' · Name match' : ''}</small></div>
        <b>{fmt(match.due)}</b>
        {creditMode && match.buyerOrderId && <button type="button" className="button button-quiet button-small" onClick={() => decide({ creditBuyerOrderId: match.buyerOrderId })}>Use this buyer</button>}
      </div>)}
      {matches.some(match => match.matchedBy === 'name') && <p>Names can be shared. Verify the buyer’s phone or GSTIN before linking.</p>}
      <footer className="checkout-credit-actions"><button type="button" className="button button-quiet" onClick={() => decide(false)}>Go back</button>
        <button type="button" className="button button-primary" onClick={() => decide({})}>{creditMode ? 'Continue without linking' : 'Continue with order'}</button></footer>
    </div>
  </Modal>;
  return { confirmCreditBuyer, warning };
}

function startFitmentResearch(product, requestRef, setResearch) {
  const runId = ++requestRef.current.runId;
  requestRef.current.busy = false;
  const numbers = splitOeNumbers(product.oe);
  const groups = (numbers.length ? numbers : [null]).map(oe => ({ oe, loading: false, error: '', result: null }));
  setResearch({ product, groups, runId });
}

async function checkFitmentNumber(research, index, requestRef, setResearch) {
  const { product, runId, groups } = research;
  if (requestRef.current.busy || requestRef.current.runId !== runId || !groups[index]) return;
  requestRef.current.busy = true;
  const update = changes => {
    if (requestRef.current.runId === runId) setResearch(old => old?.runId === runId ? {
      ...old, groups: old.groups.map((group, position) => position === index ? { ...group, ...changes } : group),
    } : old);
  };
  const group = groups[index];
  update({ loading: true, error: '' });
  try {
    const result = await api(`/products/${encodeURIComponent(product.id)}/fitment-research`, {
      method: 'POST', body: JSON.stringify({ oe: group.oe, includeImage: false, refresh: Boolean(group.result || group.error) }),
    });
    update({ loading: false, error: '', result });
  } catch (failure) {
    update({ loading: false, error: failure.message || 'Research failed. Please retry.' });
  } finally {
    if (requestRef.current.runId === runId) requestRef.current.busy = false;
  }
}

function FitmentResearchResult({ result }) {
  return <>
            <div className="fitment-research-summary">{result.summary}</div>
            {result.fitments?.length ? <div className="fitment-research-list">{result.fitments.map((item, index) => <article className="fitment-research-row" key={`${item.vehicle}-${item.years}-${index}`}>
              <div className="fitment-research-row-head"><strong>{item.vehicle}</strong><span className={`fitment-evidence-badge ${item.status}`}>{item.status === 'confirmed' ? 'Source-confirmed' : 'Possible · verify'}</span></div>
              <div className="fitment-research-meta">{item.years}{item.engine && item.engine !== 'Unknown' ? ` · ${item.engine}` : ''}</div>
              {(item.partReference || item.matchBasis === 'cross-reference') && <div className="fitment-research-meta">Source part: {item.partReference || 'not identified'}{item.matchBasis === 'cross-reference' ? ' · cross-reference; verify before use' : ''}</div>}
              {item.evidence && <p>{item.evidence}</p>}
              {!!item.sourceIds?.length && <div className="fitment-source-links">{item.sourceIds.map((sourceId) => { const source = result.sources?.find((itemSource) => itemSource.id === sourceId); return source && <a key={sourceId} href={source.url} target="_blank" rel="noreferrer">Source {sourceId}: {source.title}</a>; })}</div>}
            </article>)}</div> : <div className="fitment-research-state"><Search size={20} /><strong>No sourced vehicle applications found</strong><span>The available sources did not explicitly connect this number or a documented cross-reference to a vehicle.</span></div>}
            {!!result.sources?.length && <details className="fitment-all-sources"><summary>All sources ({result.sources.length})</summary><ol>{result.sources.map((source) => <li key={source.id}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>)}</ol></details>}
            <div className="fitment-research-disclaimer">AI research can be wrong. Verify fitment with the part manufacturer or an authoritative catalog before confirming compatibility.{result.cached ? ' This report is cached for up to 12 hours.' : ''}</div>
          </>;
}

function FitmentResearchModal({ research, onClose, onCheck }) {
  const { product, groups } = research;
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const [photo, setPhoto] = useState({ status: 'loading', image: null });
  useEffect(() => {
    let active = true;
    setPhoto({ status: 'loading', image: null });
    api(`/products/${encodeURIComponent(product.id)}/research-image`, { method: 'POST', body: JSON.stringify({ refresh: photoAttempt > 0 }) })
      .then(result => { if (active) setPhoto({ status: result.image?.src ? 'ready' : 'missing', image: result.image || null }); })
      .catch(() => { if (active) setPhoto({ status: 'missing', image: null }); });
    return () => { active = false; };
  }, [product.id, photoAttempt]);
  const image = photo.image;
  const completed = groups.filter(group => group.result).length;
  const searching = groups.some(group => group.loading);
  return <Modal title="AI fitment research" onClose={onClose} wide className="fitment-research-modal">
    <div className="fitment-research-content">
      <div className="fitment-research-product"><div className="fitment-product-image">{image?.src ? <img src={image.src} alt={image.alt || `${product.brand} ${product.sku}`} onError={() => setPhoto({ status: 'missing', image: null })} /> : <Box size={20} aria-label="Product photo unavailable" />}</div><div><strong>{product.brand} {product.sku}</strong><span>{groups.length && groups[0].oe ? `${groups.length} OE number${groups.length === 1 ? '' : 's'} · searched separately` : 'Vehicle compatibility lookup'}</span>{image?.source && image.productUrl && <small><a href={image.productUrl} target="_blank" rel="noreferrer">Product photo from {image.source}</a></small>}{photo.status === 'loading' && <small>Loading product photo…</small>}{photo.status === 'missing' && <small>Product photo unavailable. <button type="button" className="text-button" onClick={() => setPhotoAttempt(value => value + 1)}>Retry photo</button> | <a href={"https://spareto.com/products?" + new URLSearchParams({ keywords: product.sku, brand_match: "1" })} target="_blank" rel="noreferrer">Search Spareto by SKU</a></small>}</div></div>
      <div className="fitment-research-progress" role="status">{completed} of {groups.length} results checked · Select a number to search.</div>
      {groups.map((group, index) => <article className="fitment-research-group" key={group.oe || 'sku'}>
        <header className="fitment-group-header"><strong>{group.oe ? `OE: ${group.oe}` : `SKU: ${product.sku}`}</strong><span>{group.loading ? 'Searching…' : group.error ? 'Search failed' : group.result ? 'Complete' : 'Not checked'}</span>
          <button type="button" className="button button-quiet button-small" disabled={searching} onClick={() => onCheck(index)}>{group.loading ? 'Searching…' : group.error ? 'Retry' : group.result ? 'Search again' : 'Check'}</button>
        </header>
        {group.error && <div className="fitment-research-group-body"><div className="fitment-research-error" role="alert">{group.error}</div></div>}
        {group.result && <details className="fitment-group-result" open><summary><span className="fitment-group-expand">View result</span><span className="fitment-group-collapse">Hide result</span><ChevronDown size={16} /></summary>
          <div className="fitment-research-group-body"><FitmentResearchResult result={group.result} /></div>
        </details>}
      </article>)}
    </div>
  </Modal>;
}

function GstRateControl({ rate, onChange }) {
  return <div className="gst-rate-options" role="group" aria-label="GST rate">{[18, 5].map(value => <label className="inline-check" key={value}><input type="checkbox" checked={rate === value} onChange={() => onChange(value)} /><span>{value}% GST</span></label>)}</div>;
}

function ProductForm({ product, racks, user, onClose, onSave }) {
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

function AlternativesModal({ product, products, loading, error, onClose, onSell, onAddToCart, canSell, allowZeroStockSales, onEdit, onDelete, onPrintLabel, onLocalFitment, canViewFitment }) {
  const [contextMenu, setContextMenu] = useState(null);
  const [fitmentResearch, setFitmentResearch] = useState(null);
  const fitmentRequestRef = useRef({ runId: 0, busy: false });
  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = (event) => { if (event.type === 'keydown' && event.key !== 'Escape') return; setContextMenu(null); };
    window.addEventListener('click', close); window.addEventListener('keydown', close);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', close); };
  }, [contextMenu]);
  const openContextMenu = (event, part) => {
    event.preventDefault();
    const width = 260; const height = 200; const gap = 10;
    const x = event.clientX + width + gap <= window.innerWidth ? event.clientX + gap : Math.max(8, event.clientX - width - gap);
    const y = event.clientY + height + gap <= window.innerHeight ? event.clientY + gap : Math.max(8, event.clientY - height - gap);
    setContextMenu({ product: part, x, y });
  };
  const searchFitment = part => startFitmentResearch(part, fitmentRequestRef, setFitmentResearch);
  const alternatives = [...new Map([product, ...products.filter((item) => item.id !== product.id)].map((item) => [item.id, item])).values()];
  return <><Modal title="OE number alternatives" onClose={onClose} wide>
    <div className="oe-modal-intro"><div className="oe-symbol"><Link2 size={19} /></div><div><strong>{productDisplayName(product)}</strong><p>Matching OE number{product.oe.length === 1 ? '' : 's'}: {product.oe.join(' · ') || 'None added'}</p>{canSell && <button className="button button-primary button-small" onClick={() => onAddToCart(product)}><ShoppingCart size={14} /> Add to cart</button>}{canViewFitment && <button className="button button-quiet button-small" onClick={() => { onClose(); onLocalFitment(product); }}><CarFront size={14} /> Local Fitment</button>}</div></div>
    <div className="alternatives-list">{loading ? <div className="alternative-loading" role="status"><Activity size={18} /><span>Loading all parts with matching OE numbers…</span></div> : error ? <div className="form-error" role="alert">{error}</div> : alternatives.length ? <>
      <div className="alternative-heading" aria-hidden="true"><span>Part</span><span>Category</span><span>Available</span><span>Price</span><span>Action</span></div>
      {alternatives.map((alt) => {
      const stock = availableFor(alt);
      const stockLocations = alt.locations.filter((location) => Number(location.qty || 0) - Number(location.reserved || 0) > 0);
      return <div className="alternative-row" key={alt.id} onContextMenu={(event) => openContextMenu(event, alt)}>
        <div className="alternative-main"><strong>{productDisplayName(alt)}</strong><span>{alt.brand} <i>·</i> {alt.sku}</span></div>
        <div className="alternative-category">{alt.category || 'Uncategorised'}</div>
        <div className="alternative-stock"><strong className={stock ? 'stock-good' : 'stock-zero'}>{stock} {alt.unit || 'PCS'}</strong><span>{stockLocations.map((location) => `${location.warehouse || 'Unassigned'}${location.rack ? ` · ${location.rack}` : ''}`).join(', ') || 'No available stock'}</span></div>
        <div className="alternative-price">{fmt(alt.price)}<small>{alt.priceIncludesGst ? 'GST included' : `plus ${productGstRate(alt.gstRate)}% GST`}</small></div>
        {canSell && <div className="alternative-actions"><button className="button button-quiet" onClick={() => onAddToCart(alt)} title={`Add ${productDisplayName(alt)} to cart`}><ShoppingCart size={14} /> Add to cart</button><button className={`button ${stock || allowZeroStockSales ? 'button-primary' : 'button-quiet'}`} disabled={!stock && !allowZeroStockSales} onClick={() => { onSell(alt); onClose(); }} title={stock ? `Sell ${productDisplayName(alt)}` : allowZeroStockSales ? 'Create a backorder sale' : 'No available stock'}><ShoppingCart size={14} />{stock ? 'Sell' : allowZeroStockSales ? 'Backorder' : 'Out of stock'}</button></div>}
      </div>;
    })}</> : <div className="empty-state"><Link2 size={22} /><strong>No alternatives yet</strong><span>Add the same OE number to another product to link them.</span></div>}</div>
    <footer className="modal-actions"><span className="helper-text">Prices and availability update with inventory.</span><button className="button button-primary" onClick={onClose}>Done</button></footer>
  </Modal>{contextMenu && createPortal(<div className="inventory-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" onClick={(event) => event.stopPropagation()}>{canViewFitment && <button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onLocalFitment(part); }}><CarFront size={15} /> Local Fitment</button>}<button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); searchFitment(part); }}><Search size={15} /> AI fitment research</button><button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onPrintLabel(part); }}><Printer size={15} /> Print product label</button><button role="menuitem" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onEdit(part); }}><FileSpreadsheet size={15} /> Edit product</button><button role="menuitem" className="context-delete" onClick={() => { const part = contextMenu.product; setContextMenu(null); onClose(); onDelete(part); }}><Trash2 size={15} /> Delete product</button></div>, document.body)}{fitmentResearch && <FitmentResearchModal research={fitmentResearch} onCheck={index => checkFitmentNumber(fitmentResearch, index, fitmentRequestRef, setFitmentResearch)} onClose={() => { fitmentRequestRef.current.runId += 1; fitmentRequestRef.current.busy = false; setFitmentResearch(null); }} />}</>;
}
function PasskeyManagerModal({ onClose }) {
  const [passkeys, setPasskeys] = useState([]);
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadPasskeys = async () => {
    setLoading(true);
    try { const result = await api('/auth/passkeys'); setPasskeys(result.passkeys || []); }
    catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { loadPasskeys(); }, []);
  const addPasskey = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const optionsJSON = await api('/auth/passkeys/register/options', { method: 'POST', body: JSON.stringify({}) });
      const response = await startRegistration({ optionsJSON });
      const result = await api('/auth/passkeys/register/verify', { method: 'POST', body: JSON.stringify({ response, name }) });
      setNotice(result.message || 'Passkey added.'); setName(''); await loadPasskeys();
    } catch (failure) { setError(failure.name === 'NotAllowedError' ? 'Passkey setup was cancelled or timed out. Try again when ready.' : failure.message); }
    finally { setBusy(false); }
  };
  const removePasskey = async (passkey) => {
    if (!window.confirm(`Remove “${passkey.name}” from this inventory account? You can still sign in with your password.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(`/auth/passkeys/${encodeURIComponent(passkey.credentialId)}`, { method: 'DELETE' }); setPasskeys((items) => items.filter((item) => item.credentialId !== passkey.credentialId)); setNotice('Passkey removed.'); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  return <Modal title="Passkeys & account security" onClose={onClose}>
    <div className="passkey-manager">
      <p>Add a passkey to sign in with your device PIN, fingerprint, or face unlock. If your browser offers a provider choice, select Google Password Manager and the Google account you want to use.</p>
      <div className="passkey-add-row"><label className="field"><span>Passkey name <small>Optional</small></span><input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="e.g. Work phone" /></label><button className="button button-primary" onClick={addPasskey} disabled={busy}>{busy ? 'Setting up…' : 'Add passkey'}</button></div>
      {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="approval-notice" role="status">{notice}</div>}
      <h3>Your passkeys</h3>
      {loading ? <p className="helper-text">Loading passkeys…</p> : passkeys.length ? <div className="passkey-list">{passkeys.map((item) => <article key={item.credentialId}><div><strong>{item.name}</strong><span>{item.backedUp ? 'Synced with your passkey provider' : 'Saved on a device or security key'} · Added {new Date(item.createdAt).toLocaleDateString()}</span></div><button className="button button-danger button-small" disabled={busy} onClick={() => removePasskey(item)}>Remove</button></article>)}</div> : <p className="helper-text">No passkeys connected yet. Add one here after signing in with your password.</p>}
      <p className="passkey-help">When you sign in from another device, choose “use a different device” in the browser prompt. If supported, the browser will show a QR code to scan with your phone. Keep your password as a recovery option.</p>
    </div>
  </Modal>;
}

function Login({ onLogin, onRegister, onPasskeyLogin, sessionNotice }) {
  const [registering, setRegistering] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [role, setRole] = useState('Packer'); const [warehouse, setWarehouse] = useState('KG');
  const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [takeoverMethod, setTakeoverMethod] = useState(''); const [takeoverBusy, setTakeoverBusy] = useState(false);
  const requestTakeover = (method, failure) => { if (failure.code === 'SESSION_IN_USE') { setTakeoverMethod(method); setError(''); } else setError(failure.name === 'NotAllowedError' ? 'Passkey sign-in was cancelled or timed out.' : failure.message); };
  const submit = async (event) => { event.preventDefault(); setError(''); setNotice(''); setTakeoverMethod(''); try { if (registering) { const result = await onRegister({ name, phone, email: email.trim(), password, role, warehouse }); setNotice(result.message); setRegistering(false); setPassword(''); } else await onLogin(email.trim(), password); } catch (failure) { requestTakeover('password', failure); } };
  const signInWithPasskey = async () => { setError(''); setTakeoverMethod(''); setPasskeyBusy(true); try { await onPasskeyLogin(); } catch (failure) { requestTakeover('passkey', failure); } finally { setPasskeyBusy(false); } };
  const confirmTakeover = async () => { setTakeoverBusy(true); setError(''); try { if (takeoverMethod === 'passkey') await onPasskeyLogin(true); else await onLogin(email.trim(), password, true); setTakeoverMethod(''); } catch (failure) { setError(failure.message); setTakeoverMethod(''); } finally { setTakeoverBusy(false); } };
  return <main className="login-screen"><section className="login-aside"><div className="brand-lockup"><span className="brand-icon"><Box size={22} /></span><strong>Saraswati Inventory System</strong></div><div className="login-aside-copy"><h1>Every part,<br />right where it<br />should be.</h1><p>One clear view of your stock across KG, SPB, BG and PB.</p></div><div className="login-footer">Inventory, kept in order.</div></section><section className="login-content"><div className="login-box"><div className="login-mobile-brand"><Box size={21} /> Saraswati Inventory</div><div className="login-heading"><h2>{registering ? 'Create your account' : 'Welcome back'}</h2><p>{registering ? 'Register as a packer or store manager. An admin must approve your account before you can sign in.' : 'Sign in to your inventory workspace.'}</p></div>{sessionNotice && <div className="approval-notice" role="status">{sessionNotice}</div>}<form className="login-form" onSubmit={submit}>
    {registering && <><label className="field"><span>Full name</span><input required minLength="2" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" /></label><label className="field"><span>Phone number</span><input required type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" /></label><label className="field"><span>Account type</span><select value={role} onChange={(e) => setRole(e.target.value)}><option>Packer</option><option>Sales Person</option><option>Store Manager</option></select></label><label className="field"><span>Warehouse</span><select value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>{warehouses.map((item) => <option key={item.code} value={item.code}>{item.code} · {item.name}</option>)}</select></label></>}
    <label className="field"><span>Work email</span><input required type="email" autoComplete="username webauthn" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" /></label><label className="field"><span>Password {registering && <small>At least 12 characters</small>}</span><input required minLength={registering ? 12 : undefined} type="password" autoComplete={registering ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" /></label>{error && <div className="form-error">{error}</div>}{notice && <div className="approval-notice" role="status">{notice}</div>}<button className="button button-primary login-submit">{registering ? 'Submit for approval' : 'Sign in'} <ArrowRight size={16} /></button></form>{takeoverMethod && <section className="session-takeover" role="alert"><strong>This account is signed in on another device</strong><p>Continue here and sign out the other active session? The other person will see a notice and need to sign in again.</p><div><button className="button button-quiet" type="button" disabled={takeoverBusy} onClick={() => setTakeoverMethod('')}>Cancel</button><button className="button button-primary" type="button" disabled={takeoverBusy} onClick={confirmTakeover}>{takeoverBusy ? 'Signing out other device…' : 'Sign out other session & continue'}</button></div></section>}{!registering && <button className="button button-passkey-login" type="button" onClick={signInWithPasskey} disabled={passkeyBusy}>{passkeyBusy ? 'Waiting for passkey…' : 'Sign in with a passkey'}</button>}<button className="login-mode-toggle" onClick={() => { setRegistering((value) => !value); setError(''); setNotice(''); setTakeoverMethod(''); }}>{registering ? 'Already registered? Sign in' : 'New to the system? Register'}</button></div></section></main>;
}

function App() {
  const [wooExpanded, setWooExpanded] = useState(() => {
    if (['Website Products', 'Website Orders', 'Car Check'].includes(pageFromHash())) return true;
    try { return localStorage.getItem('saraswati:woo-expanded') === 'true'; } catch { return false; }
  });
  const toggleWoo = () => setWooExpanded(old => {
    try { localStorage.setItem('saraswati:woo-expanded', String(!old)); } catch { /* storage unavailable */ }
    return !old;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('stockroom:sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { localStorage.setItem('stockroom:sidebar-collapsed', String(next)); } catch { /* Storage may be unavailable. */ }
  };
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('stockroom:theme', next); } catch { /* Storage may be unavailable. */ }
    setTheme(next);
  };
  const themeToggle = <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} aria-pressed={theme === 'dark'}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>;
  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState('');
  const [productPage, setProductPage] = useState(1);
  const [productTotal, setProductTotal] = useState(0);
  const [productSummary, setProductSummary] = useState(null);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  // Team records are server-owned. Never render a stale browser cache or demo
  // roster before the authenticated API has returned the current members.
  const [users, setUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [activity, setActivity] = useState([]);
  const [auditActivity, setAuditActivity] = useState({ events: [], sessions: [], retentionDays: 210 });
  const [auditLoading, setAuditLoading] = useState(false);
  const [customRacks, setCustomRacks] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState('');
  const [passkeyManagerOpen, setPasskeyManagerOpen] = useState(false);
  const [orders, setOrders] = useState([]);
  const [systemSettings, setSystemSettings] = useState({ allowZeroStockSales: true });
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [salesReport, setSalesReport] = useState(null);
  const [wooStatus, setWooStatus] = useState(null);
  const [page, setPage] = useState(pageFromHash);
  useEffect(() => {
    if (['Website Products', 'Website Orders', 'Car Check'].includes(page)) setWooExpanded(true);
  }, [page]);
  const [query, setQuery] = useState('');
  const [searchScope, setSearchScope] = useState(() => pageFromHash() === 'Website Products' ? 'website' : 'inventory');
  const [vehicleDraft, setVehicleDraft] = useState({});
  const [vehicleFilters, setVehicleFilters] = useState({});
  const hasVehicleSearch = Object.values(vehicleFilters).some(Boolean);
  const inventorySearching = query.trim().length >= 2 || hasVehicleSearch;
  const [searchResponse, setSearchResponse] = useState(null);
  const [searchPending, setSearchPending] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [carTypeFilter, setCarTypeFilter] = useState('all');
  const [productCategories, setProductCategories] = useState([]);
  const categoryFilterOptions = useMemo(() => productCategories.map((category) => <option key={category} value={category}>{category}</option>), [productCategories]);
  const [modalProduct, setModalProduct] = useState(null);
  const [editingProduct, setEditingProduct] = useState(null);
  const [altProduct, setAltProduct] = useState(null);
  const [localFitmentProduct, setLocalFitmentProduct] = useState(null);
  const [toast, setToast] = useState('');
  const [rackWarehouse, setRackWarehouse] = useState('KG');
  const [newRack, setNewRack] = useState('');
  const [teamDraft, setTeamDraft] = useState(null);
  const [teamError, setTeamError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [quickSellProduct, setQuickSellProduct] = useState(null);
  const [cartItems, setCartItems] = useState([]);
  const [cartLoadedFor, setCartLoadedFor] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [packers, setPackers] = useState([]);
  const [packerLoading, setPackerLoading] = useState(false);
  const packerRequestRef = useRef(0);
  const [invoiceOrder, setInvoiceOrder] = useState(null);
  const [paymentLinkData, setPaymentLinkData] = useState(null);
  const [paymentLinks, setPaymentLinks] = useState([]);
  const [paymentLinksLoading, setPaymentLinksLoading] = useState(false);
  const [paymentLinksSaving, setPaymentLinksSaving] = useState(false);
  const [razorpayStatus, setRazorpayStatus] = useState({ configured: false, mode: 'test' });
  const [photoOrder, setPhotoOrder] = useState(null);
  const [whatsAppDraft, setWhatsAppDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dataError, setDataError] = useState('');
  const [importProgress, setImportProgress] = useState(null);
  const searchInputRef = useRef(null);
  useEffect(() => {
    const userId = currentUser?.id || '';
    setCartLoadedFor('');
    if (!userId) { setCartItems([]); return; }
    try { setCartItems(JSON.parse(localStorage.getItem(`stockroom-cart:${userId}`) || '[]')); }
    catch { setCartItems([]); }
    setCartLoadedFor(userId);
  }, [currentUser?.id]);
  useEffect(() => {
    if (!currentUser?.id || cartLoadedFor !== currentUser.id) return;
    try { localStorage.setItem(`stockroom-cart:${currentUser.id}`, JSON.stringify(cartItems)); } catch { /* cart remains available for this session */ }
  }, [cartItems, cartLoadedFor, currentUser?.id]);
  const canEdit = ROLE_PERMISSIONS[currentUser?.role]?.edit;
  const canSell = ROLE_PERMISSIONS[currentUser?.role]?.sell;
  const isSalesPerson = currentUser?.role === 'Sales Person';
  const canManageTeam = ROLE_PERMISSIONS[currentUser?.role]?.team;
  const racks = useMemo(() => [...new Set([...defaultRacks, ...customRacks, ...products.flatMap((product) => product.locations.map((location) => location.rack).filter((rack) => rack !== 'BACKORDER'))])].sort(), [customRacks, products]);


  useEffect(() => { api('/auth/me').then((result) => { setCurrentUser(result.user); setPage((current) => allowedPageFor(current, result.user)); }).catch(() => setCurrentUser(null)).finally(() => setAuthLoading(false)); }, []);
  useEffect(() => {
    const handleSessionEnd = (event) => {
      if (!currentUser || !['SESSION_REPLACED', 'SESSION_EXPIRED'].includes(event.detail?.code)) return;
      setSessionNotice(event.detail.code === 'SESSION_REPLACED' ? 'This account was signed in on another device, so this session was signed out.' : 'Your 12-hour sign-in session expired. Please sign in again.');
      setCurrentUser(null); setProducts([]); setProductTotal(0); setProductSummary(null); setProductsLoading(true); setProductsError(''); setActivity([]); setOrders([]); setPasskeyManagerOpen(false); setPage('Overview');
    };
    window.addEventListener('stockroom:auth-expired', handleSessionEnd);
    return () => window.removeEventListener('stockroom:auth-expired', handleSessionEnd);
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const route = `#${pageSlug(page)}`;
    if (window.location.hash !== route) window.history.pushState({ inventoryPage: page }, '', `${window.location.pathname}${window.location.search}${route}`);
    return undefined;
  }, [page, currentUser]);
  useEffect(() => {
    const restorePage = () => {
      const restoredPage = allowedPageFor(pageFromHash(), currentUser);
      setPage(restoredPage);
      if (restoredPage === 'Website Products') setSearchScope('website');
      if (restoredPage === 'Inventory') setSearchScope('inventory');
    };
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const heartbeat = () => api('/auth/heartbeat', { method: 'POST' }).catch(() => {});
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') heartbeat(); };
    heartbeat(); const timer = window.setInterval(heartbeat, 30_000);
    window.addEventListener('focus', heartbeat);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', heartbeat);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    let active = true;
    const loadWorkspace = async () => {
      try {
        if (currentUser.role === 'Packer') { const orderResult = await api('/orders'); if (active) setOrders(orderResult.items); return; }
        const userRequest = currentUser.role === 'Admin' ? api('/users').catch(() => null) : Promise.resolve(null);
        const [orderResult, rackResult, summaryResult, userResult, settingsResult] = await Promise.all([api('/orders'), api('/racks'), api('/products/summary'), userRequest, api('/settings').catch(() => ({ settings: { allowZeroStockSales: true } }))]);
        if (active) {
          setProductSummary(summaryResult); setOrders(orderResult.items);
          setCustomRacks([...new Set(rackResult.items.map((item) => item.rack))]);
          if (userResult) setUsers(userResult.items);
          setSystemSettings(settingsResult.settings);
        }
      } catch (failure) { if (active) setToast(failure.message); }
    };
    loadWorkspace();
    return () => { active = false; };
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser || currentUser.role === 'Packer' || !['Inventory', 'Overview'].includes(page) || inventorySearching) return undefined;
    let active = true;
    const parameters = new URLSearchParams({ page: String(productPage), limit: String(PRODUCT_PAGE_SIZE), warehouse: page === 'Inventory' ? warehouseFilter : 'all', stock: page === 'Inventory' ? stockFilter : 'all', category: page === 'Inventory' ? categoryFilter : 'all', carType: page === 'Inventory' ? carTypeFilter : 'all' });
    setProductsLoading(true); setProductsError('');
    api(`/products?${parameters}`).then((result) => { if (active) { setProducts(result.items); setProductTotal(result.total); } })
      .catch((failure) => { if (active) { setProducts([]); setProductTotal(0); setProductsError(failure.message); } })
      .finally(() => { if (active) setProductsLoading(false); });
    return () => { active = false; };
  }, [currentUser, page, productPage, query, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, inventoryRevision, vehicleFilters, inventorySearching, hasVehicleSearch]);
  useEffect(() => {
    if (!currentUser || currentUser.role === 'Packer') return undefined;
    let active = true;
    api('/products/categories').then((result) => { if (active) setProductCategories(result.items || []); }).catch(() => {});
    return () => { active = false; };
  }, [currentUser, inventoryRevision]);
  useEffect(() => {
    if (!['Team', 'Activity'].includes(page) || currentUser?.role !== 'Admin') return undefined;
    let active = true;
    setUsersLoading(true);
    const refreshUsers = async () => {
      try { const result = await api('/users'); if (active) setUsers(result.items); }
      catch { /* Keep the last live roster and retry while the page is open. */ }
      finally { if (active) setUsersLoading(false); }
    };
    refreshUsers(); const timer = window.setInterval(refreshUsers, page === 'Activity' ? 15_000 : 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, currentUser]);
  useEffect(() => {
    if (page !== 'System settings' || currentUser?.role !== 'Admin') return undefined;
    let active = true;
    api('/settings').then((result) => { if (active) setSystemSettings(result.settings); }).catch((failure) => { if (active) setToast(failure.message); });
    return () => { active = false; };
  }, [page, currentUser]);
  useEffect(() => {
    if (page !== 'Payment Links' || !canInquire(currentUser)) return undefined;
    let active = true;
    setPaymentLinksLoading(true);
    Promise.all([api('/payment-links'), api('/payments/razorpay/status')])
      .then(([links, status]) => { if (active) { setPaymentLinks(links.items); setRazorpayStatus(status.razorpay); } })
      .catch((failure) => { if (active) setToast(failure.message); })
      .finally(() => { if (active) setPaymentLinksLoading(false); });
    return () => { active = false; };
  }, [page, currentUser]);
  useEffect(() => {
    if (page !== 'Activity' || currentUser?.role !== 'Admin') return undefined;
    let active = true; setAuditLoading(true);
    const refresh = async () => { try { const result = await api('/activity'); if (active) setAuditActivity(result); } catch (failure) { if (active) setToast(failure.message); } finally { if (active) setAuditLoading(false); } };
    refresh(); const timer = window.setInterval(refresh, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const isPacker = currentUser.role === 'Packer';
    const needsProducts = !isPacker && ['Inventory', 'Overview'].includes(page) && !inventorySearching;
    const needsSummary = !isPacker && page === 'Overview';
    const needsOrders = isPacker
      ? ['Orders', 'Packing'].includes(page)
      : ['Overview', 'Orders', 'Packing', 'Website Orders', 'Sales history'].includes(page);
    if (!needsProducts && !needsSummary && !needsOrders) return undefined;
    let active = true;
    let timer;
    const poll = async () => {
      if (!active) return;
      if (document.visibilityState === 'visible') {
        try {
          const productParameters = new URLSearchParams({ page: String(productPage), limit: String(PRODUCT_PAGE_SIZE), warehouse: page === 'Inventory' ? warehouseFilter : 'all', stock: page === 'Inventory' ? stockFilter : 'all', category: page === 'Inventory' ? categoryFilter : 'all', carType: page === 'Inventory' ? carTypeFilter : 'all' });
          const productRequest = needsProducts ? api(`/products?${productParameters}`) : Promise.resolve(null);
          const summaryRequest = needsSummary ? api('/products/summary') : Promise.resolve(null);
          const orderRequest = needsOrders ? api('/orders') : Promise.resolve(null);
          const [productResult, summaryResult, orderResult] = await Promise.all([productRequest, summaryRequest, orderRequest]);
          if (active) {
            if (productResult) { setProducts(productResult.items); setProductTotal(productResult.total); }
            if (summaryResult) setProductSummary(summaryResult);
            if (orderResult) setOrders(orderResult.items);
          }
        } catch { /* retry on the next staggered refresh */ }
      }
      if (active) timer = window.setTimeout(poll, 20_000 + Math.random() * 5_000);
    };
    timer = window.setTimeout(poll, 8_000 + Math.random() * 12_000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [currentUser, page, productPage, query, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, inventoryRevision, vehicleFilters, inventorySearching, hasVehicleSearch]);
  useEffect(() => { setProductPage(1); }, [query, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, vehicleFilters]);
  useEffect(() => {
    const searchTerm = query.trim();
    if (currentUser?.role === 'Packer' || searchScope !== 'inventory' || (searchTerm.length < 2 && !hasVehicleSearch)) {
      setSearchResponse(null); setSearchPending(false); setSearchError('');
      return undefined;
    }
    const controller = new AbortController();
    setSearchResponse(null); setSearchPending(true); setSearchError('');
    const timer = window.setTimeout(async () => {
      try {
        const parameters = new URLSearchParams({ q: searchTerm, warehouse: warehouseFilter, stock: stockFilter, category: categoryFilter, carType: carTypeFilter, page: String(productPage), mode: 'product', ...Object.fromEntries(Object.entries(vehicleFilters).map(([key, value]) => ['vehicle_' + key, value])) });
        const response = await fetch(`/api/products/search?${parameters}`, { signal: controller.signal, credentials: 'same-origin', headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Search API returned ${response.status}`);
        if (!controller.signal.aborted) setSearchResponse(result);
      } catch (error) {
        if (error.name !== 'AbortError') { setSearchResponse(null); setSearchError(error.message || 'Search failed. Please retry.'); }
      } finally {
        if (!controller.signal.aborted) setSearchPending(false);
      }
    }, 320);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, searchScope, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, currentUser, productPage, inventoryRevision, vehicleFilters, inventorySearching, hasVehicleSearch]);
  useEffect(() => {
    const shortcut = (event) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' || event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) { event.preventDefault(); window.setTimeout(() => searchInputRef.current?.focus(), 0); } };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(() => setToast(''), 3000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { window.scrollTo(0, 0); }, [page]);

  const addActivity = (action, detail) => setActivity((old) => [{ id: `a-${Date.now()}`, user: currentUser?.name || 'You', action, detail, time: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) }, ...old]);
  const handleLogin = async (email, password, forceSession = false) => { const result = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, forceSession }) }); setSessionNotice(''); setCurrentUser(result.user); setPage(result.user.role === 'Packer' ? 'Packing' : 'Overview'); };
  const handlePasskeyLogin = async (forceSession = false) => {
    const optionsJSON = await api('/auth/passkeys/authentication/options', { method: 'POST', body: JSON.stringify({}) });
    const response = await startAuthentication({ optionsJSON });
    const result = await api('/auth/passkeys/authentication/verify', { method: 'POST', body: JSON.stringify({ response, forceSession }) });
    setSessionNotice('');
    setCurrentUser(result.user); setPage(result.user.role === 'Packer' ? 'Packing' : 'Overview');
  };
  const handleRegister = async (payload) => api('/auth/register', { method: 'POST', body: JSON.stringify(payload) });
  const handleLogout = async () => { try { await api('/auth/logout', { method: 'POST' }); } finally { setCurrentUser(null); setProducts([]); setProductTotal(0); setProductSummary(null); setProductsLoading(true); setProductsError(''); setActivity([]); setSearchResponse(null); setQuery(''); setOrders([]); setPage('Overview'); setSessionNotice(''); } };
  const saveProduct = async (payload) => {
    try {
      const { localRows = [], ...productPayload } = payload;
      const result = await api(payload.id ? `/products/${encodeURIComponent(payload.id)}` : '/products', { method: payload.id ? 'PUT' : 'POST', body: JSON.stringify(productPayload) });
      const saved = result.product;
      setProducts((old) => payload.id ? old.map((item) => item.id === saved.id ? saved : item) : [saved, ...old].slice(0, PRODUCT_PAGE_SIZE));
      setSearchResponse((old) => old ? { ...old, items: payload.id ? old.items.map((item) => item.id === saved.id ? saved : item) : old.items, total: payload.id ? old.total : old.total + 1 } : old);
      if (saved.category) setProductCategories((old) => [...new Set([...old, saved.category])].sort((left, right) => left.localeCompare(right)));
      if (!payload.id) setProductTotal((count) => count + 1);
      setInventoryRevision((revision) => revision + 1);
      api('/products/summary').then(setProductSummary).catch(() => {});
      addActivity(payload.id ? 'Updated product' : 'Added product', `${saved.sku} · ${productDisplayName(saved)}`);
      if (localRows.length) {
        try { await api(`/products/${encodeURIComponent(saved.id)}/local-fitments`, { method: 'POST', body: JSON.stringify({ rows: localRows }) }); }
        catch (failure) { throw Object.assign(new Error('Product saved, but local fitment could not be saved. Please retry. ' + failure.message), { savedId: saved.id }); }
      }
      setModalProduct(null); setToast(payload.id ? 'Product updated' : `Product added · ID ${displayProductNumber(saved)}`);
    } catch (failure) { throw failure; }
  };
  const deleteProduct = async (product) => {
    const onHand = stockTotal(product);
    const detail = onHand ? ` This removes ${onHand} units across its warehouse locations as well.` : '';
    if (!window.confirm(`Permanently delete ${productDisplayName(product)} (${product.sku})?${detail} This cannot be undone.`)) return;
    try {
      await api(`/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
      setProducts((old) => old.filter((item) => item.id !== product.id));
      setSearchResponse((old) => old ? { ...old, items: old.items.filter((item) => item.id !== product.id), total: Math.max(0, old.total - 1) } : old);
      setProductTotal((count) => Math.max(0, count - 1));
      setInventoryRevision((revision) => revision + 1);
      api('/products/summary').then(setProductSummary).catch(() => {});
      addActivity('Deleted product', `${product.sku} · ${productDisplayName(product)}`);
      if (editingProduct?.id === product.id) { setEditingProduct(null); setModalProduct(null); }
      setToast(`${product.sku} deleted`);
    } catch (failure) { setToast(failure.message); }
  };
  const localQueryProducts = products.filter((p) => {
    const searchTerm = normalizeSearchValue(query);
    if (!inventorySearching) return true;
    const fields = [p.name, p.sku, p.brand, ...(p.oe || []), p.barcode, p.category, ...(p.vehicleFitment || []).flatMap((fitment) => [fitment.make, fitment.model, fitment.engine])];
    return !query.trim() || (searchTerm
      ? fields.some((value) => normalizeSearchValue(value).includes(searchTerm))
      : fields.some((value) => String(value || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  });
  const searchProducts = inventorySearching ? (searchResponse?.items || []) : localQueryProducts;
  const filteredProducts = searchProducts.filter((p) => {
    const warehouseMatch = warehouseFilter === 'all' || p.locations.some((loc) => loc.warehouse === warehouseFilter);
    const quantity = availableFor(p, warehouseFilter);
    const stockMatch = stockFilter === 'all' || (stockFilter === 'in' && quantity > 0) || (stockFilter === 'out' && quantity <= 0) || (stockFilter === 'low' && quantity > 0 && quantity <= Number(p.reorderPoint || 5));
    return warehouseMatch && stockMatch && (categoryFilter === 'all' || p.category === categoryFilter) && (carTypeFilter === 'all' || p.carType === carTypeFilter);
  }).slice(0, PRODUCT_PAGE_SIZE);
  const openEdit = (product) => { if (canEdit) { setEditingProduct(product); setModalProduct(product); } };
  const showAlternatives = (product) => {
    setAltProduct({ product, products: [product], loading: Boolean(product?.oe?.length), error: '' });
    if (!product?.oe?.length) { setAltProduct({ product, products: [product], loading: false, error: '' }); return; }
    api(`/products/${encodeURIComponent(product.id)}/alternatives`).then((result) => {
      setAltProduct((current) => current?.product.id === product.id ? { ...current, products: result.items?.length ? result.items : [product], loading: false } : current);
    }).catch((failure) => {
      setAltProduct((current) => current?.product.id === product.id ? { ...current, products: [product], loading: false, error: `Could not load all matching parts. ${failure.message}` } : current);
    });
  };
  const addToCart = (product) => {
    if (!product?.sku) return;
    setCartItems((old) => {
      const existing = old.find((item) => item.product.sku === product.sku);
      return existing
        ? old.map((item) => item.product.sku === product.sku ? { ...item, quantity: Number(item.quantity || 1) + 1 } : item)
        : [...old, { product, quantity: 1 }];
    });
    setToast(`${productDisplayName(product)} added to cart`);
  };
  const updateCartQuantity = (sku, quantity) => setCartItems((old) => old.map((item) => item.product.sku === sku ? { ...item, quantity: Math.max(1, Math.floor(Number(quantity) || 1)) } : item));
  const removeCartItem = (sku) => setCartItems((old) => old.filter((item) => item.product.sku !== sku));
  const openCartCheckout = async () => {
    setCartOpen(false);
    if (!isSalesPerson) await loadPackers(currentUser.warehouse || 'KG');
    setOrderModalOpen(true);
  };
  const navClick = (name) => { if (['Website Products', 'Website Orders', 'Car Check'].includes(name)) setWooExpanded(true); if (currentUser?.role === 'Packer' && !['Orders', 'Packing', 'Inventory assistant'].includes(name)) return; if (name === 'Inventory') setSearchScope('inventory'); if (name === 'Website Products') setSearchScope('website'); setPage(name); setMenuOpen(false); setQuery(''); };
  const selectSearchScope = (scope) => { setSearchScope(scope); setPage(scope === 'website' ? 'Website Products' : 'Inventory'); window.requestAnimationFrame(() => searchInputRef.current?.focus()); };
  const updateGlobalSearch = (value) => { setQuery(value); const destination = searchScope === 'website' ? 'Website Products' : 'Inventory'; if (page !== destination) setPage(destination); };
  const addNewProduct = () => { setEditingProduct(null); setModalProduct({}); };
  const loadPackers = async (warehouse) => { const requestId = ++packerRequestRef.current; setPackerLoading(true); setPackers([]); try { const result = await api(`/users/packers?warehouse=${encodeURIComponent(warehouse)}`); if (requestId === packerRequestRef.current) setPackers(result.items); return result.items; } catch (failure) { if (requestId === packerRequestRef.current) { setPackers([]); setToast(failure.message); } return []; } finally { if (requestId === packerRequestRef.current) setPackerLoading(false); } };
  const openQuickSell = async (product) => { const firstLocation = product.locations.find((location) => availableFor(product, location.warehouse) > 0); const warehouse = currentUser.role === 'Store Manager' ? (currentUser.warehouse || 'KG') : firstLocation?.warehouse || currentUser.warehouse || 'KG'; setQuickSellProduct(product); if (!isSalesPerson) await loadPackers(warehouse); else { setPackers([]); setPackerLoading(false); } };
  const openStickerGenerator = (product) => {
    const fitments = (product.vehicleFitment || []).slice(0, 2).map((fitment) => [fitment.make, fitment.model, fitment.yearFrom, fitment.yearTo, fitment.engine].filter(Boolean).join(' '));
    const params = new URLSearchParams({
      name: productDisplayName(product),
      sku: product.sku || '',
      oe: (product.oe || []).join(', '),
      vehicle1: fitments[0] || '',
      vehicle2: fitments[1] || '',
      from: 'inventory',
    });
    window.open(`/sticker-gen-v2.html?${params.toString()}`, '_blank', 'noopener,noreferrer');
  };
  const openNewOrder = async () => { setOrderModalOpen(true); if (isSalesPerson) { setPackers([]); setPackerLoading(false); return; } await loadPackers(currentUser.warehouse || 'KG'); };
  const addRack = async () => {
    const label = newRack.trim().toUpperCase();
    if (!/^G-\d+[A-E]$/.test(label)) { setToast('Use a rack format like G-160A.'); return; }
    try { await api('/racks', { method: 'POST', body: JSON.stringify({ warehouse: rackWarehouse, rack: label }) }); setCustomRacks((old) => [...new Set([...old, label])]); setNewRack(''); addActivity('Added rack location', `${rackWarehouse} · ${label}`); setToast(`${label} added to ${rackWarehouse}`); }
    catch (failure) { setToast(failure.message); }
  };

  const reloadOrders = async () => { const result = await api('/orders'); setOrders(result.items); };
  const createOrder = async (payload) => { const result = await api('/orders', { method: 'POST', body: JSON.stringify(payload) }); setOrders((old) => [result.order, ...old]); setCartItems([]); if (result.order.status !== 'pending_approval') { try { const productResult = await api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`); setProducts(productResult.items); setProductTotal(productResult.total); } catch { /* periodic refresh reconciles catalog prices and stock */ } } setOrderModalOpen(false); setToast(result.message || (result.order.assignedName ? `Order assigned to ${result.order.assignedName} for packing.` : `Order ${result.order.orderNumber} created and queued for packing.`)); };
  const createQuickSale = async (payload) => {
    const result = await api('/orders', { method: 'POST', body: JSON.stringify(payload) });
    setOrders((old) => [result.order, ...old]);
    if (result.order.status !== 'pending_approval') {
      try { const productResult = await api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`); setProducts(productResult.items); setProductTotal(productResult.total); } catch { /* the ten-second refresh will reconcile stock */ }
    }
    setQuickSellProduct(null); if (result.order.status !== 'pending_approval') setInvoiceOrder(result.order);
    setToast(result.message || `${result.order.items[0].sku} sold and assigned to ${result.order.assignedName}.`);
  };
  const approveSalesRequest = async (order, message) => { setOrders((old) => old.map((entry) => entry.id === order.id ? order : entry)); if (order.status !== 'pending_approval' || order.stockDeductedAt) { try { const productResult = await api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`); setProducts(productResult.items); setProductTotal(productResult.total); } catch { /* inventory refresh reconciles stock after review */ } } setToast(message || `${order.orderNumber} review saved.`); };
  const openPaymentLink = async (order) => {
    try {
      if (order.paymentLink?.url && ['created', 'partially_paid'].includes(order.paymentLink.status)) {
        setPaymentLinkData({ order, paymentLink: order.paymentLink });
        return;
      }
      const result = await api(`/orders/${encodeURIComponent(order.id)}/payment-link`, { method: 'POST' });
      setOrders((old) => old.map((item) => item.id === order.id ? result.order : item));
      setPaymentLinkData({ order: result.order, paymentLink: result.paymentLink });
      setToast(result.reused ? 'Existing Razorpay payment link opened.' : 'Razorpay payment link created.');
    } catch (failure) { setToast(failure.message); }
  };
  const createCustomPaymentLink = async (payload) => {
    setPaymentLinksSaving(true);
    try {
      const result = await api('/payment-links', { method: 'POST', body: JSON.stringify(payload) });
      setPaymentLinks((old) => [result.paymentLink, ...old]);
      setToast('Custom Razorpay payment link created.');
      return result.paymentLink;
    } catch (failure) { setToast(failure.message); throw failure; }
    finally { setPaymentLinksSaving(false); }
  };
  const refreshCustomPaymentLinks = async () => {
    setPaymentLinksLoading(true);
    try {
      const sync = await api('/payment-links/refresh', { method: 'POST' });
      const [links, status] = await Promise.all([api('/payment-links'), api('/payments/razorpay/status')]);
      setPaymentLinks(links.items); setRazorpayStatus(status.razorpay);
      setToast(sync.failed ? `${sync.message} ${sync.failed} could not be checked; verify Razorpay configuration.` : sync.message);
    } catch (failure) { setToast(failure.message); }
    finally { setPaymentLinksLoading(false); }
  };
  const saveSystemSettings = async (values) => {
    setSettingsSaving(true);
    try {
      const result = await api('/settings', { method: 'PATCH', body: JSON.stringify(values) });
      setSystemSettings(result.settings);
      setToast('System settings saved.');
    } catch (failure) { setToast(failure.message); throw failure; }
    finally { setSettingsSaving(false); }
  };
  const addTeamMember = async (user) => { try { const result = await api('/users', { method: 'POST', body: JSON.stringify(user) }); setUsers((old) => [...old, result.user]); setTeamDraft(null); setTeamError(''); setToast(`Team member added · temporary password: ${result.temporaryPassword}`); } catch (failure) { setTeamError(failure.message); } };
  const changeTeamRole = async (id, role) => { try { const result = await api(`/users/${encodeURIComponent(id)}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }); setUsers((old) => old.map((user) => user.id === id ? result.user : user)); setToast(`Role updated for ${result.user.name}`); } catch (failure) { setToast(failure.message); } };
  const changeTeamWarehouse = async (id, warehouse) => { try { const result = await api(`/users/${encodeURIComponent(id)}/warehouse`, { method: 'PATCH', body: JSON.stringify({ warehouse }) }); setUsers((old) => old.map((user) => user.id === id ? result.user : user)); setToast(`Warehouse updated for ${result.user.name}`); } catch (failure) { setToast(failure.message); } };
  const approveUser = async (id) => { try { const result = await api(`/users/${encodeURIComponent(id)}/approval`, { method: 'PATCH', body: JSON.stringify({ approved: true }) }); setUsers((old) => old.map((user) => user.id === id ? result.user : user)); setToast(`Approved account for ${result.user.name}`); } catch (failure) { setToast(failure.message); } };
  const deleteTeamMember = async (user) => {
    if (!window.confirm(`Permanently delete ${user.name}'s account? They will no longer be able to sign in. Their historical activity records will be retained.`)) return;
    try { await api(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' }); setUsers((old) => old.filter((item) => item.id !== user.id)); setToast(`${user.name}'s account was deleted.`); }
    catch (failure) { setToast(failure.message); }
  };
  const acceptOrder = async (order) => { try { const result = await api(`/orders/${encodeURIComponent(order.id)}/accept`, { method: 'POST' }); setOrders((old) => old.map((item) => item.id === order.id ? result.order : item)); if (currentUser?.role !== 'Packer') await api('/products').then((data) => setProducts(data.items)); setToast(`${order.orderNumber} accepted for packing`); } catch (failure) { setToast(failure.message); } };
  const changeOrderStatus = async (order, status) => { try { const result = await api(`/orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); setOrders((old) => old.map((item) => item.id === order.id ? result.order : item)); if (currentUser?.role !== 'Packer') await api('/products').then((data) => setProducts(data.items)); setToast(`${order.orderNumber} marked ${status.replaceAll('_', ' ')}`); } catch (failure) { setToast(failure.message); } };
  const loadReports = async () => { try { setSalesReport(await api('/reports/sales')); } catch (failure) { setToast(failure.message); } };
  const loadWooStatus = async () => {
    try {
      const status = await api('/integrations/woocommerce/status');
      if (!status.configured) { setWooStatus(status); return; }
      try { setWooStatus({ ...status, ...(await api('/integrations/woocommerce/test', { method: 'POST' })) }); }
      catch (failure) { setWooStatus({ ...status, connected: false, connectionError: failure.message }); }
    } catch (failure) { setToast(failure.message); }
  };
  useEffect(() => { if (['Overview', 'Reports'].includes(page) && currentUser) loadReports(); if (['WooCommerce', 'Website Products', 'Website Orders', 'Car Check'].includes(page) && canInquire(currentUser)) loadWooStatus(); }, [page, currentUser]);
  const runWooAction = async (action, payload) => { setBusy(true); try { const result = await api(`/integrations/woocommerce/${action}`, { method: 'POST', ...(payload ? { body: JSON.stringify(payload) } : {}) }); setToast(result.message); if (action.includes('pull')) { const [p, o] = await Promise.all([api('/products'), api('/orders')]); setProducts(p.items); setOrders(o.items); } return result; } catch (failure) { setToast(failure.message); return null; } finally { setBusy(false); } };
  const assignWebsiteOrder = async (orderId, warehouse, packerId) => {
    setBusy(true);
    try {
      const result = await api(`/orders/${encodeURIComponent(orderId)}/assign`, { method: 'POST', body: JSON.stringify({ warehouse, packerId }) });
      setOrders((old) => old.map((order) => order.id === orderId ? result.order : order));
      setToast(result.message);
      return result;
    } catch (failure) { setToast(failure.message); return null; }
    finally { setBusy(false); }
  };
  const importWebsiteOrders = async (status = 'processing') => {
    const result = await runWooAction('orders/pull', { status });
    if (result) navClick('Website Orders');
  };
  const handleImport = async (file, warehouse, updateMatchingOnly) => {
    setBusy(true); setDataError('');
    let completed = 0; let total = 0; let inserted = 0; let updated = 0; let skipped = 0; let failed = 0; let firstError = '';
    try {
      setImportProgress({ warehouse, stage: 'reading', completed: 0, total: 0, percent: null, message: 'Reading the selected CSV file…' });
      const text = await file.text();
      setImportProgress({ warehouse, stage: 'parsing', completed: 0, total: 0, percent: null, message: 'Checking columns and preparing product rows…' });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const parsed = parseProductCsv(text); total = parsed.length;
      setImportProgress({ warehouse, stage: 'importing', completed: 0, total, percent: 0, message: `Prepared ${total.toLocaleString()} products. Starting import…`, batch: 0, batches: Math.ceil(total / 1000) });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      for (let start = 0; start < total; start += 1000) {
        const batch = parsed.slice(start, start + 1000);
        setImportProgress({ warehouse, stage: 'importing', completed, total, percent: Math.floor((completed / total) * 100), message: `Saving batch ${Math.floor(start / 1000) + 1} of ${Math.ceil(total / 1000)}…`, batch: Math.floor(start / 1000) + 1, batches: Math.ceil(total / 1000) });
        await new Promise((resolve) => requestAnimationFrame(resolve));
        let result;
        try { result = await api('/products/import', { method: 'POST', body: JSON.stringify({ warehouse, mode: updateMatchingOnly ? 'update-matching' : 'add-and-update', products: batch }) }); }
        catch (failure) { throw new Error(`Import stopped after ${completed.toLocaleString()} of ${total.toLocaleString()} products. ${failure.message}`); }
        completed += batch.length; inserted += result.inserted; updated += result.updated; skipped += result.skipped || 0; failed += result.failed;
        if (!firstError && result.errors?.length) firstError = `${result.errors[0].sku || `row ${result.errors[0].row}`}: ${result.errors[0].error}`;
        setImportProgress({ warehouse, stage: 'importing', completed, total, percent: Math.floor((completed / total) * 100), message: `Processed ${completed.toLocaleString()} of ${total.toLocaleString()} products`, batch: Math.floor((start + batch.length - 1) / 1000) + 1, batches: Math.ceil(total / 1000) });
      }
      setImportProgress({ warehouse, stage: 'finalizing', completed, total, percent: 99, message: 'Import saved. Refreshing inventory totals…', batch: Math.ceil(total / 1000), batches: Math.ceil(total / 1000) });
      const [productResult, summaryResult] = await Promise.all([api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`), api('/products/summary')]);
      setProducts(productResult.items); setProductTotal(productResult.total); setProductSummary(summaryResult);
      setDataError(`${warehouse} import complete: ${inserted.toLocaleString()} added, ${updated.toLocaleString()} products updated by ID, ${skipped.toLocaleString()} rows without a matching ID skipped, ${failed.toLocaleString()} failed. Other warehouse stock and user accounts were not changed.${firstError ? ` First issue: ${firstError}` : ''}`);
      setImportProgress({ warehouse, stage: 'complete', completed: total, total, percent: 100, message: `Import complete · ${total.toLocaleString()} products processed`, batch: Math.ceil(total / 1000), batches: Math.ceil(total / 1000) });
    }
    catch (failure) {
      setDataError(failure.message);
      setImportProgress((current) => ({ warehouse, stage: 'error', completed, total, percent: total ? Math.floor((completed / total) * 100) : null, message: failure.message, batch: current?.batch || 0, batches: current?.batches || (total ? Math.ceil(total / 1000) : 0) }));
    }
    finally { setBusy(false); }
  };
  const exportProducts = (warehouse, filterBy = '', filterValue = '') => { const params = new URLSearchParams({ warehouse }); if (filterBy) { params.set('filterBy', filterBy); params.set('filterValue', filterValue.trim()); } const anchor = document.createElement('a'); anchor.href = `/api/products/export?${params.toString()}`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setToast(`${warehouse} ${filterBy ? `${filterBy} filtered` : 'full warehouse'} export started`); };

  if (authLoading) return <div className="auth-loading"><span className="live-dot" /> Checking your secure session…</div>;
  if (!currentUser) return <>{<div className="login-theme-toggle">{themeToggle}</div>}<Login onLogin={handleLogin} onRegister={handleRegister} onPasskeyLogin={handlePasskeyLogin} sessionNotice={sessionNotice} /></>;

  const totalUnits = productSummary?.totalUnits ?? products.reduce((sum, p) => sum + stockTotal(p), 0);
  const lowStock = productSummary?.lowStock ?? products.filter((p) => availableFor(p) <= Number(p.reorderPoint || 5)).length;
  const recentOrderCount = orders.filter((order) => isOrderWithin(order) && (currentUser.role !== 'Packer' || ['ready_to_pack', 'accepted', 'packing'].includes(order.status))).length;
  const recentWebsiteOrderCount = orders.filter((order) => order.source === 'woocommerce' && order.status === 'ready_to_pack' && !order.assignedTo && isOrderWithin(order)).length;
  const pageTitle = page;

  return <div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
    <aside id="main-sidebar" className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
      <div className="brand-lockup"><span className="brand-icon"><Box size={22} /></span><strong>Saraswati Inventory</strong></div>
      <nav className="side-nav" aria-label="Main navigation">{NAV.filter(({ id, parent }) => (!parent || wooExpanded) && (currentUser.role === 'Packer' ? ['Orders', 'Packing', 'Inventory assistant'].includes(id) : !['OE mapping', 'Locations'].includes(id) && (id !== 'Local Fitment' || canInquire(currentUser)) && (id !== 'Team' || currentUser.role === 'Admin') && (id !== 'Activity' || currentUser.role === 'Admin') && (id !== 'System settings' || currentUser.role === 'Admin'))).map(({ id, icon: Icon, section, parent }, index, items) => <Fragment key={id}>{section && (index === 0 || items[index - 1].section !== section) && <span className="nav-section-label">{section}</span>}{id === 'WooCommerce' ? <div className="nav-parent-row"><button className={`nav-item ${parent ? 'nav-sub-item' : ''} ${page === id ? 'nav-active' : ''}`} onClick={() => navClick(id)}><Icon size={parent ? 16 : 19} strokeWidth={1.8} /><span>{id}</span>{id === 'Inventory' && <span className="nav-count">{productTotal.toLocaleString('en-IN')}</span>}{id === 'Orders' && <span className="nav-count">{recentOrderCount}</span>}{id === 'Website Orders' && <span className="nav-count">{recentWebsiteOrderCount}</span>}</button><button type="button" className="nav-expand-toggle" aria-label={wooExpanded ? 'Hide WooCommerce submenus' : 'Show WooCommerce submenus'} aria-expanded={wooExpanded} onClick={toggleWoo}><ChevronDown size={16} /></button></div> : <button className={`nav-item ${parent ? 'nav-sub-item' : ''} ${page === id ? 'nav-active' : ''}`} onClick={() => navClick(id)}><Icon size={parent ? 16 : 19} strokeWidth={1.8} /><span>{id}</span>{id === 'Inventory' && <span className="nav-count">{productTotal.toLocaleString('en-IN')}</span>}{id === 'Orders' && <span className="nav-count">{recentOrderCount}</span>}{id === 'Website Orders' && <span className="nav-count">{recentWebsiteOrderCount}</span>}</button>}</Fragment>)}</nav>
      <div className="sidebar-bottom"><div className="warehouse-status"><span className="live-dot" /><div><strong>Inventory service</strong><small>Connected</small></div><span className="sync-pulse" /></div><button className="user-menu" onClick={handleLogout}><span className="avatar">{currentUser.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}</span><span className="user-info"><strong>{currentUser.name}</strong><small>{currentUser.role}</small></span><LogOut size={16} /></button></div>
    </aside>
    {menuOpen && <button className="mobile-scrim" onClick={() => setMenuOpen(false)} aria-label="Close navigation" />}
    <main className="main-content">
      <header className="topbar"><button className="sidebar-toggle" type="button" onClick={toggleSidebar} aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'} aria-expanded={!sidebarCollapsed} aria-controls="main-sidebar" title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}>{sidebarCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}</button><button className="mobile-menu icon-button" onClick={() => setMenuOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>{currentUser.role !== 'Packer' && <label className="global-search"><Search size={19} /><input ref={searchInputRef} value={query} onChange={(event) => updateGlobalSearch(event.target.value)} placeholder={searchScope === 'website' ? 'Search website products by name or SKU' : 'Search SKU, OE, part number, product name or brand'} aria-label={searchScope === 'website' ? 'Search website products' : 'Search inventory'} /><select className="global-search-scope" aria-label="Search in" value={searchScope} onChange={(event) => selectSearchScope(event.target.value)}><option value="inventory">Inventory</option><option value="website">Website products</option></select><kbd>/</kbd></label>}<div className="topbar-right">{themeToggle}{canSell && <button type="button" className="assistant-topbar-cart topbar-cart" onClick={() => setCartOpen(true)} aria-label="Open cart" title="Open cart"><ShoppingCart size={17} />{cartItems.length > 0 && <b>{cartItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}</b>}</button>}<span className="topbar-date">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><button className="topbar-security-button" type="button" onClick={() => setPasskeyManagerOpen(true)}><KeyRound size={15} /><span>Passkeys</span></button><button className="topbar-avatar" type="button" onClick={() => setPasskeyManagerOpen(true)} aria-label="Manage passkeys" title="Passkeys & account security">{currentUser.name.slice(0, 1)}</button></div></header>
      <div className={page === "Inventory" ? "page-wrap inventory-page" : page === "Inventory assistant" ? "page-wrap assistant-page-wrap" : "page-wrap"} key={page}>
        {page === 'Inventory' && <>
          <section className="page-heading"><div><h1>Inventory</h1><p>Track parts across every warehouse.</p></div>{canEdit && <button className="button button-primary" onClick={addNewProduct}><Plus size={17} /> Add product</button>}</section>
          <details className="vehicle-search-disclosure"><summary><CarFront size={17} /><span>Search by vehicle</span>{hasVehicleSearch && <small>Filters active</small>}<ChevronDown size={16} className="vehicle-search-chevron" /></summary>
          <form className="vehicle-search-panel" onSubmit={event => { event.preventDefault(); setProductPage(1); setVehicleFilters(Object.fromEntries(Object.entries(vehicleDraft).map(([key, value]) => [key, value.trim()]))); }}>
            <div className="vehicle-search-grid">{[['make', 'Make', 'Mercedes-Benz'], ['model', 'Model', 'W124'], ['year', 'Year', '1988'], ['engine', 'Engine', '2298 cc or 136 HP'], ['chassis', 'Chassis code', '124.043']].map(([field, label, placeholder]) => <label key={field}>{label}<input value={vehicleDraft[field] || ''} onChange={event => setVehicleDraft(old => ({ ...old, [field]: event.target.value }))} placeholder={placeholder} maxLength={100} /></label>)}</div>
            <div className="vehicle-search-actions"><button type="button" className="text-button" onClick={() => { setVehicleDraft({}); setVehicleFilters({}); setProductPage(1); }}>Clear</button><button className="button button-primary" type="submit" title="Search vehicle parts"><Search size={15} /> Search</button></div>
          </form></details>
          <section className="inventory-filters" aria-label="Inventory filters">
            <div className="inventory-filter-controls"><label className="inventory-filter-select"><MapPin size={16} /><select value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}><option value="all">All warehouses</option>{warehouses.map((w) => <option key={w.code} value={w.code}>{w.code} · {w.name}</option>)}</select><ChevronDown size={15} /></label><label className="inventory-filter-select"><select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="all">All categories</option>{categoryFilterOptions}</select><ChevronDown size={15} /></label><label className="inventory-filter-select"><select aria-label="Filter by car type" value={carTypeFilter} onChange={(e) => setCarTypeFilter(e.target.value)}><option value="all">All car types</option><option value="Diesel">Diesel</option><option value="Petrol">Petrol</option><option value="EV">EV</option></select><ChevronDown size={15} /></label><span className="inventory-filter-count">{query.trim().length === 1 ? `${filteredProducts.length} products on this page` : `${productTotal.toLocaleString('en-IN')} parts`}</span></div>
            <div className="inventory-filter-tabs" role="tablist" aria-label="Filter by stock status">{[['all', 'All'], ['in', 'In stock'], ['low', 'Low stock'], ['out', 'Out of stock']].map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={stockFilter === value} className={stockFilter === value ? 'active' : ''} onClick={() => setStockFilter(value)}>{label}</button>)}</div>
          </section>
          {searchPending && <p className="search-feedback" role="status">Loading products…</p>}
          {!searchPending && query.trim().length === 1 && <p className="search-feedback" role="status">Enter at least 2 characters to search the full catalog.</p>}
          {!searchPending && searchError && <p className="search-feedback search-fallback" role="status">{searchError}</p>}
          {!searchPending && searchResponse && inventorySearching && <p className="search-feedback" role="status">{Number(searchResponse.total || 0).toLocaleString('en-IN')} {searchResponse.total === 1 ? 'product' : 'products'} found</p>}
          {productsError && !inventorySearching && <p role="alert" className="form-error">Could not load inventory: {productsError} <button className="text-button" onClick={() => setInventoryRevision((value) => value + 1)}>Retry</button></p>}
          <InventoryTable products={productsLoading && !inventorySearching ? [] : filteredProducts} allProducts={searchProducts} warehouseFilter={warehouseFilter} canEdit={canEdit} canViewFitment={canInquire(currentUser)} onLocalFitment={setLocalFitmentProduct} canSell={canSell} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} page={productPage} pageSize={PRODUCT_PAGE_SIZE} total={inventorySearching ? (searchError ? filteredProducts.length : (searchResponse?.total || 0)) : productTotal} loading={searchPending || (!inventorySearching && productsLoading)} localSearch={Boolean(searchError)} searching={inventorySearching} onPageChange={setProductPage} onEdit={openEdit} onAlternatives={showAlternatives} onSell={openQuickSell} onAddToCart={addToCart} onDelete={deleteProduct} onPrintLabel={openStickerGenerator} />
        </>}
        {page === 'Overview' && <Overview products={products} totalSkus={productTotal} productSummary={productSummary} activity={activity} orders={orders} report={salesReport} totalUnits={totalUnits} lowStock={lowStock} canEdit={canEdit} canSell={canSell} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} onInventory={() => navClick('Inventory')} onImport={() => navClick('Import / export')} onAddProduct={addNewProduct} onSell={openQuickSell} onPacking={() => navClick('Packing')} onActivity={() => navClick('Activity')} onSalesHistory={() => navClick('Sales history')} onOpenProduct={(product) => { setQuery(product.sku); setPage('Inventory'); }} />}
        {page === 'OE mapping' && <OEMapping onAlternatives={showAlternatives} onSearch={(oe) => { setQuery(oe); setPage('Inventory'); }} />}
        {page === 'Local Fitment' && canInquire(currentUser) && <><section className="page-heading"><div><h1>Local Fitment</h1><p>Search your imported vehicle applications by product SKU.</p></div></section><LocalFitmentContent api={api} canImport={currentUser.role === 'Admin'} canEdit={currentUser.role === 'Admin'} /></>}
        {page === 'VIN Decoder' && canInquire(currentUser) && <VinDecoderPage categories={productCategories} />}
        {page === 'Locations' && <Locations products={products} racks={racks} rackWarehouse={rackWarehouse} setRackWarehouse={setRackWarehouse} newRack={newRack} setNewRack={setNewRack} canAddRack={canEdit} onAddRack={addRack} />}
        {page === 'Sticker labels' && <><section className="page-heading"><div><h1>Sticker labels</h1><p>Create custom product labels and print them on your thermal printer.</p></div></section><iframe className="sticker-generator-frame" title="Sticker label generator" src="/sticker-gen-v2.html" /></>}
        {page === 'Team' && currentUser.role === 'Admin' && <Team users={users} currentUserId={currentUser.id} canManage={canManageTeam} onRoleChange={changeTeamRole} onWarehouseChange={changeTeamWarehouse} onApprove={approveUser} onDelete={deleteTeamMember} onInvite={() => { setTeamError(''); setTeamDraft({ name: '', phone: '', email: '', role: 'Packer', warehouse: 'KG' }); }} />}
        {page === 'Activity' && currentUser.role === 'Admin' && <ActivityPage events={auditActivity.events} sessions={auditActivity.sessions} users={users} retentionDays={auditActivity.retentionDays} loading={auditLoading || usersLoading} />}
        {page === 'System settings' && currentUser.role === 'Admin' && <SystemSettingsPage settings={systemSettings} saving={settingsSaving} onSave={saveSystemSettings} />}
        {page === 'Orders' && <OrdersPage orders={orders} canCreate={canEdit || isSalesPerson} canPaymentLink={canInquire(currentUser)} onCreate={openNewOrder} onAccept={acceptOrder} onStatus={changeOrderStatus} onInvoice={setInvoiceOrder} onPaymentLink={openPaymentLink} onPhotos={setPhotoOrder} onApproved={approveSalesRequest} user={currentUser} />}
        {page === 'Packing' && <><PackerAlerts user={currentUser} /><OrdersPage orders={orders.filter((order) => ['ready_to_pack', 'accepted', 'packing'].includes(order.status))} canCreate={false} packingOnly user={currentUser} onAccept={acceptOrder} onStatus={changeOrderStatus} onInvoice={setInvoiceOrder} onPhotos={setPhotoOrder} /></>}
        {page === 'Inventory assistant' && <InventoryAssistant api={api} user={currentUser} />}
        {page === 'Sales history' && <SalesHistoryPage orders={orders} onInvoice={setInvoiceOrder} />}
        {page === 'Credit Buyer' && canInquire(currentUser) && <CreditBuyersPage api={api} />}
        {page === 'Purchase' && canInquire(currentUser) && <PurchasesPage user={currentUser} api={api} />}
        {page === 'Payment Links' && canInquire(currentUser) && <PaymentLinksPage links={paymentLinks} loading={paymentLinksLoading} saving={paymentLinksSaving} razorpay={razorpayStatus} onCreate={createCustomPaymentLink} onRefresh={refreshCustomPaymentLinks} />}
        {page === 'Website Orders' && canInquire(currentUser) && <WebsiteOrdersPage orders={orders.filter((order) => order.source === 'woocommerce')} busy={busy} connected={wooStatus?.connected} onImport={importWebsiteOrders} onAssign={assignWebsiteOrder} onWhatsApp={(order, kind) => setWhatsAppDraft({ order, kind })} />}
        {page === 'Car Check' && canInquire(currentUser) && <CarCheckPage connected={wooStatus?.connected} />}
        {page === 'Reports' && <ReportsPage report={salesReport} onRefresh={loadReports} />}
        {page === 'Import / export' && <ImportExportPage canImport={canEdit} canExport={canInquire(currentUser)} busy={busy} error={dataError} progress={importProgress} onImport={handleImport} onExport={exportProducts} />}
        {page === 'WooCommerce' && canInquire(currentUser) && <WooCommercePage status={wooStatus} busy={busy} canImportCatalog={currentUser.role === 'Admin'} onRefresh={loadWooStatus} onAction={runWooAction} onImportOrders={importWebsiteOrders} />}
        {page === 'Website Products' && canInquire(currentUser) && <WooCommercePage status={wooStatus} busy={busy} catalogOnly searchQuery={query} onRefresh={loadWooStatus} onAction={runWooAction} onImportOrders={importWebsiteOrders} />}
      </div>
    </main>
    {modalProduct && <ProductForm key={editingProduct?.id || 'new-product'} product={editingProduct || null} racks={racks} user={currentUser} onClose={() => setModalProduct(null)} onSave={saveProduct} />}
    {localFitmentProduct && <Modal title="Local Fitment" onClose={() => setLocalFitmentProduct(null)} wide><LocalFitmentContent api={api} initialSku={localFitmentProduct.sku || ''} canEdit={currentUser?.role === 'Admin'} /></Modal>}
    {altProduct && <AlternativesModal product={altProduct.product} products={altProduct.products} loading={altProduct.loading} error={altProduct.error} onClose={() => setAltProduct(null)} onSell={openQuickSell} onAddToCart={addToCart} canSell={canSell} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} onEdit={openEdit} onDelete={deleteProduct} onPrintLabel={openStickerGenerator} onLocalFitment={setLocalFitmentProduct} canViewFitment={canInquire(currentUser)} />}
    {whatsAppDraft && <WhatsAppMessageModal order={whatsAppDraft.order} kind={whatsAppDraft.kind} onClose={() => setWhatsAppDraft(null)} />}
    {orderModalOpen && <CreateOrderModal products={products} cartItems={cartItems} packers={packers} loading={packerLoading} initialWarehouse={currentUser.warehouse || 'KG'} user={currentUser} salesRequest={isSalesPerson} allowZeroStockSales={systemSettings.allowZeroStockSales} onWarehouseChange={loadPackers} onClose={() => setOrderModalOpen(false)} onSave={createOrder} />}
    {quickSellProduct && <QuickSaleModal key={quickSellProduct.id} product={quickSellProduct} packers={packers} loading={packerLoading} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} salesRequest={isSalesPerson} user={currentUser} onWarehouseChange={loadPackers} onClose={() => setQuickSellProduct(null)} onSave={createQuickSale} />}
    {invoiceOrder && <InvoiceModal order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />}
    {paymentLinkData && <PaymentLinkModal data={paymentLinkData} onClose={() => setPaymentLinkData(null)} />}
    {photoOrder && <PackingPhotosModal order={photoOrder} user={currentUser} onClose={() => setPhotoOrder(null)} />}
    {cartOpen && <ShoppingCartModal items={cartItems} warehouse={currentUser.role === 'Store Manager' ? currentUser.warehouse : 'all'} onClose={() => setCartOpen(false)} onQuantity={updateCartQuantity} onRemove={removeCartItem} onCheckout={openCartCheckout} />}
    {teamDraft && <Modal title="Add team member" onClose={() => { setTeamDraft(null); setTeamError(''); }}><TeamForm user={teamDraft} error={teamError} onCancel={() => { setTeamDraft(null); setTeamError(''); }} onSave={addTeamMember} /></Modal>}
    {passkeyManagerOpen && <PasskeyManagerModal onClose={() => setPasskeyManagerOpen(false)} />}
    {toast && <div className="toast"><Check size={16} />{toast}</div>}
  </div>;
}

function InventoryTable({ products, allProducts, warehouseFilter, canEdit, canViewFitment, onLocalFitment, canSell, allowZeroStockSales, page, pageSize, total, loading, localSearch, onPageChange, searching, onEdit, onAlternatives, onSell, onAddToCart, onDelete, onPrintLabel }) {
  const [contextMenu, setContextMenu] = useState(null);
  const [fitmentResearch, setFitmentResearch] = useState(null);
  const fitmentRequestRef = useRef({ runId: 0, busy: false });
  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = (event) => { if (event.type === 'keydown' && event.key !== 'Escape') return; setContextMenu(null); };
    window.addEventListener('click', close); window.addEventListener('keydown', close);
    return () => { window.removeEventListener('click', close); window.removeEventListener('keydown', close); };
  }, [contextMenu]);
  const openContextMenu = (event, product) => {
    if (!canEdit && !canViewFitment) return;
    event.preventDefault();
    const width = 260; const height = 200; const gap = 10;
    const x = event.clientX + width + gap <= window.innerWidth ? event.clientX + gap : Math.max(8, event.clientX - width - gap);
    const y = event.clientY + height + gap <= window.innerHeight ? event.clientY + gap : Math.max(8, event.clientY - height - gap);
    setContextMenu({ product, x, y });
  };
  const searchFitment = product => startFitmentResearch(product, fitmentRequestRef, setFitmentResearch);
  return <section className="table-region"><div className="table-scroll"><table className="inventory-table"><colgroup><col className="inventory-col-product" /><col className="inventory-col-sku" /><col className="inventory-col-oe" /><col className="inventory-col-brand" /><col className="inventory-col-category" /><col className="inventory-col-stock" /><col className="inventory-col-actions" /></colgroup><thead><tr><th>Product</th><th>SKU</th><th>OE</th><th>Brand</th><th>Category</th><th>Stock by warehouse</th><th>Action</th></tr></thead><tbody>{products.map((product) => {
    const qty = product.locations.filter((location) => warehouseFilter === 'all' || location.warehouse === warehouseFilter).reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
    const displayName = productDisplayName(product);
    return <tr key={product.id} className="inventory-product-row" tabIndex={0} onClick={() => onAlternatives(product, allProducts)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onAlternatives(product, allProducts); } }} onContextMenu={(event) => openContextMenu(event, product)}>
      <td className="product-cell"><button className="product-name" onClick={(event) => { event.stopPropagation(); onAlternatives(product, allProducts); }} title="View OE alternatives">{displayName}</button></td>
      <td className="mono sku-cell" title={product.sku}>{product.sku || '—'}</td><td className="mono oe-value" title={product.oe.join(', ')}>{product.oe.join(', ') || '—'}</td><td className="brand-cell" title={product.brand}>{product.brand || '—'}</td><td className="category-cell" title={product.category || ''}>{product.category || 'Uncategorised'}</td><td className="warehouse-stock-cell"><WarehouseStock product={product} warehouseFilter={warehouseFilter} /></td>
    <td className="inventory-actions">{canSell && <><button className="row-action cart-row-action" onClick={(event) => { event.stopPropagation(); onAddToCart(product); }} aria-label={`Add ${displayName} to cart`} title="Add to cart"><ShoppingCart size={15} /></button><button className="row-action sell-action" disabled={qty <= 0 && !allowZeroStockSales} onClick={(event) => { event.stopPropagation(); onSell(product); }} title={qty <= 0 && !allowZeroStockSales ? 'Zero-stock sales are disabled in System settings' : 'Sell ' + displayName}><span>Sell</span></button></>}</td></tr>;
  })}{!products.length && <tr><td className="no-results" colSpan="7">{loading ? <><strong>Searching products…</strong><span>Please wait for matching products.</span></> : <><Search size={20} /><strong>No matching products</strong><span>Try a different SKU, OE number, barcode or warehouse filter.</span></>}</td></tr>}</tbody></table></div><footer className="table-footer"><span>{localSearch ? 'Showing matches from this page; full catalog search is temporarily unavailable.' : <>Showing <strong>{total ? ((page - 1) * pageSize + 1).toLocaleString('en-IN') + ' to ' + Math.min(page * pageSize, total).toLocaleString('en-IN') : '0'}</strong> of <strong>{total.toLocaleString('en-IN')}</strong> products{searching ? ' matching search' : ''}</>}</span><div className="pagination"><button className="page-arrow" disabled={page <= 1 || localSearch || loading} aria-label="Previous page" onClick={() => onPageChange((value) => Math.max(1, value - 1))}><ChevronLeft size={17} /></button><button className="page-current">{page}</button><button className="page-arrow" disabled={page * pageSize >= total || localSearch || loading} aria-label="Next page" onClick={() => onPageChange((value) => value + 1)}><ChevronRight size={17} /></button></div></footer>{contextMenu && createPortal(<div className="inventory-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" onClick={(event) => event.stopPropagation()}>{canViewFitment && <button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); onLocalFitment(product); }}><CarFront size={15} /> Local Fitment</button>}<button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); searchFitment(product); }}><Search size={15} /> AI fitment research</button>{canEdit && <button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); onPrintLabel(product); }}><Printer size={15} /> Print product label</button>}{canEdit && <><button role="menuitem" onClick={() => { const product = contextMenu.product; setContextMenu(null); onEdit(product); }}><FileSpreadsheet size={15} /> Edit product</button><button role="menuitem" className="context-delete" onClick={() => { const product = contextMenu.product; setContextMenu(null); onDelete(product); }}><Trash2 size={15} /> Delete product</button></>}</div>, document.body)}{fitmentResearch && <FitmentResearchModal research={fitmentResearch} onCheck={index => checkFitmentNumber(fitmentResearch, index, fitmentRequestRef, setFitmentResearch)} onClose={() => { fitmentRequestRef.current.runId += 1; fitmentRequestRef.current.busy = false; setFitmentResearch(null); }} />}</section>;
}
function WarehouseStock({ product, warehouseFilter }) {
  const stock = inventoryWarehouseStock(product.locations, warehouseFilter);
  if (!stock.length) return <span className="warehouse-stock-empty">—</span>;
  return <div className="warehouse-stock-list">{stock.map(({ warehouse, quantity, racks }) => {
    const status = quantity < 0 ? 'qty-backorder' : quantity === 0 ? 'qty-zero' : quantity <= Number(product.reorderPoint || 5) ? 'qty-low' : 'qty-good';
    const details = racks.map(({ rack, available }) => `${rack === 'BACKORDER' ? 'Backorder' : rack || 'No rack'}: ${available}`).join(' · ');
    return <span key={warehouse} className={`warehouse-stock-item ${status}`} title={`${warehouse}: ${quantity} ${product.unit || 'PCS'} available · ${details}`}><b>{warehouse}</b> <span>{quantity}</span></span>;
  })}</div>;
}
function Overview({ products, totalSkus, productSummary, activity, orders, report, totalUnits, lowStock, canEdit, canSell, allowZeroStockSales, onInventory, onImport, onAddProduct, onSell, onPacking, onActivity, onSalesHistory, onOpenProduct }) {
  const [warehouse, setWarehouse] = useState('all');
  const low = products.filter((product) => (warehouse === 'all' || product.locations.some((location) => location.warehouse === warehouse)) && availableFor(product, warehouse) <= Number(product.reorderPoint || 5))
    .sort((a, b) => availableFor(a, warehouse) - availableFor(b, warehouse)).slice(0, 4);
  const queue = orders.filter((order) => ['ready_to_pack', 'accepted', 'packing'].includes(order.status)).slice(0, 4);
  const todayKey = new Date().toLocaleDateString('en-CA');
  const todayOrders = orders.filter((order) => new Date(order.createdAt).toLocaleDateString('en-CA') === todayKey && order.status !== 'cancelled');
  const todaySales = todayOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
  const bestSellers = report?.bestSellers || [];
  const maxUnits = Math.max(1, ...bestSellers.map((item) => item.units));
  const warehouseName = (code) => warehouses.find((item) => item.code === code)?.name || code;
  return <>
    <section className="page-heading dashboard-heading"><div><h1>Overview</h1><p>Stock across Kashmiri Gate, Samaypur Badli, Bangalore and Palika Bazaar.</p></div><div className="dashboard-actions">{canEdit && <button className="button button-quiet" onClick={onImport}><FileUp size={16} /> Import stock</button>}{canEdit && <button className="button button-primary" onClick={onAddProduct}><Plus size={16} /> Add product</button>}</div></section>
    <section className="dashboard-kpis"><article><span>Total SKUs</span><strong>{totalSkus.toLocaleString('en-IN')}</strong><small>Across all warehouses</small></article><article><span>Units on hand</span><strong>{totalUnits.toLocaleString('en-IN')}</strong><small>Physical stock</small></article><article className="kpi-alert"><span>Low or out of stock</span><strong>{lowStock.toLocaleString('en-IN')}</strong><small>Needs a stock check</small></article><article><span>Orders to pack</span><strong>{orders.filter((order) => isOrderWithin(order) && ['ready_to_pack', 'accepted', 'packing'].includes(order.status)).length}</strong><small>Received in the last 24 hours</small></article><article><span>Sales today</span><strong>{fmt(todaySales)}</strong><small>{todayOrders.length} {todayOrders.length === 1 ? 'order' : 'orders'}</small></article></section>
    <div className="dashboard-feature-grid">
      <section className="dashboard-panel">
        <header className="dashboard-panel-header"><div><h2>Top selling products</h2><p>Units sold, last 30 days</p></div><button className="text-button" onClick={onSalesHistory}>Sales history <ArrowRight size={14} /></button></header>
        {bestSellers.length ? <div className="dashboard-best-list">{bestSellers.slice(0, 4).map((item, index) => <button className="dashboard-best-row" key={item.sku} onClick={() => onOpenProduct(products.find((product) => product.sku === item.sku) || { sku: item.sku })}><span className="best-rank">{String(index + 1).padStart(2, '0')}</span><span className="best-product"><strong>{item.name}</strong><small>{item.sku}</small><i><b style={{ width: `${item.units / maxUnits * 100}%` }} /></i></span><span className="best-stats"><strong>{item.units} units</strong><small>{fmt(item.revenue)}</small></span></button>)}</div> : <div className="dashboard-empty">Sales rankings appear after orders are packed.</div>}
      </section>
      <section className="dashboard-panel">
        <header className="dashboard-panel-header"><div><h2>Ready to pack</h2><p>Orders assigned to your packing team</p></div><button className="text-button" onClick={onPacking}>Open packing <ArrowRight size={14} /></button></header>
        {queue.length ? <div className="dashboard-queue-list">{queue.map((order) => <div className="dashboard-queue-row" key={order.id}><span className="queue-order">{order.orderNumber}</span><div><strong>{order.customer.name}</strong><small>{order.items.length} {order.items.length === 1 ? 'item' : 'items'} · {order.assignedName || 'Waiting for assignment'}</small></div><span className={`order-status status-${order.status}`}>{order.status === 'ready_to_pack' ? 'Unassigned' : order.status.replaceAll('_', ' ')}</span></div>)}</div> : <div className="dashboard-empty">No orders are waiting to be packed.</div>}
      </section>
    </div>
    <div className="dashboard-lower-grid">
      <section className="dashboard-panel dashboard-reorder">
        <header className="dashboard-panel-header"><div><h2>Reorder list</h2><p>Parts at or below their reorder point</p></div><div className="dashboard-warehouse-tabs"><button className={warehouse === 'all' ? 'active' : ''} onClick={() => setWarehouse('all')}>All</button>{warehouses.map((item) => <button key={item.code} className={warehouse === item.code ? 'active' : ''} onClick={() => setWarehouse(item.code)}>{item.code}</button>)}</div></header>
        <div className="dashboard-table-wrap"><table className="dashboard-table"><thead><tr><th>Part</th><th>Part no.</th><th>Warehouse</th><th>Available</th><th>Min</th><th /></tr></thead><tbody>{low.map((product) => { const location = product.locations.find((entry) => (warehouse === 'all' || entry.warehouse === warehouse) && Number(entry.qty || 0) - Number(entry.reserved || 0) > 0) || product.locations.find((entry) => warehouse === 'all' || entry.warehouse === warehouse); const available = availableFor(product, warehouse); return <tr key={product.id}><td><button className="dashboard-product-link" onClick={() => onOpenProduct(product)}>{productDisplayName(product)}<small>{product.brand}</small></button></td><td className="mono">{product.sku}</td><td>{location ? warehouseName(location.warehouse) : '—'}</td><td><span className={`quantity ${available === 0 ? 'qty-zero' : 'qty-low'}`}>{available}</span></td><td>{product.reorderPoint || 5}</td><td>{canSell && <button className="button button-quiet button-small" disabled={!availableFor(product) && !allowZeroStockSales} onClick={() => onSell(product)}>Sell</button>}</td></tr>; })}{!low.length && <tr><td colSpan="6"><div className="dashboard-empty">No products need attention in this warehouse.</div></td></tr>}</tbody></table></div>
      </section>
      <section className="dashboard-panel dashboard-activity"><header className="dashboard-panel-header"><div><h2>Recent activity</h2><p>Latest changes from your team</p></div><button className="text-button" onClick={onActivity}>View all <ArrowRight size={14} /></button></header><div className="dashboard-activity-list">{activity.slice(0, 4).map((item) => <article className="dashboard-activity-row" key={item.id}><span className="activity-dot" /><div><strong>{item.action}</strong><p>{item.detail}</p><small>{item.user} · {item.time}</small></div></article>)}{!activity.length && <div className="dashboard-empty">Inventory updates will appear here.</div>}</div></section>
    </div>
    <section className="dashboard-panel dashboard-warehouses"><header className="dashboard-panel-header"><div><h2>Warehouse stock</h2><p>Units held at each location</p></div><button className="text-button" onClick={() => onInventory()}>Manage stock <ArrowRight size={14} /></button></header><div className="dashboard-warehouse-grid">{warehouses.map((item) => { const qty = productSummary?.warehouses?.[item.code] ?? products.reduce((sum, product) => sum + totalForWarehouse(product, item.code), 0); const share = totalUnits ? qty / totalUnits * 100 : 0; const lowCount = products.filter((product) => availableFor(product, item.code) <= Number(product.reorderPoint || 5)).length; return <article key={item.code}><div><span className="warehouse-code">{item.code}</span><small>{item.name}</small></div><strong>{qty.toLocaleString('en-IN')} <small>units</small></strong><i><b style={{ width: `${Math.max(2, share)}%` }} /></i><footer><span>{Math.round(share)}% of stock</span><span>{lowCount} low</span></footer></article>; })}</div></section>
  </>;
}

function OEMapping({ onAlternatives, onSearch }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ groups: [], total: 0, page: 1, pageSize: 30 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api(`/products/oe-mappings?page=${page}&limit=30`).then((result) => { if (active) setData(result); }).catch((failure) => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page]);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return <><section className="page-heading"><div><h1>OE mapping</h1><p>Compare compatible parts by original equipment number.</p></div></section><div className="oe-intro"><Link2 size={20} /><p>Parts sharing an OE number appear together, with live quantity and price across KG, SPB, BG and PB.</p><span>{data.total.toLocaleString('en-IN')} OE numbers</span></div>{error && <p className="search-feedback search-fallback">{error}</p>}{loading && !data.groups.length && <p className="search-feedback">Loading OE mappings?</p>}<section className="mapping-list">{data.groups.map(({ oe, products: matches }) => <article className="mapping-group" key={oe}><header><button className="mapping-number" onClick={() => onSearch(oe)}>{oe}</button><span>{matches.length} matching {matches.length === 1 ? 'part' : 'parts'}</span><button className="text-button" onClick={() => matches[0] && onAlternatives(matches[0], matches)}>Compare prices <ArrowRight size={15} /></button></header><div className="mapping-products">{matches.map((product) => <div className="mapping-product" key={product.id}><div className="mapping-product-name"><strong>{productDisplayName(product)}</strong><small>{product.brand} ? {product.sku}</small></div><div className="mapping-availability"><b className={stockTotal(product) ? 'stock-good' : 'stock-zero'}>{stockTotal(product)} units</b><small>{product.locations.map((location) => [location.warehouse, location.rack].filter(Boolean).join(' ? ')).filter(Boolean).join(', ') || 'Location not entered'}</small></div><div className="mapping-price">{fmt(product.price)}<small>{product.priceIncludesGst ? 'incl. GST' : `+ ${productGstRate(product.gstRate)}% GST`}</small></div><BarcodeMark value={product.barcode} compact /></div>)}</div></article>)}{!loading && !error && !data.groups.length && <div className="empty-state">No OE numbers have been added to your products yet.</div>}</section><footer className="table-footer"><span>Showing <strong>{data.total ? `${((page - 1) * data.pageSize + 1).toLocaleString('en-IN')} to ${Math.min(page * data.pageSize, data.total).toLocaleString('en-IN')}` : '0'}</strong> of <strong>{data.total.toLocaleString('en-IN')}</strong> OE numbers</span><div className="pagination"><button className="page-arrow" disabled={page <= 1 || loading} aria-label="Previous page" onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={17} /></button><button className="page-current">{page}</button><button className="page-arrow" disabled={page >= pages || loading} aria-label="Next page" onClick={() => setPage((value) => value + 1)}><ChevronRight size={17} /></button></div></footer></>;
}

function Locations({ products, racks, rackWarehouse, setRackWarehouse, newRack, setNewRack, canAddRack, onAddRack }) {
  const [search, setSearch] = useState('');
  const locations = products.flatMap((product) => product.locations.map((loc) => ({ ...loc, product }))).filter((item) => item.warehouse === rackWarehouse && (!search || `${item.rack} ${item.product.name} ${item.product.sku}`.toLowerCase().includes(search.toLowerCase()))).sort((a, b) => a.rack.localeCompare(b.rack, undefined, { numeric: true }));
  const usedRacks = new Set(products.flatMap((p) => p.locations.filter((l) => l.warehouse === rackWarehouse).map((l) => l.rack)));
  return <><section className="page-heading"><div><h1>Locations</h1><p>Find stock by warehouse and rack.</p></div></section><div className="location-controls"><div className="warehouse-tabs">{warehouses.map((w) => <button key={w.code} className={rackWarehouse === w.code ? 'warehouse-tab active' : 'warehouse-tab'} onClick={() => setRackWarehouse(w.code)}><b>{w.code}</b><span>{w.name}</span></button>)}</div><div className="rack-add-row"><div className="rack-capacity"><MapPin size={17} /><span><strong>{usedRacks.size}</strong> racks in use</span></div>{canAddRack && <div className="rack-add-form"><input value={newRack} onChange={(e) => setNewRack(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onAddRack()} placeholder="New rack e.g. G-160A" /><button className="button button-primary" onClick={onAddRack}><Plus size={16} /> Add rack</button></div>}</div></div><div className="location-search"><Search size={17} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search rack, product or SKU…" /><span>{racks.length.toLocaleString('en-IN')} rack labels</span></div><section className="location-table table-scroll"><table className="inventory-table"><thead><tr><th>Rack</th><th>Product</th><th>SKU</th><th>Brand</th><th>Quantity</th><th>OE number</th></tr></thead><tbody>{locations.map((item, i) => <tr key={`${item.product.id}-${item.rack}-${i}`}><td><span className="rack-tag"><MapPin size={14} />{item.rack}</span></td><td className="product-name-plain">{productDisplayName(item.product)}</td><td className="mono">{item.product.sku}</td><td>{item.product.brand}</td><td><span className={`quantity ${item.qty === 0 ? 'qty-zero' : item.qty <= 5 ? 'qty-low' : 'qty-good'}`}>{item.qty} units</span></td><td className="mono">{item.product.oe.join(', ') || '—'}</td></tr>)}{!locations.length && <tr><td className="no-results" colSpan="6"><MapPin size={20} /><strong>No stock found here</strong><span>Try another search or add stock to this warehouse.</span></td></tr>}</tbody></table></section></>;
}

function Team({ users, currentUserId, canManage, onRoleChange, onWarehouseChange, onApprove, onDelete, onInvite }) {
  return <><section className="page-heading"><div><h1>Team</h1><p>Approve registrations and manage warehouse access.</p></div>{canManage && <button className="button button-primary" onClick={onInvite}><Plus size={17} /> Add team member</button>}</section><section className="role-key"><div><Shield size={17} /><strong>Admin</strong><span>Full access and registration approvals</span></div><div><Settings2 size={17} /><strong>Store Manager</strong><span>Manage products, stock and orders at their assigned warehouse</span></div><div><Search size={17} /><strong>Sales Person</strong><span>Search stock and request sales; manager approval is required before stock is reserved</span></div><div><PackageCheck size={17} /><strong>Packer</strong><span>Orders and packing at their warehouse</span></div></section><section className="team-table table-scroll"><table className="inventory-table"><thead><tr><th>Team member</th><th>Email / phone</th><th>Role</th><th>Warehouse</th><th>Access</th><th>Approval</th><th>Actions</th></tr></thead><tbody>{users.map((user) => <tr key={user.id}><td><div className="team-person"><span className="avatar">{user.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}</span><strong>{user.name}</strong>{user.id === currentUserId && <span className="you-label">You</span>}</div></td><td>{user.email}<small className="assigned-label">{user.phone || '—'}</small></td><td><select className="role-select" value={user.role} onChange={(e) => onRoleChange(user.id, e.target.value)}><option>Admin</option><option>Store Manager</option><option>Sales Person</option><option>Packer</option></select></td><td><select className="role-select" value={user.warehouse || 'KG'} onChange={(e) => onWarehouseChange(user.id, e.target.value)}>{warehouses.map((location) => <option key={location.code} value={location.code}>{location.code} · {location.name}</option>)}</select></td><td><span className="access-state"><span className={`live-dot ${user.active === false ? 'inactive-dot' : ''}`} />{user.active === false ? 'Inactive' : 'Active'}</span></td><td>{user.approved === false ? <button className="button button-primary button-small" onClick={() => onApprove(user.id)}>Approve</button> : <span className="role-label">Approved</span>}</td><td>{user.id !== currentUserId && <button className="button button-danger button-small team-delete-button" onClick={() => onDelete(user)}><Trash2 size={13} /> Delete</button>}</td></tr>)}</tbody></table></section></>;
}
function TeamForm({ user, error, onSave, onCancel }) {
  const [form, setForm] = useState(user);
  return <form className="team-form" onSubmit={(e) => { e.preventDefault(); onSave(form); }}><label className="field"><span>Full name</span><input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name" /></label><label className="field"><span>Phone number</span><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Optional" /></label><label className="field"><span>Work email</span><input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@company.com" /></label><label className="field"><span>Role</span><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option>Packer</option><option>Sales Person</option><option>Store Manager</option><option>Admin</option></select></label><label className="field"><span>Warehouse</span><select value={form.warehouse} onChange={(e) => setForm({ ...form, warehouse: e.target.value })}>{warehouses.map((location) => <option key={location.code} value={location.code}>{location.code} · {location.name}</option>)}</select></label><label className="field"><span>Temporary password <small>At least 12 characters</small></span><input required minLength="12" type="password" value={form.password || ''} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>{error && <div className="form-error">{error}</div>}<p className="helper-text">This admin-created account is approved immediately.</p><footer className="modal-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button><button className="button button-primary"><Plus size={16} /> Add member</button></footer></form>;
}

function formatDuration(seconds) {
  const totalMinutes = Math.max(0, Math.floor(Number(seconds || 0) / 60));
  const days = Math.floor(totalMinutes / 1440); const hours = Math.floor((totalMinutes % 1440) / 60); const minutes = totalMinutes % 60;
  return [days ? `${days}d` : '', hours ? `${hours}h` : '', `${minutes}m`].filter(Boolean).join(' ');
}

function dateTime(value) { return value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }

function ActivityPage({ events, sessions, users, retentionDays, loading }) {
  const [selectedUserId, setSelectedUserId] = useState('');
  const userSummaries = useMemo(() => {
    const byId = new Map();
    for (const user of users) byId.set(String(user.id), { id: String(user.id), name: user.name, email: user.email, role: user.role, warehouse: user.warehouse, accountActive: user.active !== false });
    return [...byId.values()].map((user) => {
      const userSessions = sessions.filter((session) => String(session.userId) === user.id).sort((a, b) => new Date(b.loginAt) - new Date(a.loginAt));
      const activeSession = user.accountActive ? userSessions.find((session) => session.active && Date.now() - new Date(session.lastSeenAt).getTime() < 5 * 60 * 1000) || null : null;
      const userEvents = events.filter((event) => String(event.actorId) === user.id).sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt));
      return { ...user, activeSession, latestSession: userSessions[0] || null, latestEvent: userEvents[0] || null };
    }).sort((a, b) => Number(Boolean(b.activeSession)) - Number(Boolean(a.activeSession)) || a.name.localeCompare(b.name));
  }, [users, sessions, events]);
  const selectedUser = userSummaries.find((user) => user.id === selectedUserId);
  const selectedEvents = selectedUser ? events.filter((event) => String(event.actorId) === selectedUser.id) : [];
  const selectedSessions = selectedUser ? sessions.filter((session) => String(session.userId) === selectedUser.id) : [];
  const timeline = selectedUser ? [
    ...selectedEvents.map((event) => ({ kind: 'activity', at: event.occurredAt, event })),
    ...selectedSessions.flatMap((session) => [
      { kind: 'login', at: session.loginAt, session },
      ...(session.endedAt ? [{ kind: 'logout', at: session.endedAt, session }] : []),
    ]),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)) : [];
  const sessionEndLabel = (session) => ({ logout: 'Logged out', admin_removed: 'Account removed', connection_lost: 'Connection lost', replaced: 'Replaced by another sign-in', expired: '12-hour session expired' }[session.endReason] || 'Connection lost');
  const eventTitle = (event) => event.type === 'part_search' ? `Searched inventory${Number(event.searchCount) > 1 ? ` · ${event.searchCount} searches today` : ''}` : ({ sale_created: 'Created a sale', order_packed: 'Packed an order' }[event.type] || 'Activity');
  const eventDetail = (event) => {
    if (event.type === 'part_search') return `Search: “${event.searchQuery || ''}” · ${event.resultCount ?? 0} matches${event.warehouse ? ` · ${event.warehouse}` : ''}`;
    const parts = (event.items || []).map((item) => `${item.name || item.sku} (${item.sku}) × ${item.quantity} · ${fmt(item.unitPrice)} each${item.complimentarySale ? ' · Complimentary' : item.gstIncluded ? ' incl. GST' : ' + GST'}`).join(' · ');
    return `${event.orderNumber ? `${event.orderNumber} · ` : ''}${parts}${event.type === 'sale_created' ? ` · Total ${fmt(event.total)}` : ''}`;
  };
  const onlineCount = userSummaries.filter((user) => user.activeSession).length;
  return <div className="activity-admin-page">
    <section className="page-heading"><div><h1>Team activity</h1><p>See who is online, then open a team member to review searches, sales, packing, and sign-in history.</p></div><span className="audit-retention">{retentionDays} day retention</span></section>
    <div className="activity-live-summary"><span className="activity-live-pulse" /><strong>{onlineCount} online</strong><span>Live status updates every 15 seconds</span><span className="activity-summary-total">{userSummaries.length} team members</span></div>
    {loading && !userSummaries.length && <p className="photo-feedback">Loading team activity…</p>}
    <section className="activity-user-grid" aria-label="Team member activity">{userSummaries.map((user) => {
      const latest = user.latestEvent;
      const active = Boolean(user.activeSession);
      const status = !user.accountActive ? 'Account inactive' : active ? 'Active now' : 'Offline';
      return <button type="button" className={`activity-user-card ${selectedUserId === user.id ? 'activity-user-selected' : ''}`} key={user.id} onClick={() => setSelectedUserId((old) => old === user.id ? '' : user.id)} aria-expanded={selectedUserId === user.id}>
        <span className={`activity-user-indicator ${active ? 'online' : ''}`} />
        <span className="activity-user-main"><strong>{user.name}</strong><small>{user.role}{user.warehouse ? ` · ${user.warehouse}` : ' · All warehouses'}</small><span className={`activity-user-status ${active ? 'online' : ''}`}>{status}</span></span>
        <span className="activity-user-last"><small>{active ? `Last seen ${dateTime(user.activeSession.lastSeenAt)}` : user.latestSession ? `Last login ${dateTime(user.latestSession.loginAt)}` : 'No sessions yet'}</small><span>{latest ? `${eventTitle(latest)} · ${dateTime(latest.occurredAt)}` : active ? 'Signed in' : 'No recent activity'}</span></span>
        <ChevronRight size={17} />
      </button>;
    })}{!userSummaries.length && <div className="empty-state"><Users size={22} /><strong>No team activity yet</strong><span>Team member sessions and work events will appear here.</span></div>}</section>
    {selectedUser && <section className="activity-user-detail"><header><div><span className={`activity-user-indicator ${selectedUser.activeSession ? 'online' : ''}`} /><div><h2>{selectedUser.name}</h2><p>{selectedUser.role}{selectedUser.warehouse ? ` · ${selectedUser.warehouse}` : ''} · {selectedUser.activeSession ? 'Active now' : selectedUser.accountActive ? 'Offline' : 'Account inactive'}</p></div></div><button type="button" className="button button-quiet" onClick={() => setSelectedUserId('')}>Close history</button></header>
      <div className="activity-timeline">{timeline.map((entry, index) => {
        const isSession = entry.kind !== 'activity';
        const title = isSession ? entry.kind === 'login' ? 'Signed in' : sessionEndLabel(entry.session) : eventTitle(entry.event);
        const detail = isSession ? entry.kind === 'login' ? `Session started · ${entry.session.warehouse || 'All warehouses'} · last seen ${dateTime(entry.session.lastSeenAt)}` : `Session ended · duration ${formatDuration(entry.session.durationSeconds)}` : eventDetail(entry.event);
        const glyph = isSession ? entry.kind === 'login' ? <LogOut size={15} /> : <Clock3 size={15} /> : entry.event.type === 'part_search' ? <Search size={15} /> : entry.event.type === 'sale_created' ? <ShoppingCart size={15} /> : <PackageCheck size={15} />;
        return <article className="activity-timeline-item" key={`${entry.kind}-${entry.at}-${entry.event?.eventKey || entry.session?.id || index}`}><span className={`activity-timeline-icon ${entry.kind === 'logout' ? 'ended' : ''}`}>{glyph}</span><div><strong>{title}</strong><p>{detail}</p></div><time>{dateTime(entry.at)}</time></article>;
      })}{!timeline.length && <div className="activity-timeline-empty">No searches, sales, packing events, or sign-ins have been recorded for this member yet.</div>}</div>
    </section>}
  </div>;
}
function SystemSettingsPage({ settings, saving, onSave }) {
  const [allowZeroStockSales, setAllowZeroStockSales] = useState(Boolean(settings.allowZeroStockSales));
  const [error, setError] = useState('');
  useEffect(() => setAllowZeroStockSales(Boolean(settings.allowZeroStockSales)), [settings.allowZeroStockSales]);
  const save = async (event) => {
    event.preventDefault(); setError('');
    try { await onSave({ allowZeroStockSales }); }
    catch (failure) { setError(failure.message); }
  };
  return <>
    <section className="page-heading"><div><h1>System settings</h1><p>Control shared inventory and sales rules for every warehouse.</p></div></section>
    <form className="system-settings-page" onSubmit={save}>
      <section className="settings-section"><header><div><h2>Sales and stock</h2><p>Rules applied to new orders across the system.</p></div></header>
        <label className="system-setting-row"><span className="system-setting-copy"><strong>Allow selling products with zero stock</strong><small>When enabled, staff can sell more than the available quantity. The shortage is recorded as negative backorder stock at the selected warehouse and restored if the order is cancelled.</small><em className={`setting-status ${allowZeroStockSales ? 'setting-enabled' : 'setting-disabled'}`}>{allowZeroStockSales ? 'Enabled' : 'Disabled'}</em></span><input className="system-setting-checkbox" type="checkbox" checked={allowZeroStockSales} onChange={(event) => setAllowZeroStockSales(event.target.checked)} aria-label="Allow selling products with zero stock" /></label>
      </section>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="settings-save-row"><span>These settings apply to all Admins and Store Managers.</span><button className="button button-primary" disabled={saving || allowZeroStockSales === Boolean(settings.allowZeroStockSales)}>{saving ? 'Saving settings…' : 'Save settings'}</button></footer>
    </form>
    <div className="integration-note"><p>WooCommerce and Razorpay credentials are configured on the server in its ignored <code>.env</code> file. Set the <code>WOOCOMMERCE_*</code> and <code>RAZORPAY_*</code> variables there, then restart the server. Credentials are not stored in MongoDB.</p></div>
  </>;
}

function PackerAlerts({ user }) {
  const [state, setState] = useState('checking');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (!window.isSecureContext) { setState('insecure'); return undefined; }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) { setState('unsupported'); return undefined; }
    navigator.serviceWorker.register('/sw.js').then(async (registration) => {
      const subscription = await registration.pushManager.getSubscription();
      if (!active) return;
      if (subscription && Notification.permission === 'granted') {
        const config = await api('/push/public-key');
        if (config.configured) await api('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) });
        if (active) setState(config.configured ? 'enabled' : 'unconfigured');
      } else setState(Notification.permission === 'denied' ? 'denied' : 'off');
    }).catch(() => { if (active) setState('unsupported'); });
    return () => { active = false; };
  }, [user?.id]);
  const enable = async () => {
    setError('');
    try {
      if (!window.isSecureContext) { setState('insecure'); return; }
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') { setState('denied'); return; }
      const result = await api('/push/public-key');
      if (!result.configured || !result.publicKey) { setState('unconfigured'); return; }
      const registration = await navigator.serviceWorker.ready;
      const keyBase64 = result.publicKey.replace(/-/g, '+').replace(/_/g, '/');
      const applicationServerKey = Uint8Array.from(atob(keyBase64.padEnd(Math.ceil(keyBase64.length / 4) * 4, '=')), (character) => character.charCodeAt(0));
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      await api('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) });
      setState('enabled');
    } catch (failure) { setError(failure.message || 'Could not enable alerts on this device.'); setState('off'); }
  };
  if (state === 'enabled') return <div className="packer-alert-banner alert-enabled"><span className="alert-status-dot" /><div><strong>Order alerts are on</strong><small>This phone will notify you when a new order is assigned.</small></div></div>;
  return <div className="packer-alert-banner"><span className="alert-bell">♢</span><div><strong>{state === 'insecure' ? 'Chrome needs a secure HTTPS address' : state === 'denied' ? 'Notifications are blocked' : state === 'unsupported' ? 'Push alerts unavailable' : state === 'unconfigured' ? 'Push alerts need server setup' : 'Get new order alerts on this phone'}</strong><small>{state === 'insecure' ? 'This app is open over HTTP on a local network IP. Chrome will not show the permission prompt until you open the app on HTTPS with a trusted certificate. A setting change cannot override this browser security rule.' : state === 'denied' ? 'Allow notifications for this site in Chrome site settings.' : state === 'unsupported' ? 'Use Chrome on a secure HTTPS site with web push support.' : state === 'unconfigured' ? 'Ask your administrator to configure the push notification keys.' : 'Tap Enable alerts to allow assigned orders to notify you, even when the app is closed.'}</small>{error && <small className="alert-error">{error}</small>}</div>{['off', 'checking'].includes(state) && <button className="button button-primary button-small" disabled={state === 'checking'} onClick={enable}>Enable alerts</button>}{state === 'unconfigured' && <button className="button button-quiet button-small" onClick={enable}>Try again</button>}</div>;
}

function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read this photo.'));
    reader.onload = () => {
      const image = new Image(); image.onerror = () => reject(new Error('This file is not a supported image.'));
      image.onload = () => {
        const maxEdge = 1200;
        const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) return reject(new Error('This browser could not prepare the photo.'));
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const readBlob = (blob) => {
          if (!blob) return reject(new Error('Could not compress this photo. Try another image.'));
          resolve(blob);
        };
        canvas.toBlob((webp) => {
          if (webp?.type === 'image/webp') return readBlob(webp);
          canvas.toBlob(readBlob, 'image/jpeg', 0.65);
        }, 'image/webp', 0.65);
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function PackingPhotosModal({ order, user, onClose }) {
  const canManage = user?.role === 'Admin' || user?.role === 'Store Manager';
  const canUpload = user?.role === 'Packer' && ['accepted', 'packing'].includes(order.status);
  const maxPhotosPerProduct = 10;
  const [photos, setPhotos] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [working, setWorking] = useState('');
  const refresh = async () => { try { const result = await api(`/orders/${encodeURIComponent(order.id)}/photos`); setPhotos(result.items); } catch (failure) { setError(failure.message); } finally { setLoading(false); } };
  useEffect(() => { refresh(); }, [order.id]);
  const upload = async (sku, file, slot) => {
    const workId = `${sku}-${slot}`; setWorking(workId); setError('');
    try { const media = file.type.startsWith('image/') ? await compressPhoto(file) : file; const result = await api(`/orders/${encodeURIComponent(order.id)}/photos`, { method: 'POST', body: media, headers: { 'Content-Type': media.type, 'X-Product-Sku': sku } }); setPhotos((old) => [result.photo, ...old]); }
    catch (failure) { setError(failure.message); }
    finally { setWorking(''); }
  };
  const keepProduct = async (photo) => { setWorking(photo.productId); setError(''); try { const result = await api(`/products/${encodeURIComponent(photo.productId)}/packing-photos/keep`, { method: 'PATCH' }); await refresh(); setError(result.kept ? `${photo.sku}: all ${result.kept} packing photo(s) kept.` : `${photo.sku}: no photos to keep.`); } catch (failure) { setError(failure.message); } finally { setWorking(''); } };
  const deletePhoto = async (photo) => { setWorking(photo.id); setError(''); try { await api(`/packing-photos/${encodeURIComponent(photo.id)}`, { method: 'DELETE' }); setPhotos((old) => old.filter((entry) => entry.id !== photo.id)); } catch (failure) { setError(failure.message); } finally { setWorking(''); } };
  return <Modal title={`Packing photos · ${order.orderNumber}`} onClose={onClose} wide><div className="packing-photo-content">
    {canUpload && <div className="photo-upload-products">{order.items.map((item) => {
      const productPhotos = photos.filter((photo) => photo.sku === item.sku);
      const slotCount = Math.max(6, Math.min(maxPhotosPerProduct, productPhotos.length));
      return <section className="photo-product-slots" key={item.sku}><header><div><strong>{item.name}</strong><small>{item.sku} · {productPhotos.length}/{maxPhotosPerProduct} media files uploaded</small></div></header><div className="photo-slot-grid">{Array.from({ length: slotCount }, (_, index) => {
        const savedPhoto = productPhotos[index]; const workId = `${item.sku}-${index}`;
        return savedPhoto
          ? <div className="photo-slot photo-slot-filled" key={`${item.sku}-${index}`}><Check size={17} /><span>Media {index + 1}</span><small>Uploaded</small></div>
          : <label className="photo-slot" key={`${item.sku}-${index}`}><input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" capture="environment" disabled={Boolean(working) || productPhotos.length >= maxPhotosPerProduct} onChange={(event) => { const file = event.target.files?.[0]; if (file) upload(item.sku, file, index); event.target.value = ''; }} /><Plus size={17} /><span>{working === workId ? 'Uploading…' : `Photo or video ${index + 1}`}</span><small>{working === workId ? 'Please wait' : 'Capture or choose media'}</small></label>;
      })}</div></section>;
    })}</div>}
    {error && <p className="photo-feedback" role="status">{error}</p>}
    {loading ? <p className="photo-feedback">Loading packing media…</p> : photos.length ? <div className="packing-photo-grid">{photos.map((photo) => <article className="packing-photo-card" key={photo.id}><a href={photo.imageUrl} target="_blank" rel="noreferrer">{photo.mediaType === 'video' ? <video src={photo.imageUrl} controls preload="metadata" aria-label={`${photo.productName} packing video`} /> : <img src={photo.imageUrl} alt={`${photo.productName} packed by ${photo.packerName}`} loading="lazy" />}</a><div className="packing-photo-details"><strong>{photo.productName}</strong><small>{photo.sku} · {photo.packerName} · {photo.mediaType === 'video' ? 'Video' : 'Photo'}</small><small>{photo.keep ? 'Kept permanently' : `Auto-deletes ${new Date(photo.expiresAt).toLocaleDateString('en-IN')}`}</small>{canManage && <div className="photo-management-actions">{!photo.keep && <button className="text-button" disabled={Boolean(working)} onClick={() => keepProduct(photo)}>Keep all {photo.sku} photos</button>}<button className="text-button photo-delete" disabled={Boolean(working)} onClick={() => deletePhoto(photo)}>Delete media</button></div>}</div></article>)}</div> : <div className="photo-empty"><PackageCheck size={24} /><strong>No packing media yet</strong><span>{canUpload ? 'Use the six media slots above to capture photos or video.' : 'Media uploaded by the packer will appear here.'}</span></div>}
  </div><footer className="modal-actions photo-modal-footer"><span className="helper-text">Up to 10 photos or videos per product · media delete after 7 days unless kept. Videos up to 30 MB.</span><button className="button button-quiet" onClick={onClose}>Done</button></footer></Modal>;
}

const STATUS_LABELS = { pending_approval: 'Awaiting review', rejected: 'All items rejected', ready_to_pack: 'Ready to pack', accepted: 'Accepted', packing: 'Packing', packed: 'Packed', shipped: 'Shipped', completed: 'Completed', cancelled: 'Cancelled' };
const NEXT_STATUS = { accepted: ['packing', 'Start packing'], packing: ['packed', 'Mark packed'], packed: ['shipped', 'Mark shipped'], shipped: ['completed', 'Complete order'] };

function OrdersPage({ orders, canCreate, canPaymentLink = false, packingOnly = false, user, onCreate, onAccept, onStatus, onInvoice, onPaymentLink, onPhotos, onApproved }) {
  const [filter, setFilter] = useState('all');
  const [dateRange, setDateRange] = useState('24h');
  const fixedWarehouse = ['Store Manager', 'Packer'].includes(user?.role) && user?.warehouse ? user.warehouse : '';
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const warehouseOptions = fixedWarehouse ? warehouses.filter(location => location.code === fixedWarehouse) : warehouses;
  const canReview = ['Admin', 'Store Manager'].includes(user?.role);
  const recentOrders = orders.filter((order) =>
    (!fixedWarehouse || order.warehouse === fixedWarehouse) &&
    (warehouseFilter === 'all' || order.warehouse === warehouseFilter) &&
    (order.status === 'pending_approval' || isOrderWithin(order, dateRange)));
  const visibleOrders = recentOrders.filter((order) => filter === 'all' || order.status === filter);
  const readyCount = recentOrders.filter((order) => order.status === 'ready_to_pack').length;
  return <section className="orders-page">
    <section className="page-heading"><div><h1>{packingOnly ? 'Packing queue' : 'Sales orders'}</h1><p>{packingOnly ? 'Pick your assigned parts, then confirm packing and dispatch.' : user?.role === 'Sales Person' ? 'Track your sale carts, item decisions, and approved sales.' : 'Review carts item by item, assign packing, and track orders.'}</p></div>{canCreate && !packingOnly && <button className="button button-primary" onClick={onCreate}><Plus size={17} />{user?.role === 'Sales Person' ? ' New cart' : ' New sale / cart'}</button>}</section>
    <div className="order-summary"><div><span>Orders</span><strong>{recentOrders.length}</strong></div><div><span>Ready to pack</span><strong className={readyCount ? 'summary-green' : ''}>{readyCount}</strong></div><div><span>Being packed</span><strong>{recentOrders.filter((order) => ['accepted', 'packing'].includes(order.status)).length}</strong></div><div><span>Fulfilled</span><strong>{recentOrders.filter((order) => ['packed', 'shipped', 'completed'].includes(order.status)).length}</strong></div></div>
    <div className="orders-toolbar"><div className="orders-toolbar-options">
      <label><span>Status</span><select value={filter} onChange={event => setFilter(event.target.value)}>{['all', 'pending_approval', 'rejected', 'ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed', 'cancelled'].map(status => <option key={status} value={status}>{status === 'all' ? 'All orders' : STATUS_LABELS[status]}</option>)}</select></label>
      <label><span>Warehouse</span><select value={fixedWarehouse || warehouseFilter} onChange={event => setWarehouseFilter(event.target.value)} disabled={Boolean(fixedWarehouse)}>{!fixedWarehouse && <option value="all">All warehouses</option>}{warehouseOptions.map(location => <option key={location.code} value={location.code}>{location.code} - {location.name}</option>)}</select></label>
      <label><span>Received</span><select value={dateRange} onChange={(event) => setDateRange(event.target.value)}>{ORDER_DATE_FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <span className="orders-shown">{visibleOrders.length} shown</span></div></div>
    <section className="orders-table-wrap"><table className="orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total / payment</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleOrders.map((order) => {
      const transition = NEXT_STATUS[order.status];
      const assigned = !user || !order.assignedTo || order.assignedTo === user.id || canReview;
      const canAdvance = Boolean(transition && assigned && (canReview || (user?.role === 'Packer' && order.assignedTo === user.id && order.warehouse === user.warehouse && ['accepted', 'packing', 'packed'].includes(order.status))));
      const unreservedSkus = order.items.filter((item) => !item.allocations?.length).map((item) => item.sku);
      return <tr key={order.id}>
        <td data-label="Order"><strong>{order.orderNumber}</strong><small>{order.invoiceNumber}{order.source === 'woocommerce' && <em>Website order</em>}</small><small>{order.warehouse} · {new Date(order.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}</small></td>
        <td data-label="Customer"><strong>{order.customer.name}</strong><small>{order.createdByName ? `By ${order.createdByName}` : order.customer.phone || order.customer.email || 'In-store sale'}</small></td>
        <td data-label="Items" className="cart-items-cell">{order.items.map((item) => <span className="cart-line-summary" key={item.sku}><strong>{item.sku}</strong> × {item.quantity}{item.approvalStatus && <em className={`cart-item-${item.approvalStatus}`}>{({ pending: 'Waiting review', approved: 'Approved', rejected: 'Rejected' })[item.approvalStatus] || ''}</em>}</span>)}{order.items.some((item) => item.backorderedQuantity > 0) && <small className="order-stock-warning">Backordered: {order.items.filter((item) => item.backorderedQuantity > 0).map((item) => `${item.sku} × ${item.backorderedQuantity}`).join(', ')}</small>}{order.source === 'woocommerce' && unreservedSkus.length > 0 && <small className="order-stock-warning">Stock not reserved: {unreservedSkus.join(', ')}</small>}</td>
        <td data-label="Total" className="order-total"><strong>{fmt(order.total)}</strong><span className={`payment-state payment-${order.paymentStatus || 'unpaid'}`}>{order.paymentStatus || 'unpaid'}</span><small className="assigned-label">{order.paymentMethod?.replaceAll('_', ' ')}</small>{order.paymentLink?.id && <small className={`payment-link-inline payment-${order.paymentLink.status || 'created'}`}>{paymentLinkStatusLabel(order.paymentLink.status)}</small>}{order.paymentLink?.lastFailureAt && ['created', 'issued', 'partially_paid'].includes(order.paymentLink.status) && <small className="payment-order-failure" title={order.paymentLink.lastFailureReason || 'Customer payment attempt failed'}>Payment attempt failed · {order.paymentLink.failedAttempts || 1}</small>}</td>
        <td data-label="Status"><span className={`order-status status-${order.status}`}>{STATUS_LABELS[order.status] || order.status}</span>{order.assignedName && <small className="assigned-label">with {order.assignedName}</small>}</td>
        <td data-label="Actions"><div className="order-actions">{canReview && order.status === 'pending_approval' && <PendingSaleApproval order={order} onApproved={onApproved} />}{order.status !== 'pending_approval' && order.status !== 'rejected' && <button className="text-button invoice-action" onClick={() => onInvoice(order)}>Invoice</button>}{canPaymentLink && Number(order.balanceDue || 0) > 0 && !['cancelled', 'rejected'].includes(order.status) && <button className="text-button invoice-action" onClick={() => onPaymentLink(order)}>{order.paymentLink?.url && ['created', 'partially_paid'].includes(order.paymentLink.status) ? 'View pay link' : 'Create pay link'}</button>}{onPhotos && <button className="text-button invoice-action" onClick={() => onPhotos(order)}>Photos</button>}{order.status === 'ready_to_pack' && user?.role === 'Packer' && <button className="button button-primary button-small" onClick={() => onAccept(order)}><Check size={13} /> Accept</button>}{canAdvance && <button className="button button-quiet button-small" onClick={() => onStatus(order, transition[0])}>{transition[1]}</button>}{canReview && ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status) && <button className="cancel-order" onClick={() => onStatus(order, 'cancelled')}>Cancel</button>}</div></td>
      </tr>;
    })}{!visibleOrders.length && <tr><td colSpan="6"><div className="empty-state"><ClipboardList size={22} /><strong>{packingOnly ? 'Nothing to pack for these filters' : 'No matching orders'}</strong><span>Try another warehouse, status or a longer period.</span></div></td></tr>}</tbody></table></section>
  </section>;
}

function PendingSaleApproval({ order, onApproved }) {
  const [packers, setPackers] = useState([]); const [packerId, setPackerId] = useState(order.approvalPackerId || ''); const [loading, setLoading] = useState(true); const [savingSku, setSavingSku] = useState(''); const [error, setError] = useState('');
  useEffect(() => { let active = true; api(`/users/packers?warehouse=${encodeURIComponent(order.warehouse)}`).then((result) => { if (!active) return; const items = result.items || []; setPackers(items); if (!order.approvalPackerId && items[0]) setPackerId(items[0].id); }).catch((failure) => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [order.id, order.warehouse, order.approvalPackerId]);
  const decide = async (sku, decision) => { if (decision === 'approved' && !packerId) { setError(`Select a packer assigned to ${order.warehouse} first.`); return; } setSavingSku(sku); setError(''); try { const result = await api(`/orders/${encodeURIComponent(order.id)}/approve`, { method: 'POST', body: JSON.stringify({ sku, decision, ...(decision === 'approved' ? { packerId } : {}) }) }); onApproved(result.order, result.message); } catch (failure) { setError(failure.message); } finally { setSavingSku(''); } };
  const pendingItems = order.items.filter((item) => (item.approvalStatus || 'pending') === 'pending');
  return <div className="approval-controls"><select aria-label={`Packer for ${order.orderNumber}`} value={packerId} disabled={loading || savingSku !== '' || !packers.length || Boolean(order.approvalPackerId)} onChange={(event) => setPackerId(event.target.value)}><option value="">{loading ? 'Loading packers…' : 'Choose packer for approved items'}</option>{packers.map((packer) => <option key={packer.id} value={packer.id}>{packer.name} · {packer.warehouse}</option>)}</select>{pendingItems.map((item) => <div className="cart-review-line" key={item.sku}><strong>{item.sku} × {item.quantity}</strong><span>{fmt(item.unitPrice)} each</span><div><button className="button button-primary button-small" disabled={savingSku !== '' || loading || !packerId} onClick={() => decide(item.sku, 'approved')}>{savingSku === item.sku ? 'Saving…' : 'Approve item'}</button><button className="button button-quiet button-small" disabled={savingSku !== ''} onClick={() => decide(item.sku, 'rejected')}>Reject</button></div></div>)}{!pendingItems.length && <small>All items reviewed. Finalizing packer assignment…</small>}{order.items.filter((item) => item.approvalStatus === 'rejected').map((item) => <small className="cart-rejection-note" key={`rejected-${item.sku}`}>{item.sku} rejected{item.approvalNote ? ` · ${item.approvalNote}` : ''}</small>)}{error && <small className="form-error">{error}</small>}</div>;
}
function PricingHistoryPanel({ data }) {
  if (!data) return null;
  return <section className="pricing-history"><div><strong>Previous sale prices</strong>{data.averagePaidPrice != null && <span>Average paid: {fmt(data.averagePaidPrice)} · {data.paidSales} sale{data.paidSales === 1 ? '' : 's'}</span>}</div>{data.history?.length ? <ul>{data.history.slice(0, 4).map((entry, index) => <li key={`${entry.orderNumber}-${index}`}><span>{new Date(entry.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} · {entry.orderNumber}{entry.complimentarySale ? ' · Complimentary' : ''}</span><strong>{fmt(entry.unitPrice)} <small>{entry.gstIncluded ? 'GST incl.' : '+ GST'}</small></strong></li>)}</ul> : <p>No previous sales recorded for this product.</p>}</section>;
}

function QuickSaleModal({ product, packers, loading, allowZeroStockSales, salesRequest, user, onWarehouseChange, onClose, onSave }) {
  const { confirmCreditBuyer, warning } = useCreditBuyerWarning();
  const stockLocations = product.locations.filter((location) => Number(location.qty || 0) - Number(location.reserved || 0) > 0);
  const [warehouse, setWarehouse] = useState(user?.role === 'Store Manager' ? (user.warehouse || 'KG') : (stockLocations[0]?.warehouse || user?.warehouse || 'KG'));
  const warehouseOptions = user?.role === 'Store Manager' ? warehouses.filter((location) => location.code === user.warehouse) : warehouses;
  const [quantity, setQuantity] = useState(1);
  const [customerName, setCustomerName] = useState('Walk-in customer');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [creditDueDate, setCreditDueDate] = useState('');
  const [packerId, setPackerId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [salePrice, setSalePrice] = useState(product.price ? String(product.price) : '');
  const numericPrice = Number(salePrice || 0);
  const [gstIncluded, setGstIncluded] = useState(Boolean(product.priceIncludesGst));
  const [gstRate, setGstRate] = useState(productGstRate(product.gstRate));
  const [complimentarySale, setComplimentarySale] = useState(false);
  const [updateCatalogPrice, setUpdateCatalogPrice] = useState(false);
  const [pricingHistory, setPricingHistory] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!packerId && packers[0]) setPackerId(packers[0].id); }, [packers, packerId]);
  const available = availableFor(product, warehouse);
  useEffect(() => { api(`/products/${encodeURIComponent(product.id)}/sales-pricing`).then(setPricingHistory).catch(() => setPricingHistory(null)); }, [product.id]);
  const quickTaxLine = { ...lineGstAmounts(numericPrice * Number(quantity || 0), gstIncluded, gstRate), gstIncluded, gstRate };
  const { total, taxAmount } = calculateGstTotals([quickTaxLine]);
  const unassignedStock = product.locations.filter((location) => !location.warehouse).reduce((sum, location) => sum + Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)), 0);
  const submit = async (event) => {
    event.preventDefault(); if (!event.currentTarget.form?.reportValidity()) return; setError('');
    if (salePrice === '') { setError('Enter a sale price.'); return; }
    if (numericPrice === 0 && !complimentarySale) { setError('Check complimentary sale to sell this product for ₹0.'); return; }
    setSaving(true);
    try {
      const customer = { name: customerName.trim(), address: customerAddress.trim(), gstin: customerGstin.trim(), phone: customerPhone.trim() };
      const buyerChoice = await confirmCreditBuyer(customer, paymentMethod);
      if (!buyerChoice) return;
      await onSave({ warehouse, customer, ...buyerChoice, items: [{ sku: product.sku, quantity: Number(quantity), unitPrice: numericPrice, gstIncluded, gstRate, complimentarySale, updateCatalogPrice }], paymentMethod, ...(paymentMethod === 'credit' ? { creditDueDate } : {}), amountPaid: ['credit', 'razorpay'].includes(paymentMethod) ? 0 : total, ...(salesRequest ? {} : { packerId }) });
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
      <div className="quick-sale-product"><span className="quick-sale-icon"><ShoppingCart size={20} /></span><div><strong>{productDisplayName(product)}</strong><small>{product.brand} · {product.sku} · {gstIncluded ? `GST ${gstRate}% included` : `plus ${gstRate}% GST`}</small></div><b>{fmt(numericPrice)}</b></div>
      <label className="field"><span>Customer</span><input autoFocus value={customerName} onChange={(event) => setCustomerName(event.target.value)} required /></label>
      <label className="field"><span>Customer phone <small>Optional</small></span><input type="tel" value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} placeholder="Contact number" maxLength={40} /></label>
      <label className="field"><span>Customer address <small>Optional</small></span><input value={customerAddress} onChange={(event) => setCustomerAddress(event.target.value)} placeholder="Billing / delivery address" maxLength={500} autoComplete="street-address" /></label>
      <label className="field"><span>Customer GSTIN <small>Optional</small></span><input value={customerGstin} onChange={(event) => setCustomerGstin(event.target.value.toUpperCase())} placeholder="Enter GST number" maxLength={15} autoCapitalize="characters" /></label>
      <label className="field"><span>Sale price per {product.unit || 'PCS'} (₹)</span><input type="number" min="0" step="0.01" required placeholder="Enter price" value={salePrice} onChange={(event) => { const next = event.target.value; setSalePrice(next); if (Number(next) > 0) setComplimentarySale(false); }} /></label>
      <GstRateControl rate={gstRate} onChange={setGstRate} />
      <label className="gst-checkbox-control"><input type="checkbox" checked={gstIncluded} onChange={(event) => setGstIncluded(event.target.checked)} /><span><strong>Price includes {gstRate}% GST</strong><small>{gstIncluded ? 'GST is included in the entered sale price.' : `${gstRate}% GST will be added to the entered sale price.`}</small></span></label>
      {numericPrice === 0 && <label className="gst-checkbox-control"><input type="checkbox" checked={complimentarySale} onChange={(event) => setComplimentarySale(event.target.checked)} /><span><strong>Complimentary sale</strong><small>Required to record a ₹0 sale.</small></span></label>}
      
      <PricingHistoryPanel data={pricingHistory} />
      <div className="quick-sale-grid"><label className="field"><span>Warehouse</span><select value={warehouse} onChange={(event) => { const selected = event.target.value; setWarehouse(selected); setPackerId(''); setQuantity(salesRequest ? quantity : Math.min(quantity, availableFor(product, selected) || 1)); if (!salesRequest) onWarehouseChange(selected); }}>{warehouseOptions.map((location) => <option key={location.code} value={location.code} disabled={!salesRequest && !allowZeroStockSales && !stockLocations.some((entry) => entry.warehouse === location.code)}>{location.code} · {location.name} ({availableFor(product, location.code)} available)</option>)}</select></label><label className="field"><span>Quantity ({product.unit || 'PCS'})</span><input type="number" min="1" max={salesRequest || allowZeroStockSales ? undefined : available} value={quantity} onChange={(event) => setQuantity(salesRequest || allowZeroStockSales ? Math.max(1, Number(event.target.value) || 1) : Math.min(available || 1, Math.max(1, Number(event.target.value) || 1)))} /></label></div>
      {!salesRequest && <label className="field"><span>Packer ID</span><select required value={packerId} disabled={loading || !packers.length} onChange={(event) => setPackerId(event.target.value)}><option value="">{loading ? 'Loading packers…' : 'Select a packer'}</option>{packers.map((packer) => <option key={packer.id} value={packer.id}>{packer.name} · {packer.id}</option>)}</select></label>}
      <label className="field"><span>Payment</span><select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value); if (event.target.value === 'credit' && /^walk[ -]?in customer$/i.test(customerName.trim())) setCustomerName(''); }}><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="razorpay">Razorpay payment link</option><option value="credit">Credit / pay later</option></select></label>
      {paymentMethod === 'credit' && <><label className="field"><span>Payment due date <small>Optional</small></span><input type="date" value={creditDueDate} onChange={event => setCreditDueDate(event.target.value)} /></label><p className="helper-text">This sale will appear in Credit Buyer for payment tracking.</p></>}
      <div className="quick-sale-total"><span>GST ({gstRate}%) · {gstIncluded ? 'included' : 'added'}</span><small>{fmt(taxAmount)} · {available} available at {warehouse}</small><strong>Total due {fmt(total)}</strong></div>
      {!salesRequest && !packers.length && !loading && <p className="form-error">No approved packers are assigned to {warehouse}. Ask an admin to approve a packer at this warehouse.</p>}
      {salesRequest ? <p className="order-stock-warning">This request goes to {warehouse} for manager approval. Warehouse stock will not change until it is approved.</p> : available < quantity && (allowZeroStockSales ? <p className="order-stock-warning">{Math.max(0, quantity - available)} {product.unit || 'PCS'} will be recorded as a warehouse backorder.</p> : <p className="form-error">{unassignedStock > 0 ? `${unassignedStock} units have no warehouse assigned. Assign them to a warehouse before selling.` : 'This product does not have enough available stock at the selected warehouse.'}</p>)}
      {error && <p className="form-error">{error}</p>}
      <footer className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="button" className="button button-primary" onClick={submit} disabled={saving || (!salesRequest && (loading || !packers.length || (!allowZeroStockSales && (available < 1 || quantity > available)) || !packerId)) || (salePrice === '' || (numericPrice === 0 && !complimentarySale))}>{saving ? 'Saving…' : salesRequest ? 'Request manager approval' : 'Sell & assign to packer'} <ArrowRight size={15} /></button></footer>
    </form>
  </Modal>{warning}</>;
}

function ShoppingCartModal({ items, warehouse = 'all', onClose, onQuantity, onRemove, onCheckout }) {
  const itemCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const estimate = items.reduce((sum, item) => sum + gstTotal(Number(item.product.price || 0), Boolean(item.product.priceIncludesGst), productGstRate(item.product.gstRate)) * Number(item.quantity || 0), 0);
  return <Modal title={`Your cart · ${itemCount} item${itemCount === 1 ? '' : 's'}`} onClose={onClose} wide className="shopping-cart-modal">
    {!items.length ? <div className="shopping-cart-empty"><span className="cart-empty-icon"><ShoppingCart size={25} /></span><strong>Your cart is empty</strong><span>Search inventory and add parts for this buyer.</span><button className="button button-quiet" onClick={onClose}>Continue shopping</button></div> : <div className="shopping-cart-content">
      <div className="shopping-cart-summary"><div><span>Order draft</span><strong>{items.length} product line{items.length === 1 ? '' : 's'} · {itemCount} unit{itemCount === 1 ? '' : 's'}</strong></div><small>Review quantities before entering buyer and payment details.</small></div>
      <div className="shopping-cart-items">{items.map(({ product, quantity }) => <article className="shopping-cart-item" key={product.sku}><div className="shopping-cart-product"><strong>{productDisplayName(product)}</strong><small>{product.brand || '—'} · SKU {product.sku}</small><small>{fmt(product.price || 0)} {product.priceIncludesGst ? `GST ${productGstRate(product.gstRate)}% included` : `+ ${productGstRate(product.gstRate)}% GST`} · {availableFor(product, warehouse)} available{warehouse !== 'all' ? ` at ${warehouse}` : ''}</small></div><div className="shopping-cart-quantity"><button type="button" aria-label={`Decrease ${product.sku} quantity`} disabled={quantity <= 1} onClick={() => onQuantity(product.sku, quantity - 1)}>−</button><span>{quantity}</span><button type="button" aria-label={`Increase ${product.sku} quantity`} onClick={() => onQuantity(product.sku, quantity + 1)}>+</button></div><strong className="shopping-cart-line-total">{fmt(gstTotal(Number(product.price || 0), Boolean(product.priceIncludesGst), productGstRate(product.gstRate)) * Number(quantity || 0))}</strong><button className="icon-button cart-remove-button" type="button" aria-label={`Remove ${product.sku}`} onClick={() => onRemove(product.sku)}><Trash2 size={15} /></button></article>)}</div>
      <footer className="shopping-cart-footer"><div><span>Estimated total at catalog prices</span><strong>{fmt(estimate)}</strong><small>Final prices, GST, buyer details and payment are confirmed at checkout.</small></div><button className="button button-primary" onClick={onCheckout}>Proceed to checkout <ArrowRight size={15} /></button></footer>
    </div>}
  </Modal>;
}

function CartProductPicker({ products, value, warehouse, excludeSkus = [], onChoose }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const selected = products.find((product) => product.sku === value);
  useEffect(() => {
    const query = term.trim();
    if (query.length < 2) { setResults([]); setSearching(false); return undefined; }
    let active = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const response = await api(`/products/search?q=${encodeURIComponent(query)}&warehouse=all&stock=all&category=all&carType=all&page=1`);
        if (active) setResults(response.items || []);
      } catch {
        if (active) setResults(products.filter((product) => [product.sku, product.name, product.brand, product.barcode, ...(product.oe || [])].some((field) => String(field || '').toLowerCase().includes(query.toLowerCase()))));
      } finally { if (active) setSearching(false); }
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [term, products]);
  const uniqueResults = results.filter((product) => product.sku === value || !excludeSkus.includes(product.sku));
  return <div className="cart-product-picker">
    <input aria-label="Search product by name, SKU or OE number" required={!value} value={term} onChange={(event) => setTerm(event.target.value)} placeholder={selected ? `Selected: ${productDisplayName(selected)} · ${selected.sku}` : 'Search part, SKU or OE number'} />
    <small>{selected ? `${productDisplayName(selected)} · ${selected.sku} · ${availableFor(selected, warehouse)} available` : 'Search and choose a product'}</small>
    {term.trim().length >= 2 && <div className="cart-product-results">{searching ? <span>Searching…</span> : uniqueResults.length ? uniqueResults.map((product) => <button type="button" key={product.sku} onClick={() => { onChoose(product); setTerm(''); setResults([]); }}><strong>{productDisplayName(product)}</strong><small>{product.sku} · {product.brand || 'No brand'} · {availableFor(product, warehouse)} available</small></button>) : <span>{results.length ? 'This part is already in the cart' : 'No matching parts'}</span>}</div>}
  </div>;
}

function CreateOrderModal({ products, cartItems = [], packers, loading, initialWarehouse, user, salesRequest = false, allowZeroStockSales, onWarehouseChange, onClose, onSave }) {
  const { confirmCreditBuyer, warning } = useCreditBuyerWarning();
  const nextLineId = useRef(0);
  const makeLine = (values = {}) => ({ lineId: ++nextLineId.current, sku: '', quantity: 1, unitPrice: '', priceIncludesGst: false, gstRate: 18, complimentarySale: false, updateCatalogPrice: false, ...values });
  const [catalogProducts, setCatalogProducts] = useState(() => [...new Map([...products, ...cartItems.map((item) => item.product)].map((product) => [product.sku, product])).values()]);
  const [warehouse, setWarehouse] = useState(initialWarehouse);
  const [packerId, setPackerId] = useState('');
  const [customer, setCustomer] = useState({ name: '', email: '', phone: '', address: '', gstin: '' });
  const [creditDueDate, setCreditDueDate] = useState('');
  const warehouseOptions = user?.role === 'Store Manager' ? warehouses.filter((location) => location.code === user.warehouse) : warehouses;
  const [items, setItems] = useState(() => cartItems.length ? cartItems.map(({ product, quantity }) => makeLine({ sku: product.sku, quantity, unitPrice: product.price ? String(product.price) : '', priceIncludesGst: Boolean(product.priceIncludesGst), gstRate: productGstRate(product.gstRate) })) : [makeLine()]);
  const [discountAmount, setDiscountAmount] = useState(''); const [shippingAmount, setShippingAmount] = useState(''); const [paymentMethod, setPaymentMethod] = useState('cash'); const [amountPaid, setAmountPaid] = useState(''); const [priceHistory, setPriceHistory] = useState({}); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const changeItem = (index, key, value) => setItems((old) => old.map((item, position) => position === index ? { ...item, [key]: value } : item));
  const chooseProduct = (index, product) => { if (!product) return; if (items.some((item, position) => position !== index && item.sku === product.sku)) { setError(`${product.sku} is already in this cart. Change its quantity on the existing line.`); return; } setError(''); setCatalogProducts((old) => [...new Map([...old, product].map((entry) => [entry.sku, entry])).values()]); setItems((old) => old.map((item, position) => position === index ? { ...item, sku: product.sku, unitPrice: product.price ? String(product.price) : '', priceIncludesGst: Boolean(product.priceIncludesGst), gstRate: productGstRate(product.gstRate), complimentarySale: false, updateCatalogPrice: false } : item)); };
  const selectedSkus = [...new Set(items.map((item) => item.sku).filter(Boolean))].sort().join('|');
  useEffect(() => { let active = true; const selected = selectedSkus.split('|').filter(Boolean).map((sku) => catalogProducts.find((product) => product.sku === sku)).filter(Boolean); Promise.all(selected.map(async (product) => { try { return [product.sku, await api(`/products/${encodeURIComponent(product.id)}/sales-pricing`)]; } catch { return [product.sku, null]; } })).then((entries) => { if (active) setPriceHistory((old) => ({ ...old, ...Object.fromEntries(entries) })); }); return () => { active = false; }; }, [selectedSkus, catalogProducts]);
  const taxLines = items.map(item => ({ ...lineGstAmounts(Number(item.quantity || 0) * Number(item.unitPrice || 0), item.priceIncludesGst, productGstRate(item.gstRate)), gstIncluded: item.priceIncludesGst, gstRate: productGstRate(item.gstRate) }));
  const { taxAmount, total } = calculateGstTotals(taxLines, discountAmount, shippingAmount);
  const hasStockShortage = items.some((item) => { const product = catalogProducts.find((entry) => entry.sku === item.sku); return product && Number(item.quantity || 0) > availableFor(product, warehouse); });
  const hasUnmarkedZeroPrice = items.some((item) => (item.unitPrice === '' || Number(item.unitPrice) === 0) && !item.complimentarySale);
  const hasInvalidComplimentary = items.some((item) => Number(item.unitPrice) > 0 && item.complimentarySale);

  const submit = async (event) => {
    event.preventDefault(); setError('');
    if (!items.length || items.some(item => !item.sku || !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1)) {
      setError('Choose a product and enter a valid quantity for every line.'); return;
    }
    if (hasUnmarkedZeroPrice) { setError('Enter a price or mark the item as complimentary.'); return; }
    if (hasInvalidComplimentary) { setError('Complimentary sale can only be selected for an item priced at zero.'); return; }
    setSaving(true);
    try {
      const buyerChoice = await confirmCreditBuyer(customer, paymentMethod);
      if (!buyerChoice) return;
      await onSave({ warehouse, ...(salesRequest ? {} : { packerId }), customer, ...buyerChoice,
        items: items.map(({ lineId: _lineId, ...item }) => ({ ...item, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice || 0) })),
        discountAmount: Number(discountAmount), shippingAmount: Number(shippingAmount), paymentMethod,
        ...(paymentMethod === 'credit' ? { creditDueDate } : {}), amountPaid: amountPaid === '' ? undefined : Number(amountPaid) });
    } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  };
  return <><Modal title={salesRequest ? 'Build sale cart' : 'New sale / cart'} onClose={onClose} wide className="checkout-modal">
    <form className="product-form order-form checkout-form" onSubmit={submit}>
      <section className="checkout-section">
        <h3>Sale details</h3>
        <div className="checkout-details">
          <label className="field"><span>Customer name</span><input autoFocus required value={customer.name} onChange={event => setCustomer({ ...customer, name: event.target.value })} placeholder="Customer or company" /></label>
          <label className="field"><span>Warehouse</span><select value={warehouse} onChange={event => { setWarehouse(event.target.value); setPackerId(''); if (!salesRequest) onWarehouseChange(event.target.value); }}>{warehouseOptions.map(location => <option key={location.code} value={location.code}>{location.code} - {location.name}</option>)}</select></label>
          {!salesRequest && <label className="field"><span>Packer</span><select required value={packerId} disabled={loading || !packers.length} onChange={event => setPackerId(event.target.value)}><option value="">{loading ? 'Loading packers...' : 'Select a packer'}</option>{packers.map(packer => <option key={packer.id} value={packer.id}>{packer.name}</option>)}</select></label>}
        </div>
        <details className="checkout-details-toggle">
          <summary>Customer contact &amp; billing{customer.phone || customer.email || customer.address || customer.gstin ? ' · added' : ' · optional'}</summary>
          <div className="checkout-details">
            <label className="field"><span>Phone</span><input type="tel" value={customer.phone} onChange={event => setCustomer({ ...customer, phone: event.target.value })} placeholder="Optional" /></label>
            <label className="field"><span>Email</span><input type="email" value={customer.email} onChange={event => setCustomer({ ...customer, email: event.target.value })} placeholder="Optional" /></label>
            <label className="field"><span>GSTIN</span><input value={customer.gstin} onChange={event => setCustomer({ ...customer, gstin: event.target.value.toUpperCase() })} placeholder="Optional" /></label>
            <label className="field checkout-address"><span>Billing / delivery address</span><input value={customer.address} onChange={event => setCustomer({ ...customer, address: event.target.value })} placeholder="Optional for counter sale" /></label>
          </div>
        </details>
        {!salesRequest && !packers.length && !loading && <p className="form-error">No approved packers are assigned to {warehouse}. An admin must approve a packer before the sale can be created.</p>}
        {salesRequest && <p className="order-stock-warning">The manager reviews each line before stock is reduced.</p>}
      </section>
      <section className="checkout-section">
        <h3>Payment</h3>
        <div className="checkout-details">
          <label className="field"><span>Payment method</span><select value={paymentMethod} onChange={event => { setPaymentMethod(event.target.value); setAmountPaid(''); }}><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option><option value="bank_transfer">Bank transfer</option><option value="razorpay">Razorpay payment link</option><option value="credit">Credit / pay later</option></select></label>
          <label className="field"><span>Amount paid <small>{['credit', 'razorpay'].includes(paymentMethod) ? 'Blank = unpaid' : 'Blank = full'}</small></span><input type="number" min="0" step="0.01" value={amountPaid} onChange={event => setAmountPaid(event.target.value)} placeholder={['credit', 'razorpay'].includes(paymentMethod) ? '0' : fmt(total)} /></label>
          {paymentMethod === 'credit' && <label className="field"><span>Due date · optional</span><input type="date" value={creditDueDate} onChange={event => setCreditDueDate(event.target.value)} /></label>}
        </div>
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
          <button type="button" className="button button-quiet button-small" onClick={() => setItems(old => [...old, makeLine()])}><Plus size={15} /> Add product</button>
        </div>
        {!items.length && <p className="checkout-empty">Add a product to start the cart.</p>}
        <div className="checkout-lines">{items.map((item, index) => {
          const product = catalogProducts.find(entry => entry.sku === item.sku);
          const rate = productGstRate(item.gstRate);
          const history = priceHistory[item.sku];
          return <article className="checkout-line-card" key={item.lineId}>
            <div className="checkout-line">
              <div className="field checkout-product"><span>Product</span><CartProductPicker products={catalogProducts} value={item.sku} warehouse={warehouse} excludeSkus={items.filter((_entry, position) => position !== index).map(entry => entry.sku)} onChoose={entry => chooseProduct(index, entry)} /></div>
              <label className="field"><span>Qty</span><input aria-label={'Quantity (' + (product?.unit || 'PCS') + ')'} type="number" min="1" step="1" required value={item.quantity} onChange={event => changeItem(index, 'quantity', event.target.value)} /></label>
              <label className="field"><span>Unit price (₹)</span><input aria-label="Unit price" type="number" min="0" step="0.01" required={!item.complimentarySale} value={item.unitPrice} placeholder="0" onChange={event => {
                const value = event.target.value;
                changeItem(index, 'unitPrice', value);
                if (Number(value) > 0) changeItem(index, 'complimentarySale', false);
              }} /></label>
              <label className="field checkout-tax"><span>GST</span><select value={rate + ':' + (item.priceIncludesGst ? 'included' : 'added')} onChange={event => {
                const [nextRate, treatment] = event.target.value.split(':');
                changeItem(index, 'gstRate', Number(nextRate)); changeItem(index, 'priceIncludesGst', treatment === 'included');
              }}>{[18, 5].flatMap(value => ['added', 'included'].map(treatment => <option key={value + treatment} value={value + ':' + treatment}>{value}% {treatment}</option>))}</select></label>
              <button type="button" className="icon-button checkout-remove" aria-label="Remove item" title="Remove item" onClick={() => setItems(old => old.filter(entry => entry.lineId !== item.lineId))}><Trash2 size={17} /></button>
            </div>
            <div className="checkout-line-options">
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
          <button className="button button-primary" disabled={saving || !items.length || (!salesRequest && (loading || !packers.length || (hasStockShortage && !allowZeroStockSales))) || hasUnmarkedZeroPrice || hasInvalidComplimentary}>{saving ? 'Saving...' : salesRequest ? 'Send for approval' : 'Create cart & assign packer'} <ArrowRight size={15} /></button></div>
      </footer>
    </form>
  </Modal>{warning}</>;
}
function PaymentLinkModal({ data, onClose }) {
  const [copied, setCopied] = useState(false);
  const { order, paymentLink } = data;
  const message = `Hello ${order.customer.name}, please use this secure Razorpay link to pay ${fmt(Number(paymentLink.amountPaise || 0) / 100)} for order ${order.orderNumber}: ${paymentLink.url}`;
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(paymentLink.url); setCopied(true); }
    catch { window.prompt('Copy this Razorpay payment link:', paymentLink.url); }
  };
  return <Modal title="Razorpay payment link" onClose={onClose}>
    <div className="payment-link-panel"><p>Share this secure link with <strong>{order.customer.name}</strong> to collect the outstanding balance for <strong>{order.orderNumber}</strong>.</p><div className="payment-link-amount"><span>Amount requested</span><strong>{fmt(Number(paymentLink.amountPaise || 0) / 100)}</strong></div><label className="field"><span>Payment URL</span><input readOnly value={paymentLink.url} onFocus={(event) => event.target.select()} /></label><div className="payment-link-actions"><button className="button button-quiet" onClick={copyLink}><Link2 size={15} />{copied ? 'Copied' : 'Copy link'}</button><a className="button button-primary" href={paymentLink.url} target="_blank" rel="noreferrer">Open link <ArrowRight size={15} /></a>{order.customer.phone && <a className="button button-quiet" href={`https://wa.me/${order.customer.phone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>}</div><small className="helper-text">Payment status updates in this system after the Razorpay webhook is configured.</small></div>
  </Modal>;
}

function PaymentLinksPage({ links, loading, saving, razorpay, onCreate, onRefresh }) {
  const [form, setForm] = useState({ amount: '', description: '', customerName: '', phone: '', email: '', referenceId: '', expiresAt: '' });
  const [created, setCreated] = useState(null);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const update = (key, value) => setForm((old) => ({ ...old, [key]: value }));
  const create = async (event) => {
    event.preventDefault(); setError('');
    try {
      const paymentLink = await onCreate({ amount: Number(form.amount), description: form.description, referenceId: form.referenceId, expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : '', customer: { name: form.customerName, phone: form.phone, email: form.email } });
      setCreated(paymentLink);
      setForm({ amount: '', description: '', customerName: '', phone: '', email: '', referenceId: '', expiresAt: '' });
    } catch (failure) { setError(failure.message); }
  };
  const copy = async (item) => {
    try { await navigator.clipboard.writeText(item.url); setCopiedId(item.id); }
    catch { window.prompt('Copy this Razorpay payment link:', item.url); }
  };
  const shareUrl = (item) => `https://wa.me/${String(item.customer?.phone || '').replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hello ${item.customer?.name || 'there'}, here is your payment link for ${item.description}: ${item.url}`)}`;
  return <>
    <section className="page-heading"><div><h1>Payment Links</h1><p>Create a custom Razorpay link for any amount. These links are independent of inventory orders.</p></div><span className={`connection-state ${razorpay.configured ? 'connected' : 'not-connected'}`}><i />{razorpay.configured ? `Razorpay · ${razorpay.mode} mode` : 'Razorpay not configured'}</span></section>
    {!razorpay.configured && <div className="integration-note"><p>Configure <code>RAZORPAY_KEY_ID</code> and <code>RAZORPAY_KEY_SECRET</code> in the server <code>.env</code> file, then restart the server. Store Managers can create links when Razorpay is configured.</p></div>}
    <div className="custom-payment-layout">
      <form className="custom-payment-form" onSubmit={create}>
        <header><div><h2>Create custom link</h2><p>Collect payment without creating a stock sale or changing inventory.</p></div><span className="payment-link-mark"><Link2 size={18} /></span></header>
        <div className="custom-payment-fields">
          <label className="field"><span>Amount (₹)</span><input type="number" min="0.01" step="0.01" required value={form.amount} onChange={(event) => update('amount', event.target.value)} placeholder="0.00" /></label>
          <label className="field custom-field-wide"><span>Description</span><input required maxLength={255} value={form.description} onChange={(event) => update('description', event.target.value)} placeholder="What is this payment for?" /></label>
          <label className="field"><span>Customer name</span><input value={form.customerName} onChange={(event) => update('customerName', event.target.value)} placeholder="Optional" maxLength={100} /></label>
          <label className="field"><span>Phone</span><input type="tel" value={form.phone} onChange={(event) => update('phone', event.target.value)} placeholder="Optional · WhatsApp sharing" maxLength={40} /></label>
          <label className="field"><span>Email</span><input type="email" value={form.email} onChange={(event) => update('email', event.target.value)} placeholder="Optional" maxLength={150} /></label>
          <label className="field"><span>Reference ID</span><input value={form.referenceId} onChange={(event) => update('referenceId', event.target.value)} placeholder="Generated automatically if blank" maxLength={40} pattern="[A-Za-z0-9_-]*" /></label>
          <label className="field"><span>Expiry date <small>Optional · maximum six months</small></span><input type="date" min={new Date().toISOString().slice(0, 10)} value={form.expiresAt} onChange={(event) => update('expiresAt', event.target.value)} /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer><span className="helper-text">Razorpay collects the payment. Inventory is not affected.</span><button className="button button-primary" disabled={!razorpay.configured || saving}>{saving ? 'Creating link…' : 'Create payment link'} <ArrowRight size={15} /></button></footer>
      </form>
      {created && <section className="created-payment-link"><div><span className="created-link-icon"><Check size={16} /></span><div><strong>Payment link ready</strong><small>{created.referenceId} · {fmt(Number(created.amountPaise || 0) / 100)}</small></div></div><a href={created.url} target="_blank" rel="noreferrer">{created.url}</a><div className="payment-link-actions"><button className="button button-quiet button-small" onClick={() => copy(created)}><Link2 size={14} />{copiedId === created.id ? 'Copied' : 'Copy link'}</button><a className="button button-primary button-small" href={created.url} target="_blank" rel="noreferrer">Open link <ArrowRight size={14} /></a>{created.customer?.phone && <a className="button button-quiet button-small" href={shareUrl(created)} target="_blank" rel="noreferrer">Share on WhatsApp</a>}</div></section>}
    </div>
    <section className="payment-link-history"><header><div><h2>Recent custom links</h2><p>Link status and failed attempts update from verified Razorpay webhooks.</p></div><div className="payment-history-tools"><strong>{links.length}</strong><button className="button button-quiet button-small" onClick={onRefresh} disabled={loading}><ArrowDownUp size={13} /> Refresh</button></div></header>
      <div className="payment-webhook-help">In Razorpay, set the webhook URL to <code>https://your-domain/api/webhooks/razorpay</code>, use the same secret as <code>RAZORPAY_WEBHOOK_SECRET</code> in the server <code>.env</code>, and subscribe to <code>payment_link.paid</code>, <code>payment_link.partially_paid</code>, <code>payment_link.cancelled</code>, <code>payment_link.expired</code>, and <code>payment.failed</code>.</div>
      {loading ? <div className="dashboard-empty">Loading payment links…</div> : !links.length ? <div className="dashboard-empty">No custom payment links yet.</div> : <div className="payment-link-list">{links.map((item) => <article key={item.id}><div className="payment-link-list-main"><strong>{item.description}</strong><small>{item.customer?.name || 'Customer not specified'} · Ref {item.referenceId}</small><small>{new Date(item.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · Created by {item.createdByName || 'Team member'}</small></div><div className="payment-link-list-amount"><strong>{fmt(Number(item.amountPaise || 0) / 100)}</strong><div className="payment-link-statuses"><span className={`payment-state payment-${item.status || 'created'}`}>{paymentLinkStatusLabel(item.status)}</span>{item.lastFailureAt && ['created', 'issued', 'partially_paid'].includes(item.status) && <span className="payment-state payment-failed" title={item.lastFailureReason || 'Customer payment attempt failed'}>Payment attempt failed</span>}</div>{item.failedAttempts > 0 && <small className="payment-failure-detail">{item.failedAttempts} failed attempt{item.failedAttempts === 1 ? '' : 's'}{item.lastFailureReason ? ` · ${item.lastFailureReason}` : ''}</small>}</div><div className="payment-link-row-actions"><button className="text-button invoice-action" onClick={() => copy(item)}>{copiedId === item.id ? 'Copied' : 'Copy link'}</button><a className="text-button invoice-action" href={item.url} target="_blank" rel="noreferrer">Open</a>{item.customer?.phone && <a className="text-button invoice-action" href={shareUrl(item)} target="_blank" rel="noreferrer">WhatsApp</a>}</div></article>)}</div>}
    </section>
  </>;
}

function paymentLinkStatusLabel(status) {
  return ({ created: 'Unpaid · active', issued: 'Unpaid · active', partially_paid: 'Partially paid', paid: 'Paid', cancelled: 'Cancelled', expired: 'Expired', failed: 'Failed' })[status] || String(status || 'created').replaceAll('_', ' ');
}

function InvoiceModal({ order, onClose }) {
  const invoiceItems = order.items.some((item) => item.approvalStatus) ? order.items.filter((item) => item.approvalStatus === 'approved') : order.items;
  return <Modal title="Sales invoice" onClose={onClose} wide><div className="invoice-sheet"><header className="invoice-head"><div><div className="invoice-brand"><Box size={19} /> Saraswati Inventory System</div><span>Sales invoice</span></div><div className="invoice-number"><strong>{order.invoiceNumber}</strong><span>Order {order.orderNumber}</span><span>{new Date(order.createdAt).toLocaleDateString('en-IN')}</span></div></header><div className="invoice-parties"><div><small>BILL TO</small><strong>{order.customer.name}</strong>{order.customer.address && <span>{order.customer.address}</span>}{order.customer.phone && <span>{order.customer.phone}</span>}{order.customer.gstin && <span>GSTIN: {order.customer.gstin}</span>}</div><div><small>FULFILLED FROM</small><strong>{warehouses.find((location) => location.code === order.warehouse)?.name || order.warehouse}</strong><span>Order status: {STATUS_LABELS[order.status]}</span><span>Payment: {order.paymentStatus || 'unpaid'} via {order.paymentMethod?.replaceAll('_', ' ') || 'cash'}</span></div></div><table className="invoice-lines"><thead><tr><th>Part / SKU</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>{invoiceItems.map((item) => <tr key={item.sku}><td><strong>{item.name}</strong><small>{item.brand} | {item.sku} | {item.gstRate != null ? (item.gstIncluded ? `GST ${item.gstRate}% included` : `GST added at ${item.gstRate}%`) : 'GST details unavailable'}</small></td><td>{item.quantity} {item.unit || 'PCS'}</td><td>{fmt(item.unitPrice)}</td><td>{fmt(item.lineTotal)}</td></tr>)}</tbody></table><div className="invoice-total"><span>Subtotal</span><b>{fmt(order.subtotal)}</b>{order.discountAmount > 0 && <><span>Discount</span><b>−{fmt(order.discountAmount)}</b></>}{order.shippingAmount > 0 && <><span>Shipping</span><b>{fmt(order.shippingAmount)}</b></>}<span>{order.taxRate ? `GST (${order.taxRate}%)` : `GST ${[...new Set(invoiceItems.map(item => item.gstRate).filter(rate => rate != null))].map(rate => rate + '%').join(' / ') || ''}`}</span><b>{fmt(order.taxAmount)}</b><strong>Invoice total</strong><strong>{fmt(order.total)}</strong><span>Amount paid</span><b>{fmt(order.amountPaid || 0)}</b><strong>Balance due</strong><strong>{fmt(order.balanceDue || 0)}</strong></div><div className="invoice-note">Thank you for your purchase. Keep this invoice for your records.</div></div><footer className="modal-actions invoice-actions"><span className="helper-text">Print or save this invoice as PDF.</span><button className="button button-quiet" onClick={onClose}>Close</button><button className="button button-primary" onClick={() => window.print()}><Printer size={15} /> Print invoice</button></footer></Modal>;
}

function SalesWindowTimer({ window }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = globalThis.setInterval(() => setNow(Date.now()), 1000);
    return () => globalThis.clearInterval(timer);
  }, []);
  if (!window) return null;
  const seconds = Math.max(0, Math.ceil((new Date(window.nextResetAt).getTime() - new Date(window.serverNow).getTime() - (now - window.receivedAt)) / 1000));
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
  return <span className="sales-window-timer" title="The daily sales window resets at 11:59 pm India time"><Clock3 size={15} /> Resets in <strong>{clock}</strong> · 11:59 pm IST</span>;
}

function SalesHistoryPage({ orders, onInvoice }) {
  const [data, setData] = useState({ items: [], page: 1, pages: 1, count: 0, summary: {} });
  const [page, setPage] = useState(1); const [query, setQuery] = useState(''); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [dateRange, setDateRange] = useState('24h'); const [cycle, setCycle] = useState(0);
  const [dates, setDates] = useState(() => ({ from: todayInIndia(), to: todayInIndia() }));
  const [appliedDates, setAppliedDates] = useState(null);
  const [dateError, setDateError] = useState('');
  useEffect(() => {
    if (dateRange === 'custom' && !appliedDates) return undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true); setError('');
      const params = new URLSearchParams({ page: String(page), range: dateRange, q: query.trim() });
      if (dateRange === 'custom') { params.set('from', appliedDates.from); params.set('to', appliedDates.to); }
      api(`/sales/history?${params}`).then((result) => {
        if (active) setData({ ...result, window: { ...result.window, receivedAt: Date.now() } });
      }).catch((failure) => { if (active) setError(failure.message || 'Could not load sales history.'); }).finally(() => { if (active) setLoading(false); });
    }, query ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [page, query, dateRange, cycle, appliedDates]);
  useEffect(() => {
    if (dateRange !== '24h' || !data.window?.nextResetAt) return undefined;
    const delay = new Date(data.window.nextResetAt).getTime() - new Date(data.window.serverNow).getTime();
    const elapsed = Date.now() - data.window.receivedAt;
    const timer = window.setTimeout(() => { setPage(1); setCycle(value => value + 1); }, Math.max(0, delay - elapsed) + 500);
    return () => window.clearTimeout(timer);
  }, [dateRange, data.window]);
  const legacyOrders = data.window ? orders.filter((order) => {
    const created = new Date(order.createdAt).getTime();
    const term = query.trim().toLowerCase();
    return !order.createdById && ['ready_to_pack', 'accepted', 'packing', 'packed', 'shipped', 'completed'].includes(order.status)
      && created >= new Date(data.window.since).getTime() && created <= new Date(data.window.until).getTime()
      && !data.items.some(event => event.orderNumber === order.orderNumber)
      && (!term || [order.orderNumber, order.customer?.name, ...order.items.flatMap(item => [item.sku, item.name])].some(value => String(value || '').toLowerCase().includes(term)));
  }) : [];
  const summary = data.summary || {};
  return <><section className="page-heading"><div><h1>Sales history</h1><p>Every sold part with its customer, selling price, seller, and warehouse. Records are retained for {data.retentionDays || 210} days.</p></div></section>
    <section className="sales-history-toolbar"><div className="orders-toolbar-options"><label><span>Date range</span><select value={dateRange} onChange={event => {
      setDateRange(event.target.value); setPage(1); setAppliedDates(null); setDateError(''); setError(''); setLoading(event.target.value !== 'custom');
      setData({ items: [], page: 1, pages: 1, count: 0, summary: {} });
    }}>
      {SALES_DATE_FILTERS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select></label></div>{dateRange === '24h' && <SalesWindowTimer window={data.window} />}</section>
    {dateRange === 'custom' && <form className="sales-custom-dates" onSubmit={event => {
      event.preventDefault();
      if (!dates.from || !dates.to || dates.from > dates.to || dates.to > todayInIndia()) { setDateError('Choose valid dates with the start on or before the end.'); return; }
      setDateError(''); setPage(1); setLoading(true); setAppliedDates({ ...dates });
      setData({ items: [], page: 1, pages: 1, count: 0, summary: {} });
    }}>
      <label>From (IST)<input type="date" required max={todayInIndia()} value={dates.from} onChange={event => setDates(old => ({ ...old, from: event.target.value }))} /></label>
      <label>To (IST)<input type="date" required min={dates.from} max={todayInIndia()} value={dates.to} onChange={event => setDates(old => ({ ...old, to: event.target.value }))} /></label>
      <button className="button button-primary" type="submit">Apply dates</button>{dateError && <span className="form-error">{dateError}</span>}
    </form>}
    <div className="order-summary"><div><span>Sales orders</span><strong>{summary.orderCount || 0}</strong></div><div><span>Sales total</span><strong>{fmt(summary.salesTotal || 0)}</strong></div><div><span>Units sold</span><strong>{summary.unitsSold || 0}</strong></div><div><span>Best seller</span><strong className="best-seller-value">{summary.bestSeller || '—'}</strong></div></div>
    <section className="audit-panel sales-history-panel"><header><div><h2>Product sales</h2><p>{data.count || 0} matching sale order{data.count === 1 ? '' : 's'} in the selected period</p></div><label className="sales-history-search"><Search size={16} /><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Search customer, order, part or seller" /></label></header>
      {error && <p className="form-error audit-error">{error}</p>}
      <div className="audit-table-wrap"><table className="audit-table"><thead><tr><th>Sold at</th><th>Order / party</th><th>Product</th><th>Qty</th><th>Unit price</th><th>Line total</th><th>Sold by</th><th>Warehouse</th><th>Total</th></tr></thead><tbody>{data.items.flatMap((event) => event.items.map((item, index) => <tr key={`${event.eventKey || event._id}-${item.sku}-${index}`}><td>{dateTime(event.occurredAt)}</td><td><strong>{event.orderNumber}</strong><small>{event.customerName || 'Walk-in customer'}</small></td><td><strong>{item.name}</strong><small>{item.sku} | {item.gstRate != null ? (item.gstIncluded ? `GST ${item.gstRate}% included` : `GST added at ${item.gstRate}%`) : 'GST details unavailable'}</small></td><td>{item.quantity} {item.unit || 'PCS'}</td><td>{fmt(item.unitPrice)}</td><td>{fmt(item.lineTotal)}</td><td>{event.actorName}<small>{event.actorRole}</small></td><td>{event.warehouse}</td><td><strong>{fmt(event.total)}</strong></td></tr>))}{!data.items.length && <tr><td colSpan="9">{loading ? 'Loading sales history…' : query ? 'No sales match this search.' : 'No sales have been recorded yet.'}</td></tr>}</tbody></table></div>
      <footer className="audit-pagination"><span>Page {data.page || page} of {data.pages || 1} · 100 orders per page</span><div><button className="button button-quiet button-small" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button><button className="button button-quiet button-small" disabled={page >= (data.pages || 1) || loading} onClick={() => setPage((value) => value + 1)}>Next</button></div></footer>
    </section>
    {legacyOrders.length > 0 && <section className="audit-panel"><header><div><h2>Earlier orders</h2><p>Orders from before structured sales history was enabled.</p></div><strong>{legacyOrders.length}</strong></header><div className="audit-table-wrap"><table className="audit-table"><thead><tr><th>Order date</th><th>Order / party</th><th>Products</th><th>Order total</th><th>Warehouse</th><th>Status</th><th>Invoice</th></tr></thead><tbody>{legacyOrders.map((order) => <tr key={order.id}><td>{dateTime(order.createdAt)}</td><td><strong>{order.orderNumber}</strong><small>{order.customer?.name || 'Walk-in customer'}</small></td><td>{order.items.map((item) => `${item.name} (${item.quantity})`).join(', ')}</td><td>{fmt(order.total)}</td><td>{order.warehouse}</td><td>{STATUS_LABELS[order.status] || order.status}</td><td><button className="text-button" onClick={() => onInvoice(order)}>View invoice</button></td></tr>)}</tbody></table></div></section>}
  </>;
}

function ReportsPage({ report, onRefresh }) {
  const maxUnits = Math.max(1, ...(report?.bestSellers || []).map((item) => item.units));
  return <div className="reports-page">
    <section className="page-heading"><div><h1>Sales reports</h1><p>Revenue and top moving car parts from the last 30 days.</p></div><button className="button button-quiet" onClick={onRefresh}><Activity size={15} /> Refresh report</button></section>
    <div className="order-summary report-summary"><div><span>Sales revenue</span><strong>{fmt(report?.revenue || 0)}</strong></div><div><span>Fulfilled orders</span><strong>{report?.orderCount || 0}</strong></div><div><span>Units sold</span><strong>{report?.itemsSold || 0}</strong></div><div><span>Top SKU</span><strong className="best-seller-value">{report?.bestSellers?.[0]?.sku || '—'}</strong></div></div>
    <section className="report-section"><div className="section-title"><div><h2>Best products in sales</h2><p>Ranked by units sold in fulfilled orders.</p></div></div>{report?.bestSellers?.length ? <div className="seller-list">{report.bestSellers.map((item, index) => <div className="seller-row" key={item.sku}><span className="seller-rank">{String(index + 1).padStart(2, '0')}</span><div className="seller-main"><strong>{item.name}</strong><small>{item.sku}</small><div className="seller-track"><i style={{ width: `${item.units / maxUnits * 100}%` }} /></div></div><div className="seller-units"><strong>{item.units}</strong><small>units</small></div><div className="seller-revenue">{fmt(item.revenue)}</div></div>)}</div> : <div className="empty-state"><BarChart3 size={22} /><strong>No sales data yet</strong><span>Reports populate after orders are packed and fulfilled.</span></div>}</section>
  </div>;
}
function ImportExportPage({ canImport, canExport, busy, error, progress, onImport, onExport }) {
  const fileRef = useRef(null); const selectedWarehouse = useRef('KG'); const [updateMatchingOnly, setUpdateMatchingOnly] = useState(false);
  const warehouseList = [{ code: 'KG', name: 'Kashmiri Gate' }, { code: 'SPB', name: 'Samaypur Badli' }, { code: 'BG', name: 'Bangalore' }, { code: 'PB', name: 'Palika Bazaar' }];
  const [exportFilters, setExportFilters] = useState(() => Object.fromEntries(warehouseList.map(({ code }) => [code, { type: 'category', value: '' }])));
  const updateExportFilter = (code, key, value) => setExportFilters((current) => ({ ...current, [code]: { ...current[code], [key]: value } }));
  return <><section className="page-heading"><div><h1>Warehouse data</h1><p>Import and export each warehouse independently. Stock changes stay scoped to the selected location.</p></div></section>
    <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) onImport(file, selectedWarehouse.current, updateMatchingOnly); event.target.value = ''; }} />
    <section className="import-mode-panel"><div><strong>When a Product ID already exists</strong><span>Every product gets a permanent ID generated by the system. SKU can be changed without changing the ID.</span></div><label><input type="checkbox" checked={updateMatchingOnly} onChange={(event) => setUpdateMatchingOnly(event.target.checked)} disabled={busy} /><span><b>Update products with matching IDs only</b><small>Update CSV fields and this warehouse’s stock for IDs already in inventory. Skip rows without a matching ID; new IDs are generated automatically for new products.</small></span></label></section>
    {progress && <section className={`import-progress-panel import-progress-${progress.stage}`} role="status" aria-live="polite"><div className="import-progress-heading"><div><strong>{progress.stage === 'error' ? `${progress.warehouse} import stopped` : `${progress.warehouse} inventory import`}</strong><span>{progress.message}</span></div><b>{progress.percent == null ? 'Working…' : `${progress.percent}%`}</b></div><progress className="import-progress-bar" max="100" value={progress.percent == null ? undefined : progress.percent} aria-label={`${progress.warehouse} inventory import progress`} /><div className="import-progress-meta"><span>{progress.total ? `${progress.completed.toLocaleString()} of ${progress.total.toLocaleString()} products processed` : 'Preparing file for import'}</span>{progress.batches > 0 && <span>Batch {progress.batch} of {progress.batches}</span>}</div></section>}
    {error && <div className={`import-result ${progress?.stage === 'error' ? 'import-result-error' : ''}`} role="status">{progress?.stage === 'complete' && <Check size={16} />}{error}</div>}
    <div className="warehouse-import-grid">{warehouseList.map(({ code, name }) => <article className="warehouse-import-card" key={code}>
      <div className="warehouse-import-head"><span className="warehouse-import-code">{code}</span><div><h2>{name}</h2><p>Brand + SKU required · Product name optional</p></div></div>
      <div className="warehouse-import-detail"><strong>{updateMatchingOnly ? 'Update matching IDs only' : 'Add new and update matching IDs'}</strong><span>{updateMatchingOnly ? `Updates products by ID and skips rows without a matching ID. Only ${code} stock locations are changed.` : `Adds products when their SKU is new, generates an ID for each, and updates existing products by ID. Existing SKUs without an ID match are never updated.`} Other warehouse stock and user accounts stay unchanged.</span></div>
      <div className="warehouse-import-actions"><button className="button button-primary" disabled={!canImport || busy} onClick={() => { selectedWarehouse.current = code; fileRef.current?.click(); }}><FileUp size={15} /> Import {code} file</button><button className="button button-quiet" disabled={!canExport || busy} onClick={() => onExport(code)}><FileDown size={15} /> Export all {code}</button></div>
      <div className="warehouse-filter-export"><label><span>Filtered export</span><select value={exportFilters[code].type} disabled={!canExport || busy} onChange={(event) => updateExportFilter(code, 'type', event.target.value)}><option value="category">By category</option><option value="brand">By brand</option><option value="oe">By OE number</option></select></label><input aria-label={`${code} export filter value`} value={exportFilters[code].value} disabled={!canExport || busy} onChange={(event) => updateExportFilter(code, 'value', event.target.value)} placeholder={`Exact ${exportFilters[code].type === 'oe' ? 'OE number' : exportFilters[code].type}`} /><button className="button button-quiet" disabled={!canExport || busy || !exportFilters[code].value.trim()} onClick={() => onExport(code, exportFilters[code].type, exportFilters[code].value)}><FileDown size={14} /> Export filtered</button></div>
    </article>)}</div>
    <div className="warehouse-import-note"><Shield size={16} /><p>Full and filtered exports download as CSV, one row per SKU and rack. Category, brand, and OE filters match exact values and only include stock from the selected warehouse. Large exports stream from the server without loading the full stock file into the app.</p></div>
    {!canImport && <p className="permission-note"><Shield size={15} /> Sales Person accounts can search and export inventory; importing or changing products requires a Store Manager or Admin.</p>}</>;
}
function WooCommercePage({ status, busy, canImportCatalog, onRefresh, onAction, onImportOrders, catalogOnly = false, searchQuery = '' }) {
  const configured = status?.configured; const connected = status?.connected;
  const [storeProducts, setStoreProducts] = useState([]); const [managerLoaded, setManagerLoaded] = useState(catalogOnly);
  const [managerPage, setManagerPage] = useState(1); const [managerSearch, setManagerSearch] = useState(catalogOnly ? searchQuery : ''); const [managerHasMore, setManagerHasMore] = useState(false);
  const [managerLoading, setManagerLoading] = useState(false); const [managerError, setManagerError] = useState('');
  useEffect(() => { if (catalogOnly) { setManagerLoaded(true); setManagerSearch(searchQuery); setManagerPage(1); } }, [catalogOnly, searchQuery]);
  useEffect(() => {
    if (!managerLoaded || !connected) return undefined;
    let active = true; setManagerLoading(true); setManagerError('');
    const timer = window.setTimeout(() => {
      api(`/integrations/woocommerce/products?page=${managerPage}&search=${encodeURIComponent(managerSearch.trim())}`)
        .then((result) => { if (active) { setStoreProducts(result.items); setManagerHasMore(result.hasMore); } })
        .catch((failure) => { if (active) setManagerError(failure.message); })
        .finally(() => { if (active) setManagerLoading(false); });
    }, managerSearch ? 250 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [managerLoaded, connected, managerPage, managerSearch]);
  return <>{!catalogOnly && <><section className="page-heading"><div><h1>WooCommerce</h1><p>Read your store catalog and send website orders to the warehouse packing queue.</p></div><button className="button button-quiet" onClick={onRefresh}><Activity size={15} /> Test connection</button></section>
    <section className="woo-connect-panel"><div className="woo-connection-mark"><PlugZap size={23} /></div><div className="woo-connection-copy"><h2>{connected ? 'WooCommerce connected' : configured ? 'Connection could not be verified' : 'Connect a WooCommerce store'}</h2><p>{configured ? status.storeUrl : 'Add your store URL and read-only REST API keys to the server environment. Credentials stay on the server.'}</p><span className={`connection-state ${connected ? 'connected' : 'not-connected'}`}><i /> {connected ? status.message || 'Connected and ready' : status?.connectionError || 'Not connected'}</span></div></section>
    <div className="woo-actions woo-read-actions">{canImportCatalog && <article><h3>Import catalog</h3><p>Read product names, SKUs, brands, OE numbers and prices into Saraswati Inventory System.</p><button className="button button-primary" disabled={!connected || busy} onClick={() => onAction('products/pull')}>{busy ? 'Syncing...' : 'Pull products from store'}</button></article>}<article><h3>Processing orders</h3><p>Read only orders currently marked Processing and add them to the warehouse packing queue.</p><button className="button button-primary" disabled={!connected || busy} onClick={() => onImportOrders('processing')}>{busy ? 'Syncing...' : 'Import processing orders'}</button></article><article><h3>Cancelled orders</h3><p>Read cancelled orders into a separate follow-up list so sales can contact customers.</p><button className="button button-quiet" disabled={!connected || busy} onClick={() => onImportOrders('cancelled')}>{busy ? 'Syncing...' : 'Import cancelled orders'}</button></article></div></>}
    {catalogOnly && <section className="page-heading"><div><h1>Website products</h1><p>Search the read-only WooCommerce product catalog.</p></div></section>}
    <section className="woo-product-manager"><header><div><h2>{catalogOnly ? 'Website catalog' : 'Store catalog'}</h2><p>Read-only product details, images, pricing, inventory status and available Year / Make / Model fitment data.</p></div><button className="button button-quiet" disabled={!connected || managerLoading} onClick={() => { setManagerLoaded(true); setManagerPage(1); }}><Activity size={14} /> {managerLoaded ? 'Refresh products' : 'View products'}</button></header>
      {managerLoaded && <>{!catalogOnly && <label className="woo-product-search"><Search size={15} /><input value={managerSearch} onChange={(event) => { setManagerSearch(event.target.value); setManagerPage(1); }} placeholder="Search store products by name or SKU" /></label>}
        {managerError && <p className="form-error woo-manager-error">{managerError}</p>}
        <div className="woo-product-table-wrap"><table className="woo-product-table"><thead><tr><th>Image</th><th>Product / SKU</th><th>YMM / fitment</th><th>Price</th><th>Status</th><th>Stock</th><th>Store page</th></tr></thead><tbody>{storeProducts.map((product) => <tr key={product.id}><td><div className="woo-product-image">{product.image?.src ? <img src={product.image.src} alt={product.image.alt || product.name} loading="lazy" /> : <Box size={18} aria-label="No product image" />}</div></td><td><strong>{product.name}</strong><small>{product.sku || 'No SKU'} · ID {product.id}</small></td><td>{product.ymmDetails?.length ? <div className="woo-ymm-lines">{product.ymmDetails.map((detail, index) => <span key={`${detail}-${index}`}>{detail}</span>)}</div> : <span className="woo-no-ymm">No YMM data in WooCommerce</span>}</td><td>{fmt(product.regularPrice)}{product.salePrice > 0 && <small>Sale {fmt(product.salePrice)}</small>}</td><td><span className={`order-status ${product.status === 'publish' ? 'status-completed' : ''}`}>{product.status}</span></td><td>{product.manageStock ? `${product.stockQuantity ?? 0} units` : product.stockStatus}</td><td>{product.permalink && <a className="text-button woo-view-link" href={product.permalink} target="_blank" rel="noreferrer">View <ArrowRight size={13} /></a>}</td></tr>)}{!storeProducts.length && <tr><td colSpan="7">{managerLoading ? 'Loading WooCommerce products…' : 'No products found.'}</td></tr>}</tbody></table></div>
        <footer className="audit-pagination"><span>Page {managerPage} · 25 products per request</span><div><button className="button button-quiet button-small" disabled={managerPage <= 1 || managerLoading} onClick={() => setManagerPage((page) => Math.max(1, page - 1))}>Previous</button><button className="button button-quiet button-small" disabled={!managerHasMore || managerLoading} onClick={() => setManagerPage((page) => page + 1)}>Next</button></div></footer>
      </>}
    </section>
    {!catalogOnly && <div className="integration-note"><Shield size={16} /><p>WooCommerce stays read-only. Processing orders go to packing assignment; cancelled orders go to the sales follow-up list.</p></div>}
  </>;
}

function WebsiteOrdersPage({ orders, busy, connected, onImport, onAssign, onWhatsApp }) {
  const [filter, setFilter] = useState('processing');
  const processingOrders = orders.filter((order) => (order.wooCommerceStatus || 'processing') === 'processing');
  const cancelledOrders = orders.filter((order) => order.wooCommerceStatus === 'cancelled');
  const visibleOrders = filter === 'cancelled' ? cancelledOrders : filter === 'all' ? orders : processingOrders;
  const pending = processingOrders.filter((order) => order.status === 'ready_to_pack' && !order.assignedTo);
  const lines = pending.reduce((total, order) => total + order.items.reduce((sum, item) => sum + item.quantity, 0), 0);
  const value = pending.reduce((total, order) => total + order.total, 0);
  return <>
    <section className="page-heading"><div><h1>Website Orders</h1><p>Process incoming orders and follow up on cancellations from WooCommerce.</p></div><div className="website-import-actions"><button className="button button-primary" disabled={busy || !connected} onClick={() => onImport('processing')}><Activity size={15} /> {busy ? 'Importing...' : 'Import processing'}</button><button className="button button-quiet" disabled={busy || !connected} onClick={() => onImport('cancelled')}><MessageCircle size={15} /> {busy ? 'Importing...' : 'Import cancelled'}</button></div></section>
    <div className="summary-strip website-order-summary"><div><span>Processing to assign</span><strong>{pending.length}</strong></div><div><span>Items to pack</span><strong>{lines}</strong></div><div><span>Processing value</span><strong>{fmt(value)}</strong></div><div><span>Cancelled follow-ups</span><strong>{cancelledOrders.length}</strong></div></div>
    <section className="website-orders-panel"><header><div><h2>{filter === 'cancelled' ? 'Cancelled orders · customer follow-up' : filter === 'all' ? 'All website orders' : 'Processing orders · packing queue'}</h2><p>Imports only read WooCommerce. Contact links open WhatsApp with a message draft for your team to review.</p></div><span className="website-pending-count">{filter === 'cancelled' ? `${cancelledOrders.length} to contact` : `${pending.length} to assign`}</span></header>
      <nav className="website-order-tabs" aria-label="Website order status filters"><button className={filter === 'processing' ? 'active' : ''} onClick={() => setFilter('processing')}>Processing <b>{processingOrders.length}</b></button><button className={filter === 'cancelled' ? 'active' : ''} onClick={() => setFilter('cancelled')}>Cancelled <b>{cancelledOrders.length}</b></button><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All <b>{orders.length}</b></button></nav>
      <div className="website-orders-table-wrap"><table className="website-orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Products</th><th>Total</th><th>Received</th><th>Warehouse</th><th>Packer</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleOrders.map((order) => <WebsiteOrderRow key={order.id} order={order} busy={busy} onAssign={onAssign} onWhatsApp={onWhatsApp} />)}{!visibleOrders.length && <tr><td colSpan="9"><div className="empty-state"><ClipboardList size={24} /><strong>{filter === 'cancelled' ? 'No cancelled orders imported' : 'No website orders here yet'}</strong><span>{filter === 'cancelled' ? 'Import cancelled orders to give sales a list to follow up with.' : 'Import Processing orders from WooCommerce. They will appear here for warehouse and packer assignment.'}</span><button className="button button-primary" disabled={busy || !connected} onClick={() => onImport(filter === 'cancelled' ? 'cancelled' : 'processing')}>{filter === 'cancelled' ? 'Import cancelled orders' : 'Import processing orders'}</button></div></td></tr>}</tbody></table></div>
    </section>
    <div className="integration-note"><Shield size={16} /><p>Processing orders can be assigned to a warehouse packer. Cancelled orders stay out of the packing queue; sales can open WhatsApp and review a personalized follow-up before sending.</p></div>
  </>;
}

function VinDecoderPage({ categories }) {
  const [searchMode, setSearchMode] = useState('vin');
  const [vin, setVin] = useState('');
  const [vehicle, setVehicle] = useState({ year: '', make: '', model: '', trim: '', engine: '' });
  const [partCategories, setPartCategories] = useState(['', '', '']);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const chosenCategories = [...new Set(partCategories.filter(Boolean))];
  const submit = async (event) => {
    event.preventDefault(); setLoading(true); setError(''); setResult(null);
    try { setResult(await api('/vehicles/vin-parts-search', { method: 'POST', body: JSON.stringify({ mode: searchMode, ...(searchMode === 'vin' ? { vin: vin.trim().toUpperCase() } : { vehicle }), categories: chosenCategories }) })); }
    catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  };
  const reset = () => { setVin(''); setVehicle({ year: '', make: '', model: '', trim: '', engine: '' }); setPartCategories(['', '', '']); setResult(null); setError(''); };
  return <>
    <section className="page-heading"><div><h1>Vehicle part search</h1><p>Enter a VIN or provide year, make, and model manually, then search for parts.</p></div></section>
    <form className="vin-decoder-panel" onSubmit={submit}>
      <div className="vin-decoder-title"><span><ScanLine size={22} /></span><div><small>VEHICLE IDENTIFICATION</small><h2>Find parts for a vehicle</h2><p>Choose VIN lookup or enter vehicle details yourself. Select up to three part categories.</p></div></div>
      <div className="vin-mode-tabs" role="group" aria-label="Vehicle identification method"><button type="button" className={searchMode === 'vin' ? 'active' : ''} aria-pressed={searchMode === 'vin'} onClick={() => { setSearchMode('vin'); setResult(null); setError(''); }}>Decode by VIN</button><button type="button" className={searchMode === 'manual' ? 'active' : ''} aria-pressed={searchMode === 'manual'} onClick={() => { setSearchMode('manual'); setResult(null); setError(''); }}>Enter car details (YMM)</button></div>
      <div className={`vin-decoder-fields ${searchMode === 'manual' ? 'manual' : ''}`}>
        {searchMode === 'vin' ? <label className="field vin-input-field"><span>Vehicle VIN</span><input required minLength="17" maxLength="17" pattern="[A-HJ-NPR-Z0-9]{17}" autoCapitalize="characters" autoComplete="off" spellCheck="false" value={vin} onChange={(event) => setVin(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 17))} placeholder="17-character VIN" /><small>Letters I, O and Q are not used in VINs.</small></label> : <>
          <label className="field"><span>Year</span><input required type="number" min="1886" max={new Date().getFullYear() + 1} inputMode="numeric" value={vehicle.year} onChange={(event) => setVehicle((old) => ({ ...old, year: event.target.value }))} placeholder="e.g. 2020" /></label>
          <label className="field"><span>Make</span><input required maxLength="100" value={vehicle.make} onChange={(event) => setVehicle((old) => ({ ...old, make: event.target.value }))} placeholder="e.g. BMW" /></label>
          <label className="field"><span>Model</span><input required maxLength="120" value={vehicle.model} onChange={(event) => setVehicle((old) => ({ ...old, model: event.target.value }))} placeholder="e.g. 320d Gran Turismo" /></label>
          <label className="field"><span>Variant / trim <small>Optional</small></span><input maxLength="100" value={vehicle.trim} onChange={(event) => setVehicle((old) => ({ ...old, trim: event.target.value }))} placeholder="e.g. Sport" /></label>
          <label className="field"><span>Engine <small>Optional</small></span><input maxLength="100" value={vehicle.engine} onChange={(event) => setVehicle((old) => ({ ...old, engine: event.target.value }))} placeholder="e.g. 2.0 diesel" /></label>
        </>}
        {partCategories.map((category, index) => <label className="field" key={index}><span>Part category {index + 1}{index === 0 ? ' · required' : ' · optional'}</span><select required={index === 0} value={category} onChange={(event) => setPartCategories((old) => old.map((value, slot) => slot === index ? event.target.value : value))}><option value="">{index === 0 ? 'Select a part type' : 'Add another part type'}</option>{categories.map((item) => <option key={item} value={item} disabled={partCategories.some((value, slot) => slot !== index && value === item)}>{item}</option>)}</select></label>)}
        <button className="button button-primary vin-search-button" type="submit" disabled={loading || chosenCategories.length === 0 || (searchMode === 'vin' ? vin.length !== 17 : !vehicle.year || !vehicle.make.trim() || !vehicle.model.trim())}>{loading ? <><Activity size={15} /> Searching parts…</> : <><Search size={15} /> {searchMode === 'vin' ? 'Decode VIN & search parts' : 'Search parts'}</>}</button>
      </div>
      <div className="vin-decoder-foot"><button type="button" className="text-button" onClick={reset}>Clear</button><span>{searchMode === 'vin' ? 'AI will decode the VIN, then search catalogs and research sourced part references.' : 'Searches use the car details you provide. Results are catalog applications, not VIN-confirmed fitment.'}</span></div>
      {error && <div className="form-error car-check-error" role="alert">{error}</div>}
    </form>
    {loading && <div className="vin-loading" role="status"><Activity size={19} /><strong>{searchMode === 'vin' ? 'Decoding the VIN and researching parts…' : 'Searching catalogs for the vehicle and selected parts…'}</strong><span>Catalog references and fitment details are checked against the search sources.</span></div>}
    {result && <section className="vin-results" aria-live="polite">
      <article className="vin-vehicle-card"><header><div><small>{result.searchMode === 'manual' ? 'MANUAL VEHICLE DETAILS' : 'AI VIN IDENTIFICATION'}</small><h2>{[result.vehicle.year, result.vehicle.make, result.vehicle.model].filter(Boolean).join(' ') || 'Vehicle details not confirmed'}</h2></div><span className="vin-badge">{result.vehicle.decodeStatus || (result.searchMode === 'manual' ? 'Manual vehicle details' : 'VIN decoded')}</span></header><div className="vin-vehicle-facts">{[['VIN', result.vehicle.vin], ['Trim / variant', result.vehicle.trim], ['Engine', result.vehicle.engine], ['Fuel', result.vehicle.fuel], ['Transmission', result.vehicle.transmission], ['Drive', result.vehicle.drive], ['Body', result.vehicle.body], ['Assembly country', result.vehicle.country]].filter(([, value]) => value).map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>{result.vehicle.decodeNotice && <p className="vin-decode-note">{result.vehicle.decodeNotice}</p>}{result.vehicle.decodeSources?.length > 0 && <div className="vin-decode-sources">AI VIN evidence: {result.vehicle.decodeSources.map((source) => <a href={source.url} key={source.id} target="_blank" rel="noreferrer">{source.title}</a>)}</div>}</article>
      {result.researchNotice && <div className="vin-research-notice" role="status">{result.researchNotice}</div>}
      {result.parts.map((group) => {
        const quantity = (product) => product.locations.reduce((sum, location) => sum + Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)), 0);
        const sourceReferences = (ids) => (ids || []).map((id) => { const source = group.sources.find((entry) => entry.id === id); return source && <a href={source.url} key={id} target="_blank" rel="noreferrer">Source: {source.title}</a>; });
        const inventoryList = (items) => items.map((product) => <div className="vin-inventory-row" key={product.id}><div><strong>{product.name?.trim() || `${product.brand} ${product.sku}`}</strong><small>{product.brand} · SKU {product.sku}</small></div><div className={quantity(product) ? 'stock-good' : 'stock-zero'}>{quantity(product)} {product.unit || 'PCS'}</div><small>{product.locations.map((location) => [location.warehouse, location.rack].filter(Boolean).join(' · ')).filter(Boolean).join(', ') || 'No location assigned'}</small></div>);
        return <article className="vin-part-group" key={group.category}>
          <header className="vin-part-group-header"><div><small>AI PART RESEARCH</small><h3>{group.category}</h3></div><span className="vin-badge">Vehicle specific</span></header>
          <div className="vin-part-columns">
            <section className="vin-inventory-matches"><h4>Saved vehicle fitment matches <span>{group.compatibleInventory.length}</span></h4>{group.compatibleInventory.length ? <div className="vin-inventory-list">{inventoryList(group.compatibleInventory)}</div> : <p className="vin-empty-note">No item in this category has saved make, model, and year fitment matching this VIN.</p>}{group.inventory.length > 0 && <details className="vin-category-inventory"><summary>All {group.inventory.length} inventory items in this category</summary><div className="vin-inventory-list">{inventoryList(group.inventory)}</div></details>}</section>
            <section className="vin-web-research"><h4>AI fitment research</h4>{group.summary && <p className="vin-part-summary">{group.summary}</p>}{group.vehicleMatch && <><p className="vin-part-summary"><strong>Vehicle match: {group.vehicleMatch.status}</strong>{group.vehicleMatch.detail ? ` · ${group.vehicleMatch.detail}` : ''}<br /><strong>VIN fitment: </strong>{group.vinFitmentStatus === 'vin-confirmed' ? 'Confirmed for this VIN' : group.vinFitmentStatus === 'application-match-not-vin-confirmed' ? 'Application match; exact VIN not confirmed' : 'Not confirmed'}</p>{sourceReferences(group.vehicleMatch.sourceIds)}</>}{group.component && <p className="vin-empty-note">Component: {[group.component.system, group.component.position].filter(Boolean).join(' · ')}{group.component.checks?.length ? ` · Check: ${group.component.checks.join('; ')}` : ''}</p>}{group.oemCandidates?.length ? <><h5>OEM catalogue candidates</h5><div className="vin-recommendations">{group.oemCandidates.map((item, index) => <article key={`${item.partNumber}-${index}`}><div><strong>{item.brand} {item.partNumber}</strong><span className={`fitment-evidence-badge ${item.vinFitment === 'confirmed' ? 'confirmed' : item.partMatch === 'confirmed' ? 'possible' : ''}`}>{item.vinFitment === 'confirmed' ? 'VIN confirmed' : item.partMatch === 'confirmed' ? 'Catalog match · VIN not confirmed' : 'Candidate · verify'}</span></div>{item.description && <p>{item.description}</p>}{item.application && <p>{item.application}</p>}{item.previousPartNumbers?.length > 0 && <small>Previous references: {item.previousPartNumbers.join(', ')}</small>}{item.restrictions?.map((restriction) => <small key={restriction}>Check configuration: {restriction}</small>)}{sourceReferences(item.sourceIds)}</article>)}</div></> : <p className="vin-empty-note">AI did not find a sourced OEM part number for this category. Check the research sources below or verify through the vehicle manufacturer’s catalogue.</p>}{group.aftermarketEquivalents?.length > 0 && <><h5>Aftermarket cross-references</h5><div className="vin-recommendations">{group.aftermarketEquivalents.map((item, index) => <article key={`${item.brand}-${item.partNumber}-${index}`}><div><strong>{item.brand} {item.partNumber}</strong><span className={`fitment-evidence-badge ${item.fitment === 'confirmed' ? 'confirmed' : 'possible'}`}>{item.fitment === 'confirmed' ? 'Cross-reference confirmed' : item.fitment === 'possible' ? 'Possible · verify' : 'Fitment not established'}</span></div>{item.crossReferenceTo && <p>Cross-reference to OEM {item.crossReferenceTo}</p>}{item.evidence && <small>{item.evidence}</small>}{sourceReferences(item.sourceIds)}</article>)}</div></>}{group.missingEvidence?.length > 0 && <p className="vin-empty-note">Still needed: {group.missingEvidence.join('; ')}</p>}{group.sources.length > 0 && <details className="vin-all-sources"><summary>Research sources ({group.sources.length})</summary>{group.sources.map((source) => <a href={source.url} key={source.id} target="_blank" rel="noreferrer">{source.title}</a>)}</details>}</section>
          </div>
        </article>;
      })}
      <p className="vin-results-disclaimer">{result.searchMode === 'manual' ? 'Manually entered vehicle details may not identify every engine or trim difference. Verify catalog application and configuration before selling or installing a part.' : 'AI can misread catalogue listings. Confirm the VIN, engine variant, and manufacturer fitment before selling or installing a part.'}{result.cached ? ' This result was served from a short-lived cache.' : ''}</p>
    </section>}
  </>;
}

function CarCheckPage({ connected }) {
  const [makes, setMakes] = useState([]); const [models, setModels] = useState([]); const [years, setYears] = useState([]);
  const [make, setMake] = useState(''); const [model, setModel] = useState(''); const [year, setYear] = useState('');
  const [results, setResults] = useState([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [loadingOptions, setLoadingOptions] = useState(false); const [loadingResults, setLoadingResults] = useState(false);
  const [error, setError] = useState(''); const [searched, setSearched] = useState(false);
  useEffect(() => {
    if (!connected) return undefined;
    let active = true; setLoadingOptions(true); setError('');
    api('/integrations/woocommerce/fitments/options')
      .then((data) => { if (active) setMakes(data.makes || []); })
      .catch((failure) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoadingOptions(false); });
    return () => { active = false; };
  }, [connected]);
  useEffect(() => {
    if (!connected || !make) { setModels([]); return undefined; }
    let active = true;
    api(`/integrations/woocommerce/fitments/options?make=${encodeURIComponent(make)}`)
      .then((data) => { if (active) setModels(data.models || []); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [connected, make]);
  useEffect(() => {
    if (!connected || !make || !model) { setYears([]); return undefined; }
    let active = true;
    api(`/integrations/woocommerce/fitments/options?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}`)
      .then((data) => { if (active) setYears(data.years || []); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [connected, make, model]);
  useEffect(() => {
    if (!connected || !searched || !make || !model || !year) return undefined;
    let active = true; setLoadingResults(true); setError('');
    api(`/integrations/woocommerce/fitments/products?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${encodeURIComponent(year)}&page=${page}`)
      .then((data) => { if (active) { setResults(data.items || []); setTotal(data.total || 0); } })
      .catch((failure) => { if (active) { setError(failure.message); setResults([]); setTotal(0); } })
      .finally(() => { if (active) setLoadingResults(false); });
    return () => { active = false; };
  }, [connected, searched, make, model, year, page]);
  const reset = () => { setMake(''); setModel(''); setYear(''); setModels([]); setYears([]); setResults([]); setTotal(0); setPage(1); setSearched(false); setError(''); };
  const findParts = (event) => { event.preventDefault(); setPage(1); setSearched(true); };
  return <>
    <section className="page-heading"><div><h1>Car Check</h1><p>Find WooCommerce spare parts that fit a specific make, model, and year.</p></div><span className={`connection-state ${connected ? 'connected' : 'not-connected'}`}><i /> {connected ? 'Store data connected' : 'Connecting to store...'}</span></section>
    <form className="car-check-panel" onSubmit={findParts}>
      <div className="car-check-title"><span><CarFront size={22} /></span><div><small>VEHICLE FITMENT</small><h2>Find parts for your vehicle</h2><p>Select a vehicle to see compatible parts from your store.</p></div></div>
      <div className="car-check-fields">
        <label className="field"><span>Make</span><select required value={make} disabled={!connected || loadingOptions} onChange={(event) => { setMake(event.target.value); setModel(''); setYear(''); setSearched(false); setResults([]); }}><option value="">{loadingOptions ? 'Loading makes...' : 'Select make'}</option>{makes.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="field"><span>Model</span><select required value={model} disabled={!make} onChange={(event) => { setModel(event.target.value); setYear(''); setSearched(false); setResults([]); }}><option value="">Select model</option>{models.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="field"><span>Year</span><select required value={year} disabled={!model} onChange={(event) => { setYear(event.target.value); setSearched(false); setResults([]); }}><option value="">Select year</option>{years.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <button className="button button-primary car-check-submit" type="submit" disabled={!connected || !make || !model || !year || loadingResults}>{loadingResults ? 'Searching...' : 'Find compatible parts'} <Search size={15} /></button>
      </div>
      <div className="car-check-foot"><button type="button" className="text-button" onClick={reset}>Reset vehicle</button>{searched && <span>{loadingResults ? 'Searching fitment data...' : `${total.toLocaleString('en-IN')} compatible products found`}</span>}</div>
      {error && <div className="form-error car-check-error">{error}</div>}
      {!connected && <div className="integration-note car-check-error"><Shield size={16} /><p>Connect WooCommerce to load vehicle fitment and store product information.</p></div>}
    </form>
    {searched && <section className="car-check-results" aria-live="polite">{loadingResults ? <div className="empty-state"><Activity size={22} /><strong>Finding compatible parts</strong><span>Checking the store fitment list.</span></div> : results.length ? <><header><div><h2>{make} {model} · {year}</h2><p>{total.toLocaleString('en-IN')} compatible parts</p></div><span>Page {page} of {Math.max(1, Math.ceil(total / 24))}</span></header><div className="car-part-grid">{results.map((product) => <article className="car-part-card" key={product.id}><div className="car-part-image">{product.image?.src ? <img src={product.image.src} alt={product.image.alt || product.name} loading="lazy" /> : <Box size={30} />}</div><div className={`car-part-stock ${product.stockStatus === 'instock' ? 'in-stock' : 'out-stock'}`}>{product.stockStatus === 'instock' ? product.manageStock && product.stockQuantity != null ? `In stock · ${product.stockQuantity}` : 'In stock' : 'Out of stock'}</div><h3>{product.name}</h3><small>{product.sku || `Product ${product.id}`}</small><strong className="car-part-price">{product.salePrice > 0 ? <><del>{fmt(product.regularPrice)}</del> {fmt(product.salePrice)}</> : fmt(product.regularPrice)}</strong>{product.permalink && <a className="button button-primary button-small" href={product.permalink} target="_blank" rel="noreferrer">View product <ArrowRight size={13} /></a>}</article>)}</div><footer className="car-check-pagination"><button className="button button-quiet button-small" disabled={page <= 1 || loadingResults} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} · {total.toLocaleString('en-IN')} products</span><button className="button button-quiet button-small" disabled={page >= Math.ceil(total / 24) || loadingResults} onClick={() => setPage((value) => value + 1)}>Next</button></footer></> : <div className="empty-state"><CarFront size={24} /><strong>No compatible parts found</strong><span>No published WooCommerce products match {make} {model} {year}.</span></div>}</section>}
  </>;
}

function WebsiteOrderRow({ order, busy, onAssign, onWhatsApp }) {
  const [warehouse, setWarehouse] = useState(order.warehouse || 'KG');
  const [packers, setPackers] = useState([]);
  const [packerId, setPackerId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const websiteStatus = order.wooCommerceStatus || 'processing';
  const canAssign = websiteStatus === 'processing' && order.status === 'ready_to_pack' && !order.assignedTo;
  useEffect(() => {
    if (!canAssign) { setLoading(false); return undefined; }
    let active = true;
    setLoading(true); setError(''); setPackerId('');
    api(`/users/packers?warehouse=${encodeURIComponent(warehouse)}`)
      .then((result) => { if (active) { setPackers(result.items); setPackerId(result.items[0]?.id || ''); } })
      .catch((failure) => { if (active) { setPackers([]); setError(failure.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [warehouse, canAssign]);
  return <tr>
    <td><strong>{order.orderNumber}</strong><small>{order.invoiceNumber} · Website</small></td>
    <td><strong>{order.customer.name}</strong><small>{order.customer.phone || order.customer.email || 'Website customer'}</small></td>
    <td>{order.items.map((item, index) => <span className="website-order-item" key={`${item.sku}-${index}`}><strong>{item.name}</strong><small>{item.sku} × {item.quantity} {item.unit || 'PCS'}</small></span>)}</td>
    <td className="order-total">{fmt(order.total)}</td>
    <td>{new Date(order.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
    <td>{canAssign ? <select className="website-assign-select" aria-label={`Fulfilment warehouse for ${order.orderNumber}`} value={warehouse} disabled={busy} onChange={(event) => setWarehouse(event.target.value)}>{warehouses.map((item) => <option value={item.code} key={item.code}>{item.code} - {item.name}</option>)}</select> : <><strong>{order.warehouse}</strong><small>Fulfilment warehouse</small></>}</td>
    <td>{canAssign ? <>{loading ? <span className="website-muted">Loading packers...</span> : <select className="website-assign-select" aria-label={`Packer for ${order.orderNumber}`} value={packerId} disabled={busy || !packers.length} onChange={(event) => setPackerId(event.target.value)}><option value="">Choose packer</option>{packers.map((packer) => <option value={packer.id} key={packer.id}>{packer.name} · {packer.id}</option>)}</select>}{error && <small className="form-error">{error}</small>}{!loading && !error && !packers.length && <small className="form-error">No approved packer at {warehouse}.</small>}</> : <strong>{order.assignedName || 'Unassigned'}</strong>}</td>
    <td>{websiteStatus === 'cancelled' ? <span className="order-status status-cancelled">Cancelled on website</span> : <span className={`order-status status-${order.status}`}>{STATUS_LABELS[order.status] || order.status}</span>}</td>
    <td><div className="website-order-row-actions"><button className="button button-quiet button-small website-whatsapp-button" disabled={!getWhatsAppNumber(order.customer.phone)} onClick={() => onWhatsApp(order, websiteStatus)} title={getWhatsAppNumber(order.customer.phone) ? 'Review a WhatsApp message for this customer' : 'A valid phone number is required'}><MessageCircle size={13} /> WhatsApp</button>{canAssign && <button className="button button-primary button-small" disabled={busy || loading || !packerId} onClick={() => onAssign(order.id, warehouse, packerId)}>Assign <ArrowRight size={13} /></button>}{!canAssign && websiteStatus === 'processing' && <span className="website-muted">{order.assignedName || '—'}</span>}</div></td>
  </tr>;
}

function getWhatsAppNumber(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : '';
}

function defaultWhatsAppMessage(order, kind) {
  const firstName = String(order.customer?.name || 'there').trim().split(/\s+/)[0] || 'there';
  const itemDetails = order.items.map((item) => `• ${item.name} (${item.sku}) × ${item.quantity} ${item.unit || 'PCS'}`).join('\n');
  if (kind === 'cancelled') return `Hello ${firstName}, we noticed that your website order ${order.orderNumber} for the following item(s) was cancelled:\n${itemDetails}\nAre you still looking for this item? If you need help or would like to place the order again, please reply here. — Saraswati Auto Parts`;
  return `Hello ${firstName}, we received your order ${order.orderNumber}:\n${itemDetails}\nOrder total: ${fmt(order.total)}. We hope everything is in order. If you have any questions, suggestions, or special instructions, please reply here and our team will be happy to help. — Saraswati Auto Parts`;
}

function WhatsAppMessageModal({ order, kind, onClose }) {
  const [message, setMessage] = useState(() => defaultWhatsAppMessage(order, kind));
  const phone = getWhatsAppNumber(order.customer?.phone);
  const href = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : '';
  return <Modal title={`WhatsApp customer · ${order.orderNumber}`} onClose={onClose} wide>
    <div className="whatsapp-compose">
      <div className="whatsapp-customer"><MessageCircle size={17} /><div><strong>{order.customer?.name || 'Website customer'}</strong><span>{order.customer?.phone || 'No phone number provided on the order'}</span></div><span className={`order-status ${kind === 'cancelled' ? 'status-cancelled' : 'status-ready_to_pack'}`}>{kind === 'cancelled' ? 'Cancelled order' : 'Processing order'}</span></div>
      <label className="field"><span>Message draft <small>Edit before opening WhatsApp</small></span><textarea value={message} onChange={(event) => setMessage(event.target.value)} rows={8} /></label>
      <p className="whatsapp-note">This opens WhatsApp with the customer number and your draft. Your team reviews and sends the message in WhatsApp; nothing is sent automatically.</p>
    </div>
    <footer className="modal-actions whatsapp-modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button>{phone && message.trim() ? <a className="button button-primary whatsapp-open-link" href={href} target="_blank" rel="noreferrer" onClick={onClose}><MessageCircle size={15} /> Open WhatsApp</a> : <button type="button" className="button button-primary" disabled><MessageCircle size={15} /> {phone ? 'Write a message' : 'Phone required'}</button>}</footer>
  </Modal>;
}

export default App;
