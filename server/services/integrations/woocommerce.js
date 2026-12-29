export function createWooCommerceServices(dependencies, state, services) {
  const { path } = dependencies;
  const normalizeSearchValue = (...args) => services.normalizeSearchValue(...args);
  const getIntegrationConfig = (...args) => services.getIntegrationConfig(...args);

  async function getWooConfig() {
    const { wooCommerce: config } = await getIntegrationConfig();
    const { url, consumerKey, consumerSecret } = config;
    if (!url || !consumerKey || !consumerSecret) throw Object.assign(new Error('WooCommerce URL and REST API credentials are not configured.'), { status: 503 });
    return { url, authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64')}` };
  }
  async function wooRequest(path, options = {}) {
    const config = await getWooConfig();
    const response = await fetch(`${config.url}/wp-json/wc/v3/${path}`, {
      ...options, signal: AbortSignal.timeout(20_000),
      headers: { Authorization: config.authorization, Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(`WooCommerce returned ${response.status}: ${result?.message || 'Check the store URL and API key permissions.'}`), { status: 502 });
    return result;
  }
  async function findWooProductImage(product) {
    try {
      const items = product.wooCommerceId
        ? [await wooRequest(`products/${encodeURIComponent(product.wooCommerceId)}`)]
        : await wooRequest(`products?${new URLSearchParams({ sku: product.sku })}`);
      const normalizedSku = normalizeSearchValue(product.sku);
      const matched = items.find((item) => product.wooCommerceId
        ? Number(item.id) === Number(product.wooCommerceId)
        : normalizeSearchValue(item.sku) === normalizedSku);
      const image = matched?.images?.[0];
      return image?.src ? { src: String(image.src), alt: String(image.alt || matched.name || `${product.brand} ${product.sku}`), productUrl: String(matched.permalink || ''), source: 'WooCommerce' } : null;
    } catch { return null; }
  }
  function wcMeta(product, key) { return product.meta_data?.find((entry) => [key, `_${key}`].includes(entry.key))?.value; }
  function wooYmmDetails(product) {
    const relevant = /(year|make|model|ymm|fitment|vehicle|engine|trim)/i;
    const displayValue = (value) => {
      if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join(', ');
      if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${displayValue(item)}`).filter((item) => !item.endsWith(': ')).join(' · ');
      return String(value ?? '').trim();
    };
    const details = [];
    for (const attribute of product.attributes || []) {
      if (relevant.test(attribute.name || '')) {
        const value = displayValue(attribute.options || []);
        if (value) details.push(`${attribute.name}: ${value}`);
      }
    }
    for (const entry of product.meta_data || []) {
      if (relevant.test(entry.key || '')) {
        const value = displayValue(entry.value);
        if (value) details.push(`${String(entry.key).replace(/^_+/, '').replaceAll('_', ' ')}: ${value}`);
      }
    }
    return [...new Set(details)].slice(0, 8).map((value) => value.slice(0, 320));
  }
  function normalizeWooCatalogProduct(item) {
    return { id: item.id, name: item.name, sku: item.sku || '', regularPrice: Number(item.regular_price || 0), salePrice: Number(item.sale_price || 0), status: item.status, stockStatus: item.stock_status, stockQuantity: item.stock_quantity, manageStock: item.manage_stock, permalink: item.permalink || '', image: item.images?.[0] ? { src: item.images[0].src, alt: item.images[0].alt || item.name } : null, ymmDetails: wooYmmDetails(item) };
  }
  async function wooYmmRequest(path) {
    const { url } = await getWooConfig();
    let response;
    try {
      response = await fetch(`${url}/wp-json/saraswati/v1/ymm/${path}`, { signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json' } });
    } catch {
      throw Object.assign(new Error('The store vehicle connector could not be reached. Check the store connection and try again.'), { status: 502 });
    }
    const result = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(response.status === 404 ? 'The YMM data connector is not installed on WordPress yet. Install wordpress/saraswati-ymm-rest.php, then try again.' : `WordPress YMM lookup returned ${response.status}: ${result?.message || 'Check the YMM data connector.'}`), { status: 502 });
    if (!result || typeof result !== 'object') throw Object.assign(new Error('The store vehicle connector returned an invalid response.'), { status: 502 });
    return result;
  }

  return { getWooConfig, wooRequest, findWooProductImage, wcMeta, wooYmmDetails, normalizeWooCatalogProduct, wooYmmRequest };
}
