import { normalizeManagerPermissions } from '../../shared/manager-permissions.js';

export function createSettingsServices(dependencies, state, services) {
  const { SystemSetting } = dependencies;

  async function loadSystemSettings() {
    if (state.dataSource !== 'mongodb') return { ...state.demoSystemSettings, managerPermissions: normalizeManagerPermissions(state.demoSystemSettings?.managerPermissions) };
    try {
      const settings = await SystemSetting.findOneAndUpdate(
        { key: 'global' },
        { $setOnInsert: { allowZeroStockSales: true } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      ).lean();
      return { managerPermissions: normalizeManagerPermissions(settings.managerPermissions), allowZeroStockSales: settings.allowZeroStockSales !== false, invoiceProfile: settings.invoiceProfile || {}, upiPayment: settings.upiPayment || {}, paymentTunnelUrl: settings.paymentTunnelUrl || '', useCurrentPaymentOrigin: settings.useCurrentPaymentOrigin };
    } catch (error) {
      if (error.code === 11000) {
        const settings = await SystemSetting.findOne({ key: 'global' }).lean();
        if (settings) return { managerPermissions: normalizeManagerPermissions(settings.managerPermissions), allowZeroStockSales: settings.allowZeroStockSales !== false, invoiceProfile: settings.invoiceProfile || {}, upiPayment: settings.upiPayment || {}, paymentTunnelUrl: settings.paymentTunnelUrl || '', useCurrentPaymentOrigin: settings.useCurrentPaymentOrigin };
      }
      throw error;
    }
  }
  function getIntegrationConfig() {
    return {
      wooCommerce: {
        url: String(process.env.WOOCOMMERCE_URL || '').trim().replace(/\/$/, ''),
        consumerKey: process.env.WOOCOMMERCE_CONSUMER_KEY || '',
        consumerSecret: process.env.WOOCOMMERCE_CONSUMER_SECRET || '',
        defaultWarehouse: process.env.WOOCOMMERCE_DEFAULT_WAREHOUSE || 'KG',
        defaultRack: process.env.WOOCOMMERCE_DEFAULT_RACK || 'G-1A',
      },
      razorpay: {
        keyId: process.env.RAZORPAY_KEY_ID || '',
        keySecret: process.env.RAZORPAY_KEY_SECRET || '',
        webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
      },
    };
  }
  function publicIntegrationSettings(config) {
    return {
      wooCommerce: { configured: Boolean(config.wooCommerce.url && config.wooCommerce.consumerKey && config.wooCommerce.consumerSecret), url: config.wooCommerce.url, defaultWarehouse: config.wooCommerce.defaultWarehouse, defaultRack: config.wooCommerce.defaultRack },
      razorpay: { configured: Boolean(config.razorpay.keyId && config.razorpay.keySecret), webhookConfigured: Boolean(config.razorpay.webhookSecret), mode: config.razorpay.keyId.startsWith('rzp_live_') ? 'live' : 'test' },
    };
  }

  return { loadSystemSettings, getIntegrationConfig, publicIntegrationSettings };
}
