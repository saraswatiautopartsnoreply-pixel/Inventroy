import { LocalFitment } from '../models/LocalFitment.js';
import { canBatchSkuTerms } from './fitment-search.js';

// Return undefined for terms that need the full vehicle or legacy search.
export function createSkuBatcher(Product, limit) {
  let pending = [];
  let timer;
  function flush() {
    clearTimeout(timer);
    const group = pending;
    pending = [];
    if (group.length === 1) {
      group[0].resolve(undefined);
      return;
    }
    limit(() => lookup(Product, group.map(entry => entry.term)))
      .then(results => group.forEach(entry => entry.resolve(results.get(entry.term))))
      .catch(error => group.forEach(entry => entry.reject(error)));
  }
  return term => new Promise((resolve, reject) => {
    pending.push({ term, resolve, reject });
    if (pending.length === 1) timer = setTimeout(flush, 8);
    if (pending.length >= 25) flush();
  });
}

async function lookup(Product, terms) {
  const result = new Map();
  const eligible = await canBatchSkuTerms(LocalFitment, Product, [...new Set(terms)]);
  if (!eligible.length) return result;
  const clauses = (field, keys) => keys.map(key => ({ [field]: new RegExp('^' + key) }));
  const fits = await LocalFitment.collection.find({ $or: clauses('t', eligible) }, { projection: { sku: 1, t: 1 } }).limit(251).toArray();
  if (fits.length > 250) return result;
  const linked = new Map();
  for (const key of eligible) {
    const matches = fits.filter(doc => doc.t.some(token => token.startsWith(key)));
    // A token appearing only in vehicle details requires row-level verification.
    if (matches.every(doc => doc.sku.toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith(key))) {
      linked.set(key, new Set(matches.map(doc => doc.sku)));
    }
  }
  if (!linked.size) return result;
  const filters = clauses('searchTerms', [...linked.keys()]);
  const skus = [...new Set([...linked.values()].flatMap(set => [...set]))];
  if (skus.length) filters.push({ sku: { $in: skus } });
  const products = await Product.collection.find({ active: { $ne: false }, $or: filters },
    { projection: { __v: 0 } }).limit(251).toArray();
  if (products.length > 250) return result;
  products.sort((a,b) => Buffer.compare(Buffer.from(a.sku), Buffer.from(b.sku)) || String(a._id).localeCompare(String(b._id)));
  for (const [key, skus] of linked) {
    const rows = products.filter(p => skus.has(p.sku) || p.searchTerms?.some(token => token.startsWith(key)));
    if (rows.length) result.set(key, rows);
  }
  return result;
}
