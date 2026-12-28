import { useEffect, useState } from 'react';

const profileFields = { legalName: ['Legal / trading name', 160], address: ['Registered address', 500], gstin: ['GSTIN', 15],
  phone: ['Phone', 40], email: ['Email', 200], state: ['State', 80], stateCode: ['State code', 2] };
const profileValues = value => Object.fromEntries(Object.keys(profileFields).map(key => [key, value?.[key] || '']));

export function SystemSettingsPage({ settings, saving, onSave }) {
  const [allowZeroStockSales, setAllowZeroStockSales] = useState(Boolean(settings.allowZeroStockSales));
  const [profile, setProfile] = useState(() => profileValues(settings.invoiceProfile));
  const [error, setError] = useState('');
  useEffect(() => setAllowZeroStockSales(Boolean(settings.allowZeroStockSales)), [settings.allowZeroStockSales]);
  useEffect(() => setProfile(profileValues(settings.invoiceProfile)), [settings.invoiceProfile]);
  const changed = allowZeroStockSales !== Boolean(settings.allowZeroStockSales)
    || JSON.stringify(profile) !== JSON.stringify(profileValues(settings.invoiceProfile));
  const save = async (event) => {
    event.preventDefault(); setError('');
    try { await onSave({ allowZeroStockSales, invoiceProfile: profile }); }
    catch (failure) { setError(failure.message); }
  };
  return <>
    <section className="page-heading"><div><h1>System settings</h1><p>Control shared inventory and sales rules for every warehouse.</p></div></section>
    <form className="system-settings-page" onSubmit={save}>
      <section className="settings-section"><header><div><h2>Sales and stock</h2><p>Rules applied to new orders across the system.</p></div></header>
        <label className="system-setting-row"><span className="system-setting-copy"><strong>Allow selling products with zero stock</strong><small>When enabled, staff can sell more than the available quantity. The shortage is recorded as negative backorder stock at the selected warehouse and restored if the order is cancelled.</small><em className={`setting-status ${allowZeroStockSales ? 'setting-enabled' : 'setting-disabled'}`}>{allowZeroStockSales ? 'Enabled' : 'Disabled'}</em></span><input className="system-setting-checkbox" type="checkbox" checked={allowZeroStockSales} onChange={(event) => setAllowZeroStockSales(event.target.checked)} aria-label="Allow selling products with zero stock" /></label>
      </section>
      <section className="settings-section"><header><div><h2>Invoice business details</h2><p>Shown on printed sales invoices. Enter your actual registered details.</p></div></header>
        <div className="invoice-profile-fields">{Object.entries(profileFields).map(([key, [label, max]]) => <label className="field" key={key}><span>{label}</span>
          <input value={profile[key]} maxLength={max} type={key === 'email' ? 'email' : 'text'}
            onChange={e => setProfile(old => ({ ...old, [key]: key === 'gstin' ? e.target.value.toUpperCase() : e.target.value }))} /></label>)}</div>
      </section>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="settings-save-row"><span>These settings apply across the system.</span><button className="button button-primary" disabled={saving || !changed}>{saving ? 'Saving settings…' : 'Save settings'}</button></footer>
    </form>
    <div className="integration-note"><p>WooCommerce and Razorpay credentials are configured on the server in its ignored <code>.env</code> file. Set the <code>WOOCOMMERCE_*</code> and <code>RAZORPAY_*</code> variables there, then restart the server. Credentials are not stored in MongoDB.</p></div>
  </>;
}
