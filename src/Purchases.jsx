import { useEffect, useState } from 'react';
import { Check, Package, PackagePlus, Search, Truck, Wallet, X } from 'lucide-react';
import './purchases.css';

const warehouses = ['KG', 'SPB', 'BG', 'PB'];
const labels = { pending: 'Awaiting confirmation', received: 'Received in store', direct_sent: 'Sent to customer', rejected: 'Rejected' };
const money = value => '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const methods = { credit: 'Credit / pay later', cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', card: 'Card' };
const initialTerms = { supplier: '', customer: '', customerAddress: '', supplierMethod: 'credit', customerMethod: 'credit', supplierDueDate: '', customerDueDate: '', customerSaleTotal: '' };
const initialForm = user => ({ sku: '', brand: '', name: '', category: 'General', unit: 'PCS', oe: '', gstRate: 18,
  quantity: 1, unitCost: '', ...initialTerms, supplierReference: '', notes: '', warehouse: user?.warehouse || 'KG', delivery: 'store' });
let nextLineKey = 0;
const newLine = () => ({ key: ++nextLineKey, sku: '', brand: '', name: '', category: 'General', unit: 'PCS',
  oe: '', gstRate: 18, quantity: 1, unitCost: '', customerQuantity: 0, customerUnitPrice: '' });

function PaymentTermsFields({ form, change, delivery, itemTotal, multi = false }) {
  return <div className="purchase-terms-grid">
    <label className="field"><span>Supplier / seller party</span><input required maxLength={160} value={form.supplier} onChange={e => change('supplier', e.target.value)} /></label>
    <label className="field"><span>Supplier payment method</span><select value={form.supplierMethod} onChange={e => change('supplierMethod', e.target.value)}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="field"><span>Supplier due date · optional</span><input type="date" value={form.supplierDueDate} onChange={e => change('supplierDueDate', e.target.value)} /></label>
    <label className="field"><span>Customer {delivery === 'direct' || itemTotal > 0 ? '' : '· optional'}</span><input required={delivery === 'direct' || itemTotal > 0 || Boolean(form.customerSaleTotal)} maxLength={160} value={form.customer} onChange={e => change('customer', e.target.value)} /></label>
    <label className="field"><span>Buyer address · optional</span><textarea rows={2} maxLength={500} value={form.customerAddress || ''} onChange={e => change('customerAddress', e.target.value)} placeholder="Billing / delivery address" /></label>
    {multi ? <div className="field"><span>Customer total · incl. GST</span><strong className="purchase-readonly">{money(itemTotal)}</strong></div>
      : <label className="field"><span>Customer sale total (₹, incl. GST) · optional</span><input type="number" min="0.01" step="0.01" value={form.customerSaleTotal} onChange={e => change('customerSaleTotal', e.target.value)} placeholder="Enter total for all units" /></label>}
    <label className="field"><span>Customer payment method</span><select value={form.customerMethod} onChange={e => change('customerMethod', e.target.value)}>{Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="field"><span>Customer due date · optional</span><input type="date" value={form.customerDueDate} onChange={e => change('customerDueDate', e.target.value)} /></label>
  </div>;
}

function PurchaseSection({ icon: Icon, title, description, children }) {
  return <section className="purchase-form-section">
    <div className="purchase-section-heading"><span className="purchase-section-icon"><Icon size={17} /></span>
      <div><h3>{title}</h3><p>{description}</p></div></div>
    {children}
  </section>;
}

function PurchaseForm({ user, api, onSaved, onCancel }) {
  const [form, setForm] = useState(() => ({ ...initialForm(user), items: [newLine()] }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hints, setHints] = useState({});
  const change = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const changeLine = (key, field, value) => {
    setForm(current => ({ ...current, items: current.items.map(line => line.key === key ? { ...line, [field]: value } : line) }));
    if (field === 'sku') setHints(current => ({ ...current, [key]: '' }));
  };
  const lookup = async line => {
    setBusy(true); setError('');
    try {
      const { product } = await api('/purchases/product?sku=' + encodeURIComponent(line.sku));
      if (product) {
        setForm(current => ({ ...current, items: current.items.map(item => item.key === line.key ? {
          ...item, ...product, name: product.name || product.brand + ' ' + product.sku, oe: (product.oe || []).join('; ')
        } : item) }));
      }
      setHints(current => ({ ...current, [line.key]: product ? 'Existing SKU found.' : 'New SKU. Enter product details.' }));
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const submit = async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      await api('/purchases', { method: 'POST', body: JSON.stringify({ ...form, items: form.items.map(({ key: _key, ...line }) => line) }) });
      onSaved();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const field = (key, title, props = {}) => <label className="field"><span>{title}</span><input value={form[key]} onChange={event => change(key, event.target.value)} {...props} /></label>;
  const customerTotal = form.items.reduce((sum, line) => sum + Math.round(Number(line.customerUnitPrice || 0) * 100) * Number(line.customerQuantity || 0), 0) / 100;
  const purchaseTotal = form.items.reduce((sum, line) => sum + Math.round(Number(line.unitCost || 0) * 100) * Number(line.quantity || 0), 0) / 100;
  const allocate = all => setForm(current => ({ ...current, items: current.items.map(line => ({ ...line, customerQuantity: all ? line.quantity : 0 })) }));
  return <form className="purchase-form" onSubmit={submit}>
    <header><div><h2>New purchase entry</h2><p>Buy multiple products from one supplier.</p></div><button className="button button-quiet button-small" type="button" onClick={onCancel}><X size={15} /> Close</button></header>
    <PurchaseSection icon={Package} title="Products" description="Add each SKU and choose how many units are for the buyer.">
      <div className="purchase-allocation-actions">
        <button type="button" className="button button-quiet button-small" onClick={() => allocate(true)}>All to buyer</button>
        <button type="button" className="button button-quiet button-small" onClick={() => allocate(false)}>Clear allocation</button>
      </div>
      {form.items.map((line, index) => {
        const lineField = (key, title, props = {}) => <label className="field"><span>{title}</span><input value={line[key]} onChange={e => changeLine(line.key, key, e.target.value)} {...props} /></label>;
        return <div className="purchase-product-line" key={line.key}>
          <div className="purchase-line-heading"><strong>Product {index + 1}</strong>
            <button type="button" className="button button-quiet button-small" disabled={form.items.length === 1} onClick={() => setForm(current => ({ ...current, items: current.items.filter(item => item.key !== line.key) }))}>Remove</button></div>
          <div className="purchase-form-grid">
            <div className="purchase-sku">{lineField('sku', 'SKU / part number', { required: true, maxLength: 80 })}<button className="button button-quiet" type="button" disabled={busy || !line.sku.trim()} onClick={() => lookup(line)}><Search size={15} /> Find</button></div>
            {lineField('brand', 'Brand', { required: true, maxLength: 100 })}{lineField('name', 'Product name', { required: true, maxLength: 160 })}
            {lineField('category', 'Category', { maxLength: 100 })}{lineField('unit', 'Unit', { required: true, maxLength: 20 })}
            <label className="field"><span>GST rate</span><select value={line.gstRate} onChange={e => changeLine(line.key, 'gstRate', Number(e.target.value))}><option value={5}>5%</option><option value={18}>18%</option></select></label>
            {lineField('oe', 'OE numbers · optional', { maxLength: 1000, placeholder: 'Separate with semicolons' })}
            {lineField('quantity', 'Purchased quantity', { type: 'number', min: 1, max: 100000, step: 1, required: true })}
            {lineField('unitCost', 'Cost per unit · incl. tax (₹)', { type: 'number', min: 0, step: '0.01', required: true })}
          </div>
          <div className="purchase-allocation">
            <div className="purchase-line-heading"><strong>Buyer allocation</strong>
              <div className="purchase-allocation-actions">
                <button type="button" className="button button-quiet button-small" onClick={() => changeLine(line.key, 'customerQuantity', line.quantity)}>All units</button>
                <button type="button" className="button button-quiet button-small" onClick={() => changeLine(line.key, 'customerQuantity', 0)}>None</button>
              </div>
            </div>
            <div className="purchase-form-grid">
              {lineField('customerQuantity', 'Units for buyer', { type: 'number', min: 0, max: line.quantity, step: 1, required: true })}
              {lineField('customerUnitPrice', 'Buyer price per unit · incl. GST (₹)', { type: 'number', min: '0.01', step: '0.01', required: Number(line.customerQuantity) > 0, disabled: !Number(line.customerQuantity) })}
            </div>
            <small>{Math.max(0, Number(line.quantity) - Number(line.customerQuantity))} units for store stock when delivered directly.</small>
          </div>
          {hints[line.key] && <p className="helper-text" role="status">{hints[line.key]}</p>}
        </div>;
      })}
      <button className="button button-quiet" type="button" disabled={form.items.length >= 50} onClick={() => setForm(current => ({ ...current, items: [...current.items, newLine()] }))}><PackagePlus size={16} /> Add product</button>
    </PurchaseSection>
    <PurchaseSection icon={Truck} title="Delivery" description="Choose where the purchased goods go.">
      <div className="purchase-form-grid">
        <label className="field"><span>Warehouse</span><select value={form.warehouse} disabled={user.role !== 'Admin'} onChange={e => change('warehouse', e.target.value)}>{warehouses.map(code => <option key={code}>{code}</option>)}</select></label>
        <label className="field"><span>Delivery route</span><select value={form.delivery} onChange={e => change('delivery', e.target.value)}><option value="store">Receive all at store</option><option value="direct">Send allocated units to buyer</option></select></label>
        {field('supplierReference', 'Supplier invoice / reference · optional', { maxLength: 100 })}
        {field('notes', 'Notes · optional', { maxLength: 1000 })}
      </div>
      <p className="helper-text">{form.delivery === 'direct' ? 'Confirmation records allocated units as sent to the buyer and remaining units as received at the warehouse. This tracks the purchase and buyer balance; record a sales order separately if needed.' : 'Confirmation adds all units to warehouse stock. Record the customer sale through Sell after receipt.'}</p>
    </PurchaseSection>
    <PurchaseSection icon={Wallet} title="Party payments" description="Track supplier and customer balances independently.">
      <PaymentTermsFields form={form} change={change} delivery={form.delivery} multi itemTotal={customerTotal} />
      <p className="helper-text">Payment methods are preferences. Record actual payments after confirmation. Existing catalog prices stay unchanged.</p>
    </PurchaseSection>
    {error && <p className="form-error" role="alert">{error}</p>}
    <footer><div><small>Purchase total</small><strong>{money(purchaseTotal)}</strong></div><div><small>Customer total</small><strong>{money(customerTotal)}</strong></div><button className="button button-primary" disabled={busy}>Submit purchase</button></footer>
  </form>;
}

function PurchasePayments({ entry, api, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [terms, setTerms] = useState(() => ({ ...initialTerms, ...Object.fromEntries(Object.keys(initialTerms).map(key => [key, entry[key] ?? initialTerms[key]])) }));
  const [side, setSide] = useState(''), [amount, setAmount] = useState(''), [method, setMethod] = useState('cash'), [reference, setReference] = useState('');
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const change = (key, value) => setTerms(current => ({ ...current, [key]: value }));
  const save = async (event, isTerms) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      await api('/purchases/' + encodeURIComponent(entry.id) + (isTerms ? '/terms' : '/payments'), {
        method: isTerms ? 'PATCH' : 'POST', body: JSON.stringify(isTerms ? terms : { side, amount: Number(amount), method, reference, requestId }),
      });
      setEditing(false); setSide(''); onChanged();
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const startPayment = (party, balance) => {
    setSide(party); setEditing(false); setAmount(String(balance.duePaise / 100)); setReference(''); setError(''); setRequestId(crypto.randomUUID());
    const preferred = entry[party + 'Method']; setMethod(preferred && preferred !== 'credit' ? preferred : 'cash');
  };
  const confirmed = ['received', 'direct_sent'].includes(entry.status);
  return <details className="purchase-payments"><summary>Payments and balances · Supplier due {money(entry.settlement.supplier.duePaise / 100)} · {entry.settlement.customer.duePaise == null ? 'Customer not tracked' : 'Customer due ' + money(entry.settlement.customer.duePaise / 100)}</summary>
    <div className="purchase-payment-sides">{['supplier', 'customer'].map(party => {
      const balance = entry.settlement[party], payments = entry[party + 'Payments'] || [];
      return <section key={party}><strong>{party === 'supplier' ? 'Supplier payable' : 'Customer receivable'}</strong>
        <small>{entry[party] || 'Party not entered'} · {methods[entry[party + 'Method']] || 'Credit / pay later'}</small>
        {balance.totalPaise == null ? <p>Customer amount not tracked</p> : <>
          <p>Total {money(balance.totalPaise / 100)} · {party === 'supplier' ? 'Paid' : 'Received'} {money(balance.paidPaise / 100)}</p>
          <p><b>Outstanding {money(balance.duePaise / 100)}</b> · {balance.status}</p>
          {entry[party + 'DueDate'] && <small>Due {entry[party + 'DueDate']}</small>}
          {confirmed && balance.duePaise > 0 && entry[party] && <button className="button button-quiet button-small" type="button" onClick={() => startPayment(party, balance)}>{party === 'supplier' ? 'Record supplier payment' : 'Record customer receipt'}</button>}
        </>}
        {payments.map((payment, index) => <small key={payment._id || index}>{money(payment.amountPaise / 100)} · {methods[payment.method] || payment.method} · {new Date(payment.recordedAt).toLocaleDateString('en-IN')}{payment.reference ? ' · ' + payment.reference : ''} · {payment.recordedByName}</small>)}
      </section>;
    })}</div>
    {entry.status !== 'rejected' && <button className="button button-quiet button-small" type="button" onClick={() => { setEditing(!editing); setSide(''); setError(''); }}>Edit payment details</button>}
    {editing && <form className="purchase-review" onSubmit={event => save(event, true)}>
      <PaymentTermsFields form={terms} change={change} delivery={entry.delivery} multi={Boolean(entry.items?.length)} itemTotal={entry.customerSaleTotal || 0} />
      <div className="purchase-actions"><button className="button button-primary button-small" disabled={busy}>Save details</button><button type="button" className="button button-quiet button-small" onClick={() => setEditing(false)}>Cancel</button></div>
    </form>}
    {side && <form className="purchase-review" onSubmit={event => save(event, false)}>
      <strong>{side === 'supplier' ? 'Record money paid to supplier' : 'Record money received from customer'}</strong>
      <label className="field"><span>Amount (₹)</span><input type="number" required min="0.01" step="0.01" max={entry.settlement[side].duePaise / 100} value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field"><span>Payment method</span><select value={method} onChange={e => setMethod(e.target.value)}>{Object.entries(methods).filter(([key]) => key !== 'credit').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="field"><span>Reference · optional</span><input maxLength={200} value={reference} onChange={e => setReference(e.target.value)} /></label>
      <p className="helper-text">Record only money already {side === 'supplier' ? 'paid' : 'received'}. This does not transfer funds.</p>
      <div className="purchase-actions"><button className="button button-primary button-small" disabled={busy}>Record payment</button><button type="button" className="button button-quiet button-small" onClick={() => setSide('')}>Cancel</button></div>
    </form>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </details>;
}

function PurchaseRow({ entry, user, api, onChanged }) {
  const [action, setAction] = useState('');
  const [rack, setRack] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lines = entry.items?.length ? entry.items : null;
  const quantity = lines ? lines.reduce((sum, line) => sum + Number(line.quantity), 0) : entry.quantity;
  const review = async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await api('/purchases/' + encodeURIComponent(entry.id) + '/review', { method: 'POST', body: JSON.stringify({ action, rack, note }) }); onChanged(); }
    catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  return <article className="purchase-row">
    <div><strong>{lines && lines.length > 1 ? lines.length + ' products' : entry.brand + ' ' + entry.sku}</strong><small>{entry.number} · {entry.warehouse}</small><small>{lines && lines.length > 1 ? lines.map(line => line.sku).join(', ') : entry.name}</small></div>
    <div><strong>{quantity} units</strong><small>Supplier total {money(entry.settlement.supplier.totalPaise / 100)}</small></div>
    <div><strong>{entry.delivery === 'store' ? 'Store receipt' : 'Direct delivery'}</strong><small>{entry.customer || 'Store stock'}</small></div>
    <div><span className={'purchase-status ' + entry.status}>{labels[entry.status]}</span><small>{entry.createdByName} · {new Date(entry.createdAt).toLocaleDateString('en-IN')}</small></div>
    <details><summary>Entry details</summary><p>Supplier {entry.supplier || '—'} · Reference {entry.supplierReference || '—'}</p>
      {entry.customerAddress && <p className="purchase-buyer-address">Buyer address · {entry.customerAddress}</p>}
      {lines?.map(line => <p key={line.sku}><b>{line.brand} {line.sku}</b> · Bought {line.quantity} · Buyer {line.customerQuantity || 0} · {money(line.unitCost)} / unit cost{line.customerQuantity > 0 && ' · ' + money(line.customerUnitPrice) + ' / buyer unit'}</p>)}
      {entry.notes && <p>{entry.notes}</p>}{entry.reviewedByName && <p>Reviewed by {entry.reviewedByName} {entry.rack && '· ' + entry.rack} {entry.reviewNote && '· ' + entry.reviewNote}</p>}</details>
    <PurchasePayments entry={entry} api={api} onChanged={onChanged} />
    {entry.status === 'pending' && ['Admin', 'Store Manager'].includes(user.role) && <div className="purchase-actions">
      <button className="button button-primary button-small" onClick={() => setAction('confirm')}><Check size={14} /> {entry.delivery === 'store' ? 'Confirm receipt' : 'Confirm sent'}</button>
      <button className="button button-quiet button-small" onClick={() => setAction('reject')}>Reject</button></div>}
    {action && <form className="purchase-review" onSubmit={review}>
      <p>{action === 'reject' ? 'Reject this purchase entry?' : entry.delivery === 'store' ? 'Confirm the goods have arrived at the store. Stock will increase.' : lines ? 'Confirm allocated units were sent to the buyer and all remaining units arrived at the store.' : 'Confirm the goods were sent to the customer. Store stock will remain unchanged.'}</p>
      {action === 'confirm' && (entry.delivery === 'store' || lines?.some(line => line.quantity > line.customerQuantity)) && <label className="field"><span>Rack · optional</span><input maxLength={120} value={rack} onChange={e => setRack(e.target.value)} placeholder="Leave blank if unassigned" /></label>}
      <label className="field"><span>Review note · optional</span><input maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="purchase-actions"><button className="button button-primary button-small" disabled={busy}>Confirm</button><button type="button" className="button button-quiet button-small" onClick={() => setAction('')}>Cancel</button></div>
    </form>}{error && <p className="form-error" role="alert">{error}</p>}
  </article>;
}

export function PurchasesPage({ user, api }) {
  const [creating, setCreating] = useState(false), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0), [data, setData] = useState({ items: [], pages: 1 });
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    api('/purchases?' + new URLSearchParams({ page: String(page), status })).then(result => { if (active) setData(result); })
      .catch(failure => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, page, status, revision]);
  const refresh = () => setRevision(n => n + 1);
  return <section className="purchases-page"><section className="page-heading"><div><h1>Purchase</h1><p>Track customer-specific purchases and store receipts.</p></div>
    <button className="button button-primary" onClick={() => setCreating(true)}><PackagePlus size={16} /> New purchase</button></section>
    {creating && <PurchaseForm user={user} api={api} onCancel={() => setCreating(false)} onSaved={() => { setCreating(false); setPage(1); setStatus(''); refresh(); }} />}
    <div className="purchase-filter"><label className="field"><span>Status</span><select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="">All entries</option>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><button className="button button-quiet" onClick={refresh}>Refresh</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="helper-text">Loading purchases…</p> : !data.items.length ? <div className="empty-state"><strong>No purchase entries</strong><span>Create a purchase to track a customer-specific part.</span></div>
      : <div className="purchase-list">{data.items.map(entry => <PurchaseRow key={entry.id + '-' + entry.status} entry={entry} user={user} api={api} onChanged={refresh} />)}</div>}
    <footer className="audit-pagination"><span>Page {page} of {data.pages}</span><div><button className="button button-quiet button-small" disabled={page <= 1 || loading} onClick={() => setPage(n => n - 1)}>Previous</button><button className="button button-quiet button-small" disabled={page >= data.pages || loading} onClick={() => setPage(n => n + 1)}>Next</button></div></footer>
  </section>;
}
