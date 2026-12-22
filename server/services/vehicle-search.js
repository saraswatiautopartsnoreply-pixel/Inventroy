import { fitmentTokens, hasUnindexed } from './fitment-search.js';
import { BoundedCache } from './search-cache.js';
export const vehicleFields = ['make', 'model', 'year', 'engine', 'chassis'];
const normalize = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = value => String(value || '').split(/\s+/).map(normalize).filter(Boolean);
const cache = new BoundedCache({ maxEntries: 64, maxBytes: 4 * 1024 * 1024 });
export function matchesVehicle(row, filters) {
  for (const field of ['make', 'model', 'chassis']) {
    const tokens = fitmentTokens([row[field]]);
    if (!words(filters[field]).every(term => tokens.some(token => token.startsWith(term)))) return false;
  }
  if (filters.year) {
    const years = String(row.year || '').match(/(?:19|20)\d{2}/g)?.map(Number) || [];
    const year = Number(filters.year);
    if (!years.length || year < years[0] || year > years[years.length - 1]) return false;
  }
  if (filters.engine) {
    const match = filters.engine.match(/^(\d+(?:\.\d+)?)\s*(hp|kw|ccm|cc)?$/i);
    if (!match) return false;
    const unit = match[2]?.toLowerCase();
    const fields = unit ? [unit === 'cc' ? 'ccm' : unit] : ['ccm', 'hp', 'kw'];
    if (!fields.some(field => String(row[field] || '').trim() && Number(row[field]) === Number(match[1]))) return false;
  }
  return true;
}
export async function findVehicleSkus(Fitment, filters, version) {
  const key = JSON.stringify([version, filters]);
  const result = await cache.getOrLoad(key, 60000, async () => {
    // Use the existing token index, then verify fields on the same application.
    const anchorField = ['chassis', 'make', 'model'].find(field => words(filters[field]).length);
    const anchor = anchorField && words(filters[anchorField])[0];
    const criteria = anchor ? { t: new RegExp('^' + anchor) } : {};
    const query = anchor && await hasUnindexed(Fitment) ? { $or: [criteria, { v: { $ne: 2 } }] } : criteria;
    const cursor = Fitment.collection.find(query, { projection: { sku: 1, a: 1, make: 1, model: 1, year: 1, chassis: 1, kw: 1, hp: 1, ccm: 1 } }).batchSize(500);
    const skus = new Set();
    const fields = ['make', 'model', 'year', 'chassis', 'kw', 'hp', 'ccm'];
    for await (const doc of cursor) {
      const rows = Array.isArray(doc.a) ? doc.a.map(tuple => Object.fromEntries(fields.map((field, i) => [field, tuple[i]]))) : [doc];
      if (rows.some(row => matchesVehicle(row, filters))) skus.add(doc.sku);
    }
    return [...skus];
  });
  return result.value;
}
