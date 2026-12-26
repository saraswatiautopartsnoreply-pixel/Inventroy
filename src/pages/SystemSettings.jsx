import { useEffect, useState } from 'react';

export function SystemSettingsPage({ settings, saving, onSave }) {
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
