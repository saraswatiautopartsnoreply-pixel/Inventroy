import { useRef, useState } from 'react';
import { Box, Printer } from 'lucide-react';
import { useInvoiceProfile } from './InvoiceProfileContext.jsx';
import { InvoicePrintOptions } from './InvoicePrintOptions.jsx';
import './invoice-document.css';

const fmt = value => {
  const amount = Number(value || 0);
  return (amount < 0 ? '−' : '') + '₹' + Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const invoiceDate = value => value && !Number.isNaN(+new Date(value))
  ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export function InvoiceDocument({ title, number, date, metadata = [], recipientLabel, recipient, recipientDetails = [],
  items, totals, grandLabel, grandTotal, payment, notes, ledgerContext, onClose, actions, loadCompactItems, archiveDocument, hideGst = false, printLabel = 'Print / save PDF' }) {
  const profile = useInvoiceProfile(), ref = useRef(null);
  const [printOptions, setPrintOptions] = useState(false);
  return <>
    <article className="invoice-document" ref={ref}>
      <header className="id-header">
        <div className="id-seller"><div className="id-brand"><span className="id-logo"><Box size={23} /></span><strong>{profile.legalName || 'Saraswati Inventory System'}</strong></div>
          {profile.address && <p>{profile.address}</p>}
          {[profile.state && `State: ${profile.state}${profile.stateCode ? ' (' + profile.stateCode + ')' : ''}`, profile.gstin && `GSTIN: ${profile.gstin}`,
            profile.phone && `Phone: ${profile.phone}`, profile.email].filter(Boolean).map(value => <p key={value}>{value}</p>)}
        </div>
        <div className="id-title"><span>{title}</span><strong>{number || '—'}</strong><small>Issued {invoiceDate(date)}</small></div>
      </header>
      <section className="id-parties">
        <div className="id-party"><h3>{recipientLabel}</h3><strong>{recipient || 'Not recorded'}</strong>
          {recipientDetails.filter(Boolean).map(value => <p key={value}>{value}</p>)}</div>
        <div className="id-meta"><h3>Document details</h3><dl>{metadata.filter(item => item.value).map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl></div>
      </section>
      {ledgerContext && <div className="id-ledger"><strong>{ledgerContext.label} · {fmt(ledgerContext.amount)}</strong>
        <span>{[ledgerContext.reference, invoiceDate(ledgerContext.date), ledgerContext.method?.replaceAll('_', ' ')].filter(Boolean).join(' · ')}</span></div>}
      <div className="id-table-wrap"><table className="id-lines"><thead><tr><th scope="col">#</th><th scope="col">Item description</th><th scope="col">Qty</th><th scope="col">Unit price</th>{!hideGst && <th scope="col">GST</th>}<th scope="col">Amount</th></tr></thead>
        <tbody>{items.map((item, i) => <tr key={item.key || i}><td>{i + 1}</td><td><strong>{item.name || item.sku || 'Item'}</strong>
          {item.detail && <small>{item.detail}</small>}</td><td>{item.quantity} {item.unit || 'PCS'}</td><td>{fmt(item.unitPrice)}</td>
          {!hideGst && <td>{item.noGst || item.gstRate == null ? '—' : item.gstRate + '%' + (item.gstIncluded ? ' incl.' : ' added')}</td>}<td>{fmt(item.lineTotal)}</td></tr>)}</tbody></table></div>
      <div className="id-summary"><div className="id-summary-box">
        {totals.map(item => <div key={item.label}><span>{item.label}</span><b>{fmt(item.value)}</b></div>)}
        <div className="id-grand"><strong>{grandLabel}</strong><strong>{fmt(grandTotal)}</strong></div>
        {payment?.map(item => <div key={item.label} className={item.emphasis ? 'id-due' : ''}><span>{item.label}</span><b>{fmt(item.value)}</b></div>)}
      </div></div>
      <footer className="id-footer"><div>{notes && <p>{notes}</p>}<p>Thank you for your business.</p></div><div className="id-signature">Authorized signatory</div></footer>
    </article>
    <div className="id-actions"><span>{!profile.legalName && title === 'Sales invoice' ? 'Add seller details in System settings before issuing invoices.' : 'Print or save as PDF.'}</span>
      {actions}<button type="button" className="button button-quiet" onClick={onClose}>Close</button>
      <button type="button" className="button button-primary" onClick={() => setPrintOptions(true)}><Printer size={15} /> {printLabel}</button></div>
    {printOptions && <InvoicePrintOptions element={ref.current} items={items} loadCompactItems={loadCompactItems} archiveDocument={archiveDocument} onClose={() => setPrintOptions(false)} />}
  </>;
}
