import { normalizeProductSearchValue } from '../utils/productSearch.js';
import { splitOeNumbers } from '../../shared/oe-numbers.js';

const slugify = value => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const brandAliases = { TRUCKTEC: 'TRUCKTEC AUTOMOTIVE', FEBI: 'FEBI BILSTEIN' };
const catalogBrand = brand => brandAliases[String(brand || '').trim().toUpperCase()] || String(brand || '').trim();
// Inventory category names can differ from Spareto's catalog names.
const categoryAliases = {
  SHOCKER: 'SHOCK ABSORBER',
  SHOCKERS: 'SHOCK ABSORBER',
  'SHOCK ABSORBERS': 'SHOCK ABSORBER',
  'CABIN FILTER': 'FILTER INTERIOR AIR',
  'POLLEN FILTER': 'FILTER INTERIOR AIR',
  'AC FILTER': 'FILTER INTERIOR AIR',
};
const catalogCategory = category => categoryAliases[String(category || '').trim().toUpperCase()] || String(category || '').trim();

export function sparetoProductUrl(product) {
  const brand = slugify(catalogBrand(product.brand));
  const category = slugify(catalogCategory(product.category));
  const sku = slugify(product.sku);
  if (!brand || !category || category === 'general' || !sku || brand.length > 80 || category.length > 80 || sku.length > 100) return null;
  return `https://spareto.com/products/${brand}-${category}/${sku}`;
}

export function extractSparetoImage(html, product, listingUrl) {
  // Validate the listing title itself. Related products elsewhere on the page can contain the same SKU.
  const title = (String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '')
    .replace(/&amp;/gi, '&').replace(/<[^>]+>/g, ' ');
  const sku = normalizeProductSearchValue(product.sku);
  const brand = normalizeProductSearchValue(catalogBrand(product.brand));
  const titleKey = normalizeProductSearchValue(title);
  const skuPattern = sku && new RegExp(`(?<![a-z0-9])${[...sku].join('[^a-z0-9]*')}(?![a-z0-9])`, 'i');
  if (!skuPattern || !brand || !skuPattern.test(title) || !titleKey.includes(brand)) return null;
  const tags = [...String(html).matchAll(/<meta\b[^>]*>/gi)].map(match => match[0]);
  const tag = tags.find(value => /property\s*=\s*['"]og:image['"]/i.test(value));
  const content = tag?.match(/content\s*=\s*['"]([^'"]+)/i)?.[1];
  if (!content) return null;
  try {
    const imageUrl = new URL(content.replace(/&amp;/g, '&'), listingUrl);
    if (imageUrl.protocol !== 'https:' || !/(^|\.)spareto\.com$/i.test(imageUrl.hostname)) return null;
    return { src: imageUrl.toString(), alt: `${product.brand} ${product.sku} product photo`, productUrl: listingUrl, source: 'Spareto' };
  } catch { return null; }
}

export function sparetoListingUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['spareto.com', 'www.spareto.com'].includes(url.hostname)
      || url.port || url.username || url.password || !/^\/products\/[^/]+\/[^/]+\/?$/.test(url.pathname)) return null;
    url.hostname = 'spareto.com';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch { return null; }
}

export function sparetoListingsForSku(html, sku) {
  const wanted = normalizeProductSearchValue(sku);
  if (!wanted) return [];
  const urls = new Set();
  for (const match of String(html).matchAll(/href\s*=\s*["'](\/products\/[^"'?#]+)(?:[?#][^"']*)?["']/gi)) {
    const url = sparetoListingUrl(new URL(match[1], 'https://spareto.com').toString());
    if (url && normalizeProductSearchValue(new URL(url).pathname.split('/').filter(Boolean).at(-1)) === wanted) urls.add(url);
  }
  return [...urls];
}

export async function findSparetoImage(product, fetcher = fetch, searchKey = process.env.LANGSEARCH_API_KEY) {
  const listingUrl = sparetoProductUrl(product);
  if (!product.brand || !product.sku) return null;
  let lastListingRequest = 0;
  let catalogBlocked = false;
  const readListing = async url => {
    try {
      const wait = 1000 - (Date.now() - lastListingRequest);
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      lastListingRequest = Date.now();
      const page = await fetcher(url, { redirect: 'error', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SaraswatiInventory/1.0)', Accept: 'text/html' }, signal: AbortSignal.timeout(10_000) });
      if (page.status === 403 || page.status === 429) catalogBlocked = true;
      if (!page.ok || !/text\/html/i.test(page.headers.get('content-type') || '')) return { image: null, notFound: page.status === 404 };
      return { image: extractSparetoImage((await page.text()).slice(0, 1_000_000), product, url), notFound: false };
    } catch { return { image: null, notFound: false }; }
  };
  if (listingUrl) {
    const { image, notFound } = await readListing(listingUrl);
    if (image) return image;
    if (catalogBlocked) return null;
    // Spareto sometimes disambiguates category slugs with "-1".
    if (notFound) {
      const alternate = listingUrl.replace(/\/([^/]+)\/([^/]+)$/, '/$1-1/$2');
      const result = await readListing(alternate);
      if (result.image) return result.image;
      if (catalogBlocked) return null;
    }
  }
  // OE catalog pages link to actual product URLs, regardless of category spelling.
  // Only follow links with the exact SKU and verify the listing's brand and title.
  const oes = splitOeNumbers(product.oe).map(normalizeProductSearchValue)
    .filter(value => value.length >= 4 && value.length <= 40).slice(0, 2);
  const tried = new Set(listingUrl ? [listingUrl, listingUrl.replace(/\/([^/]+)\/([^/]+)$/, '/$1-1/$2')] : []);
  for (const oe of oes) {
    try {
      const wait = 1000 - (Date.now() - lastListingRequest);
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      lastListingRequest = Date.now();
      const page = await fetcher(`https://spareto.com/oe/${oe}`, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (page.status === 403 || page.status === 429) return null;
      if (!page.ok || !/text\/html/i.test(page.headers.get('content-type') || '')) continue;
      const urls = sparetoListingsForSku((await page.text()).slice(0, 1_000_000), product.sku);
      for (const url of urls.slice(0, 3)) {
        if (tried.has(url)) continue;
        tried.add(url);
        const { image } = await readListing(url);
        if (image) return image;
        if (catalogBlocked) return null;
      }
    } catch { /* Continue with the next available source. */ }
  }
  // Discover the catalog's actual category/brand slug only when the direct URL misses.
  // One search request, no Gemini calls. Never accept a related product's image.
  if (!String(searchKey || '').trim()) return null;
  try {
    const response = await fetcher('https://api.langsearch.com/v1/web-search', {
      method: 'POST', headers: { Authorization: `Bearer ${String(searchKey).trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `${product.sku} ${catalogBrand(product.brand)} Spareto`, count: 5, includeDomains: ['spareto.com'], freshness: 'noLimit' }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const candidates = [...new Set((payload?.data?.webPages?.value || []).map(item => sparetoListingUrl(item.url)).filter(Boolean))]
      .filter(url => url !== listingUrl).slice(0, 2);
    for (const url of candidates) {
      const { image } = await readListing(url);
      if (image) return image;
    }
  } catch { /* Search is optional; the UI can still open Spareto by SKU. */ }
  return null;
}
