import { useEffect, useState } from 'react';
import { FileText, PackageCheck, ShieldCheck, Wallet } from 'lucide-react';

import { MANAGER_PERMISSIONS, normalizeManagerPermissions } from '../../shared/manager-permissions.js';

const profileFields = { legalName: ['Legal / trading name', 160], address: ['Registered address', 500], gstin: ['GSTIN', 15],
  phone: ['Phone', 40], email: ['Email', 200], state: ['State', 80], stateCode: ['State code', 2] };
const profileValues = value => Object.fromEntries(Object.keys(profileFields).map(key => [key, value?.[key] || '']));

export function SystemSettingsPage({ settings, saving, onSave }) {
  const [permissions, setPermissions] = useState(() => normalizeManagerPermissions(settings.managerPermissions));
  const [allowZeroStockSales, setAllowZeroStockSales] = useState(Boolean(settings.allowZeroStockSales));
  const [profile, setProfile] = useState(() => profileValues(settings.invoiceProfile));
  const [upi, setUpi] = useState(() => ({ upiId: settings.upiPayment?.upiId || '', payeeName: settings.upiPayment?.payeeName || '' }));
  const [paymentTunnelUrl, setPaymentTunnelUrl] = useState(settings.paymentTunnelUrl || '');
  const [useCurrentPaymentOrigin, setUseCurrentPaymentOrigin] = useState(settings.useCurrentPaymentOrigin ?? Boolean(settings.renderPaymentOrigin));
  const [error, setError] = useState('');
  useEffect(() => setPermissions(normalizeManagerPermissions(settings.managerPermissions)), [settings.managerPermissions]);
  useEffect(() => setAllowZeroStockSales(Boolean(settings.allowZeroStockSales)), [settings.allowZeroStockSales]);
  useEffect(() => setProfile(profileValues(settings.invoiceProfile)), [settings.invoiceProfile]);
  useEffect(() => setUpi({ upiId: settings.upiPayment?.upiId || '', payeeName: settings.upiPayment?.payeeName || '' }), [settings.upiPayment]);
  useEffect(() => setPaymentTunnelUrl(settings.paymentTunnelUrl || ''), [settings.paymentTunnelUrl]);
  useEffect(() => setUseCurrentPaymentOrigin(settings.useCurrentPaymentOrigin ?? Boolean(settings.renderPaymentOrigin)), [settings.useCurrentPaymentOrigin, settings.renderPaymentOrigin]);
  const changed = JSON.stringify(permissions) !== JSON.stringify(normalizeManagerPermissions(settings.managerPermissions))
    || allowZeroStockSales !== Boolean(settings.allowZeroStockSales)
    || JSON.stringify(profile) !== JSON.stringify(profileValues(settings.invoiceProfile))
    || upi.upiId !== (settings.upiPayment?.upiId || '') || upi.payeeName !== (settings.upiPayment?.payeeName || '')
    || paymentTunnelUrl !== (settings.paymentTunnelUrl || '')
    || useCurrentPaymentOrigin !== (settings.useCurrentPaymentOrigin ?? Boolean(settings.renderPaymentOrigin));
  const save = async (event) => {
    event.preventDefault(); setError('');
    try { await onSave({ managerPermissions: permissions, allowZeroStockSales, invoiceProfile: profile, upiPayment: upi, useCurrentPaymentOrigin, ...(useCurrentPaymentOrigin ? {} : { paymentTunnelUrl }) }); }
    catch (failure) { setError(failure.message); }
  };
  const reset = () => {
    setPermissions(normalizeManagerPermissions(settings.managerPermissions));
    setAllowZeroStockSales(Boolean(settings.allowZeroStockSales));
    setProfile(profileValues(settings.invoiceProfile));
    setUpi({ upiId: settings.upiPayment?.upiId || '', payeeName: settings.upiPayment?.payeeName || '' });
    setPaymentTunnelUrl(settings.paymentTunnelUrl || '');
    setUseCurrentPaymentOrigin(settings.useCurrentPaymentOrigin ?? Boolean(settings.renderPaymentOrigin));
    setError('');
  };
  return <>
    <section className="page-heading settings-heading"><div><h1>System settings</h1><p>Manage inventory rules, payment links and invoice details.</p></div></section>
    <form className="settings-workspace" onSubmit={save}>
      <section className="config-section"><header><span className="config-icon"><ShieldCheck size={19} /></span><div><h2>Permissions</h2><p>Store Manager access for all managers. Administrators retain full access.</p></div></header>
        <div className="config-content">{MANAGER_PERMISSIONS.map(({ key, label, description }) => <label className="config-toggle" key={key}>
          <span><strong>{label}</strong><small>{description}</small></span><input type="checkbox" checked={permissions[key]} onChange={e => setPermissions(old => ({ ...old, [key]: e.target.checked }))} /></label>)}</div>
      </section>
      <section className="config-section"><header><span className="config-icon"><PackageCheck size={19} /></span><div><h2>Sales and stock</h2><p>Order rules across warehouses</p></div></header>
        <div className="config-content"><label className="config-toggle"><span><strong>Allow zero-stock sales</strong><small>Record shortages as backorders at the selected warehouse.</small></span><input type="checkbox" checked={allowZeroStockSales} onChange={event => setAllowZeroStockSales(event.target.checked)} /></label></div>
      </section>
      <section className="config-section"><header><span className="config-icon"><Wallet size={19} /></span><div><h2>Direct UPI payments</h2><p>Payment requests and QR codes</p></div></header>
        <div className="config-content config-fields">
          <label className="config-field"><span>Business UPI ID</span><input value={upi.upiId} maxLength={320} placeholder="business@bank" onChange={e => setUpi(old => ({ ...old, upiId: e.target.value }))} /></label>
          <label className="config-field"><span>Payee name</span><input value={upi.payeeName} maxLength={100} placeholder="Business name" onChange={e => setUpi(old => ({ ...old, payeeName: e.target.value }))} /></label>
          <label className="config-toggle config-wide"><span><strong>Use current app URL</strong><small>Generate links using the public address used to open the app.</small></span>
            <input type="checkbox" checked={useCurrentPaymentOrigin} onChange={e => setUseCurrentPaymentOrigin(e.target.checked)} /></label>
          {useCurrentPaymentOrigin ? <div className="config-address config-wide"><span>Current app address</span><strong>{window.location.origin}</strong></div> :
            <label className="config-field config-wide"><span>Manual payment tunnel address</span><input value={paymentTunnelUrl} maxLength={200} placeholder="https://your-payment-tunnel.trycloudflare.com" onChange={e => setPaymentTunnelUrl(e.target.value)} />
              <small>Enter a separate Cloudflare payment address or leave blank for the server configuration.</small></label>}
        </div>
      </section>
      <section className="config-section"><header><span className="config-icon"><FileText size={19} /></span><div><h2>Invoice business details</h2><p>Printed on sales invoices</p></div></header>
        <div className="config-content config-fields">{Object.entries(profileFields).map(([key, [label, max]]) => <label className={`config-field ${key === 'address' ? 'config-wide' : ''}`} key={key}><span>{label}</span>
          <input value={profile[key]} maxLength={max} type={key === 'email' ? 'email' : 'text'}
            onChange={e => setProfile(old => ({ ...old, [key]: key === 'gstin' ? e.target.value.toUpperCase() : e.target.value }))} /></label>)}</div>
      </section>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="config-footer"><span role="status">{changed ? 'Unsaved changes' : 'Settings up to date'}</span><div><button type="button" className="button button-quiet" disabled={saving || !changed} onClick={reset}>Discard changes</button><button className="button button-primary" disabled={saving || !changed}>{saving ? 'Saving…' : 'Save settings'}</button></div></footer>
    </form>
    <details className="config-help"><summary>Integration credentials</summary><p>WooCommerce and Razorpay credentials are configured on the server in its ignored <code>.env</code> file. Set the <code>WOOCOMMERCE_*</code> and <code>RAZORPAY_*</code> variables there, then restart the server.</p></details>
  </>;
}
