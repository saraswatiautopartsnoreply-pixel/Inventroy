import { fitmentColumns } from '../../shared/fitment-csv.js';
import { BoundedCache, createSearchLimiter } from './search-cache.js';

const fields = fitmentColumns.slice(1);
const normalize = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function fitmentQueryTerms(query) {
  return [...new Set(String(query || '').trim().split(/\s+/).map(normalize).filter((term) => term.length >= 2 || /^\d$/.test(term)))].slice(0, 12);
}

// Include joined forms so C209, (C209), and 123.283 / 123283 all match.
export function fitmentTokens(values) {
  const tokens = new Set();
  for (const value of values) {
    const text = String(value || '').toUpperCase();
    const words = text.match(/[A-Z0-9]+/g) || [];
    const joined = words.join('');
    if (joined.length >= 2) tokens.add(joined);
    for (const word of words) if (word.length >= 2 || /^\d$/.test(word)) tokens.add(word);
    for (const part of text.match(/[A-Z0-9]+(?:[./-][A-Z0-9]+)+/g) || []) {
      const token = normalize(part);
      if (token.length >= 2) tokens.add(token);
    }
  }
  return [...tokens];
}

const productValues = (product) => [product.sku, product.brand, product.category, product.name, product.barcode, ...(product.oe || [])];
const tuplesFor = (doc) => Array.isArray(doc.a) ? doc.a : [fields.map((key) => doc[key] || '')];
export const matchesFitmentTerms = (terms, values) => {
  const tokens = fitmentTokens(values);
  return terms.every((term) => tokens.some((token) => token.startsWith(term)));
};
let missingCheck;
export async function hasUnindexed(Fitment) {
  if (!missingCheck || Date.now() - missingCheck.time > 300000) {
    const check = { time: Date.now(), pendingLegacy: true };
    check.promise = Fitment.collection.findOne({ v: { $ne: 2 } }, { projection: { _id: 1 } })
      .then((doc) => { check.pendingLegacy = Boolean(doc); return check.pendingLegacy; });
    missingCheck = check;
  }
  try { return await missingCheck.promise; }
  catch (error) { missingCheck = null; throw error; }
}

let categoryLabels;
export async function isProductCategoryQuery(Product, query) {
  if (!categoryLabels || Date.now() - categoryLabels.time > 300000) {
    categoryLabels = { time: Date.now(), promise: Product.collection.distinct('category', { active: { $ne: false } }).then((values) => new Set(values.map(normalize))) };
  }
  try { return (await categoryLabels.promise).has(normalize(query)); }
  catch (error) { categoryLabels = null; throw error; }
}

let brandLabels;
async function matchingBrands(Fitment, Product, terms) {
  if (!brandLabels || Date.now() - brandLabels.time > 300000) {
    brandLabels = { time: Date.now(), promise: Product.collection.distinct('brand', { active: { $ne: false } }) };
  }
  try {
    const candidates = (await brandLabels.promise).filter((brand) => terms.includes(normalize(brand)));
    const explicit = [];
    for (const brand of candidates) {
      // An OEM name such as BMW can also be a vehicle make. Keep that usage searchable.
      const vehicleTerm = await Fitment.collection.findOne({ t: normalize(brand) }, { projection: { _id: 1 } });
      if (!vehicleTerm) explicit.push(brand);
    }
    return explicit;
  } catch (error) { brandLabels = null; throw error; }
}

// Choose a selective indexed starting point, then check every term against the
// same vehicle application and its actual product. This avoids cross-row matches.
const fitmentSearchCache = new BoundedCache({ maxEntries: 96, maxBytes: 8 * 1024 * 1024 });
const limitFitmentSearch = createSearchLimiter(2, 24);

export function invalidateFitmentSearchCache({ productMetadataChanged = false } = {}) {
  fitmentSearchCache.clear();
  if (productMetadataChanged) {
    categoryLabels = null;
    brandLabels = null;
  }
}

export async function canBatchSkuTerms(Fitment, Product, terms) {
  // Brand recognition is shared with ordinary searches. A term that is itself
  // a brand or category needs the ordinary route's precedence rules.
  const [legacy, brands, categories] = await Promise.all([
    hasUnindexed(Fitment), matchingBrands(Fitment, Product, terms),
    Promise.all(terms.map(term => isProductCategoryQuery(Product, term))),
  ]);
  const excluded = new Set(brands.map(normalize));
  return legacy ? [] : terms.filter((term, i) => !categories[i] && !excluded.has(term));
}

export async function searchFitmentProducts(Fitment, Product, query, version = 'local') {
  const terms = fitmentQueryTerms(query);
  if (!terms.length) return { ids: [], orphanSkus: [], brands: [] };
  const key = JSON.stringify([version, [...terms].sort()]);
  const result = await fitmentSearchCache.getOrLoad(key, 60_000, () =>
    limitFitmentSearch(() => loadFitmentProducts(Fitment, Product, terms)));
  return result.value;
}

async function loadFitmentProducts(Fitment, Product, terms) {
  const [brands, unindexed] = await Promise.all([
    matchingBrands(Fitment, Product, terms), hasUnindexed(Fitment),
  ]);
  const brandSet = new Set(brands);
  // Every match must contain every query term. Start with a specific-looking
  // term and verify all terms below, avoiding count queries on each search.
  const specificity = (term) => /[A-Z]/.test(term) && /[0-9]/.test(term) ? 3 : /[0-9]/.test(term) ? 2 : 1;
  const eligibleAnchors = terms.some(term => term.length >= 2) ? terms.filter(term => term.length >= 2) : terms;
  const ranked = [...eligibleAnchors].sort((a, b) => specificity(b) - specificity(a) || b.length - a.length);
  let anchor = ranked[0];
  const useBrandOnly = brandSet.size > 0 && specificity(anchor) === 1;
  // When a word occurs only in the product index, every result must be
  // linked to a product containing that word. Intersect those products with
  // the make/model candidates before loading vehicle application rows.
  let requiredProductTerm;
  if (!unindexed && terms.some(term => /^\d$/.test(term)) && ranked.length >= 2) {
    const word = ranked.find(term => /^[A-Z]+$/.test(term)) || ranked[0];
    if (!await Fitment.collection.findOne({ t: new RegExp('^' + word) }, { projection: { _id: 1 } })) {
      requiredProductTerm = word;
      anchor = ranked.find(term => term !== word && !['AIR', 'OIL', 'FUEL', 'CABIN', 'FILTER'].includes(term)) || ranked.find(term => term !== word);
    }
  }
  if (!requiredProductTerm && !useBrandOnly && specificity(anchor) === 1 && ranked.length > 1) {
    // Two short indexed probes avoid choosing a very common make or category.
    const probes = await Promise.all(ranked.slice(0, 2).map(async (term) => {
      const pattern = new RegExp('^' + term);
      const [fitments, products] = await Promise.all([
        Fitment.collection.countDocuments({ t: pattern }, { limit: 1001 }),
        Product.collection.countDocuments({ active: { $ne: false }, searchTerms: pattern }, { limit: 1001 }),
      ]);
      return { term, score: fitments + products };
    }));
    anchor = probes.sort((a, b) => a.score - b.score)[0].term;
  }
  if (useBrandOnly) anchor = ranked.find(term => !brands.some(brand => normalize(brand) === term)) || anchor;
  const pattern = new RegExp('^' + anchor);
  const results = new Map();
  const orphans = new Set();
  const productProjection = { sku: 1, brand: 1, category: 1, name: 1, barcode: 1, oe: 1 };
  const fitmentProjection = { sku: 1, a: 1, make: 1, model: 1, year: 1, chassis: 1, kw: 1, hp: 1, ccm: 1 };
  const add = (product, doc) => {
    if (brandSet.size && !brandSet.has(product.brand)) return;
    const id = String(product._id);
    if (results.has(id)) return;
    const tokens = fitmentTokens(productValues(product));
    const missing = terms.filter(term => !tokens.some(token => token.startsWith(term)));
    if (!tuplesFor(doc).some(tuple => !missing.length || matchesFitmentTerms(missing, tuple))) return;
    results.set(String(product._id), product.sku);
  };
  const groupProducts = (products) => {
    const bySku = new Map();
    for (const product of products) {
      if (!bySku.has(product.sku)) bySku.set(product.sku, []);
      bySku.get(product.sku).push(product);
    }
    return bySku;
  };
  const checkProducts = async (cursor, requiredTerm) => {
    let batch = [];
    const flush = async () => {
      const bySku = groupProducts(batch);
      // Products that already cover the anchor can match any application.
      // Other products must have the anchor in the application bucket itself.
      const any = [], constrained = [];
      for (const [sku, products] of bySku) {
        if (unindexed || products.some(p => matchesFitmentTerms([anchor], productValues(p)))) any.push(sku);
        else constrained.push(sku);
      }
      const clauses = [];
      if (any.length) clauses.push({ sku: { $in: any } });
      if (constrained.length) clauses.push({ sku: { $in: constrained }, t: pattern });
      const docs = Fitment.collection.find(clauses.length === 1 ? clauses[0] : { $or: clauses }, { projection: fitmentProjection }).batchSize(1500);
      for await (const doc of docs) for (const product of bySku.get(doc.sku) || []) add(product, doc);
      batch = [];
    };
    for await (const product of cursor) {
      if (requiredTerm && !matchesFitmentTerms([requiredTerm], productValues(product))) continue;
      batch.push(product);
      if (batch.length >= 500) await flush();
    }
    if (batch.length) await flush();
  };
  const scanProducts = async () => {
    // A recognized brand is always indexed in product searchTerms. Restricting
    // to that brand avoids scanning unrelated vehicle applications.
    const productPattern = useBrandOnly ? { $in: brands.map((brand) => new RegExp('^' + normalize(brand))) } : pattern;
    const criteria = { active: { $ne: false }, searchTerms: productPattern, ...(brandSet.size ? { brand: { $in: brands } } : {}) };
    const cursor = Product.collection.find(criteria, { projection: productProjection }).batchSize(1500);
    await checkProducts(cursor);
  };
  const scanFitments = async () => {
    // Legacy rows remain searchable until their token backfill is complete.
    const criteria = unindexed ? { $or: [{ t: pattern }, { v: { $ne: 2 } }] } : { t: pattern };
    const cursor = Fitment.collection.find(criteria, { projection: fitmentProjection }).batchSize(1500);
    let batch = [];
    const flush = async () => {
      const skus = [...new Set(batch.map((doc) => doc.sku))];
      const products = await Product.collection.find({ sku: { $in: skus }, active: { $ne: false } }, { projection: productProjection }).toArray();
      const bySku = groupProducts(products);
      for (const doc of batch) {
        const linked = bySku.get(doc.sku) || [];
        for (const product of linked) add(product, doc);
        if (!brandSet.size && !linked.length && tuplesFor(doc).some((tuple) => matchesFitmentTerms(terms, [doc.sku, ...tuple]))) orphans.add(doc.sku);
      }
      batch = [];
    };
    for await (const doc of cursor) {
      batch.push(doc);
      if (batch.length >= 500) await flush();
    }
    if (batch.length) await flush();
  };
  if (useBrandOnly && !unindexed && terms.length === 2 && brands.every(brand => terms.includes(normalize(brand)))) {
    const otherTerms = terms.filter(term => !brands.some(brand => normalize(brand) === term));
    if (otherTerms.length === 1) {
      const term = otherTerms[0];
      const fitSkus = await Fitment.collection.aggregate([
        { $match: { t: new RegExp('^' + term) } }, { $group: { _id: '$sku' } }, { $limit: 2001 },
      ], { batchSize: 2001 }).toArray();
      if (fitSkus.length <= 2000) {
        const indexed = new Set(fitSkus.map(row => row._id));
        const candidates = Product.collection.find({
          active: { $ne: false }, brand: { $in: brands },
          searchTerms: { $in: brands.map(brand => new RegExp('^' + normalize(brand))) },
        }, { projection: productProjection }).batchSize(1500);
        const needApplication = new Map();
        for await (const product of candidates) {
          if (indexed.has(product.sku)) results.set(String(product._id), product.sku);
          else if (matchesFitmentTerms([term], productValues(product))) {
            if (!needApplication.has(product.sku)) needApplication.set(product.sku, []);
            needApplication.get(product.sku).push(String(product._id));
          }
        }
        const keys = [...needApplication.keys()];
        for (let offset = 0; offset < keys.length; offset += 500) {
          const exists = await Fitment.collection.distinct('sku', { sku: { $in: keys.slice(offset, offset + 500) } });
          for (const sku of exists) for (const id of needApplication.get(sku)) results.set(id, sku);
        }
        return { ids: [...results.keys()], orphanSkus: [], brands };
      }
    }
  }
  if (requiredProductTerm) {
    const skuGroups = await Fitment.collection.aggregate([
      { $match: { t: pattern } }, { $group: { _id: '$sku' } }, { $limit: 2001 },
    ], { batchSize: 2001 }).toArray();
    if (skuGroups.length <= 2000) {
      const cursor = Product.collection.find({
        active: { $ne: false },
        $or: [{ searchTerms: pattern }, { sku: { $in: skuGroups.map(row => row._id) } }],
      }, { projection: productProjection }).batchSize(1500);
      await checkProducts(cursor, requiredProductTerm);
      return { ids: [...results.keys()], orphanSkus: [], brands };
    }
  }
  await Promise.all([scanProducts(), ...(useBrandOnly ? [] : [scanFitments()])]);
  return { ids: [...results.keys()], orphanSkus: [...orphans], brands };
}
