import { findVehicleSkus, vehicleFields } from '../services/vehicle-search.js';
import { createSkuBatcher } from '../services/sku-batch.js';
import { LocalFitment } from '../models/LocalFitment.js';
import { isProductCategoryQuery, searchFitmentProducts } from '../services/fitment-search.js';

import { createSearchLimiter } from '../services/search-cache.js';

// Only cache misses take a slot. Bound complete searches, including the fallback.
const runInventorySearch = createSearchLimiter(3, 50);

async function readSearchPage(Product, criteria, page, pageSize) {
  const offset = (page - 1) * pageSize;
  const rows = await Product.find(criteria).select('-__v -searchTerms').sort({ sku: 1, _id: 1 })
    .skip(offset).limit(pageSize + 1).lean();
  if (rows.length <= pageSize && (rows.length || page === 1)) {
    return [rows, offset + rows.length];
  }
  return [rows.slice(0, pageSize), await Product.countDocuments(criteria)];
}

export function registerInventoryRoutes(context) {
  const {
    Product,
    Rack,
    addInventoryFilters,
    app,
    cacheTtlSeconds,
    cachedJson,
    createHash,
    demoMatchesInventoryFilters,
    escapeRegex,
    flexibleSearchRegex,
    getProductCacheVersion,
    mongoose,
    normalizeProduct,
    normalizeSearchValue,
    productQueryCacheSeconds,
    productSearchQueryTerms,
    recordPartSearchEvent,
    requireAuth,
    requireManager,
    requireInquiry
  } = context;

  const batchSku = createSkuBatcher(Product, runInventorySearch);

  app.get('/api/products', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const page = Math.max(1, Math.floor(Number(_request.query.page) || 1));
      const limit = Math.min(25, Math.max(1, Math.floor(Number(_request.query.limit) || 25)));
      const warehouse = String(_request.query.warehouse || 'all').toUpperCase();
      const category = String(_request.query.category || 'all').trim().slice(0, 100).toUpperCase();
      const carType = String(_request.query.carType || 'all').trim().toUpperCase();
      const stock = String(_request.query.stock || 'all').toUpperCase();
      if (!['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(warehouse) || !['ALL', 'IN', 'LOW', 'OUT'].includes(stock) || !['ALL', 'DIESEL', 'PETROL', 'EV'].includes(carType)) return response.status(400).json({ error: 'Invalid inventory filter.' });
      const version = await getProductCacheVersion();
      const filterDigest = createHash('sha256').update(`${warehouse}|${category}|${carType}|${stock}`).digest('hex').slice(0, 16);
      const key = `stockroom:catalog:v2:${version}:${filterDigest}:page:${page}:limit:${limit}`;
      const result = await cachedJson(key, productQueryCacheSeconds, async () => {
        const filters = { warehouse, category, carType, stock };
        if (context.dataSource !== 'mongodb') {
          const active = context.demoProductStore.filter((product) => product.active !== false && demoMatchesInventoryFilters(product, filters));
          const items = active.toSorted((a, b) => a.sku.localeCompare(b.sku)).slice((page - 1) * limit, page * limit);
          return { items, total: active.length, page, pageSize: limit };
        }
        const criteria = addInventoryFilters({ active: { $ne: false } }, filters);
        const [items, total] = await Promise.all([
          Product.find(criteria).select('-__v').sort({ sku: 1 }).skip((page - 1) * limit).limit(limit).lean(),
          Product.countDocuments(criteria),
        ]);
        return { items: items.map(normalizeProduct), total, page, pageSize: limit };
      });
      response.set('Cache-Control', 'private, no-store');
      return response.json(result.value);
    }
    catch (error) { next(error); }
  });
  
  app.get('/api/products/categories', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const version = await getProductCacheVersion();
      const result = await cachedJson(`stockroom:catalog-categories:v1:${version}`, 300, async () => {
        const categories = context.dataSource === 'mongodb'
          ? await Product.distinct('category', { active: { $ne: false }, category: { $type: 'string', $ne: '' } })
          : context.demoProductStore.filter((product) => product.active !== false).map((product) => product.category);
        return { items: [...new Set(categories.map((value) => String(value || '').trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right)) };
      });
      return response.json(result.value);
    } catch (error) { return next(error); }
  });
  
  app.get('/api/products/summary', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const version = await getProductCacheVersion();
      const result = await cachedJson(`stockroom:catalog-summary:v2:${version}`, 30, async () => {
        if (context.dataSource !== 'mongodb') {
          const products = context.demoProductStore.filter((product) => product.active !== false);
          const available = (product, warehouse) => (product.locations || []).filter((location) => !warehouse || location.warehouse === warehouse).reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
          const codes = ['KG', 'SPB', 'BG', 'PB'];
          return { totalSkus: products.length, totalUnits: products.reduce((sum, product) => sum + available(product), 0), lowStock: products.filter((product) => available(product) <= Number(product.reorderPoint ?? 5)).length, warehouses: Object.fromEntries(codes.map((code) => [code, products.reduce((sum, product) => sum + available(product, code), 0)])), warehouseLowStock: Object.fromEntries(codes.map((code) => [code, products.filter((product) => product.locations?.some((location) => location.warehouse === code) && available(product, code) <= Number(product.reorderPoint ?? 5)).length])) };
        }
        const [summary] = await Product.aggregate([
        { $match: { active: { $ne: false } } },
        { $unwind: { path: '$locations', preserveNullAndEmptyArrays: true } },
        { $set: { locationAvailable: { $subtract: [{ $ifNull: ['$locations.qty', 0] }, { $ifNull: ['$locations.reserved', 0] }] } } },
        { $group: {
          _id: '$_id', reorderPoint: { $first: { $ifNull: ['$reorderPoint', 5] } },
          available: { $sum: '$locationAvailable' },
          KG: { $sum: { $cond: [{ $eq: ['$locations.warehouse', 'KG'] }, '$locationAvailable', 0] } },
          SPB: { $sum: { $cond: [{ $eq: ['$locations.warehouse', 'SPB'] }, '$locationAvailable', 0] } },
          BG: { $sum: { $cond: [{ $eq: ['$locations.warehouse', 'BG'] }, '$locationAvailable', 0] } },
          PB: { $sum: { $cond: [{ $eq: ['$locations.warehouse', 'PB'] }, '$locationAvailable', 0] } },
          ...Object.fromEntries(['KG', 'SPB', 'BG', 'PB'].map(code => [code + 'Present', { $max: { $cond: [{ $eq: ['$locations.warehouse', code] }, 1, 0] } }])),
        } },
        { $group: {
          _id: null, totalSkus: { $sum: 1 }, totalUnits: { $sum: '$available' },
          lowStock: { $sum: { $cond: [{ $lte: ['$available', '$reorderPoint'] }, 1, 0] } },
          kgUnits: { $sum: '$KG' }, spbUnits: { $sum: '$SPB' }, bgUnits: { $sum: '$BG' }, pbUnits: { $sum: '$PB' },
          ...Object.fromEntries(['KG', 'SPB', 'BG', 'PB'].map(code => [code + 'Low', { $sum: { $cond: [{ $and: [{ $eq: ['$' + code + 'Present', 1] }, { $lte: ['$' + code, '$reorderPoint'] }] }, 1, 0] } }])),
        } },
        { $project: { _id: 0, totalSkus: 1, totalUnits: 1, lowStock: 1, warehouses: { KG: '$kgUnits', SPB: '$spbUnits', BG: '$bgUnits', PB: '$pbUnits' }, warehouseLowStock: { KG: '$KGLow', SPB: '$SPBLow', BG: '$BGLow', PB: '$PBLow' } } },
        ]);
        return summary || { totalSkus: 0, totalUnits: 0, lowStock: 0, warehouses: { KG: 0, SPB: 0, BG: 0, PB: 0 }, warehouseLowStock: { KG: 0, SPB: 0, BG: 0, PB: 0 } };
      });
      return response.json(result.value);
    } catch (error) { return next(error); }
  });

  app.get('/api/products/overview-reorder', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const warehouse = String(request.query.warehouse || 'ALL').toUpperCase();
      if (!['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Unknown warehouse.' });
      const filters = { warehouse, category: 'ALL', carType: 'ALL' };
      const version = await getProductCacheVersion();
      const result = await cachedJson(`stockroom:overview-reorder:v1:${version}:${warehouse}`, 30, async () => {
        if (context.dataSource !== 'mongodb') {
          const items = context.demoProductStore.filter(product => product.active !== false &&
            (demoMatchesInventoryFilters(product, { ...filters, stock: 'OUT' }) || demoMatchesInventoryFilters(product, { ...filters, stock: 'LOW' })))
            .sort((a, b) => a.sku.localeCompare(b.sku)).slice(0, 4);
          return { items };
        }
        const criteria = { active: { $ne: false }, $or: ['OUT', 'LOW'].map(stock => addInventoryFilters({}, { ...filters, stock })) };
        const items = await Product.find(criteria).select('-__v -searchTerms').sort({ sku: 1, _id: 1 }).limit(4).lean();
        return { items: items.map(normalizeProduct) };
      });
      return response.json(result.value);
    } catch (error) { return next(error); }
  });
  
  app.get('/api/racks', requireAuth, requireInquiry, async (_request, response, next) => {
    try {
      const result = await cachedJson('stockroom:racks:v1', 300, async () => {
        const items = context.dataSource === 'mongodb' ? await Rack.find().sort({ warehouse: 1, rack: 1 }).lean() : context.demoRackStore;
        return { items: items.map((item) => ({ warehouse: item.warehouse, rack: item.rack })) };
      });
      return response.json(result.value);
    } catch (error) { return next(error); }
  });
  
  app.post('/api/racks', requireAuth, requireManager, async (request, response, next) => {
    try {
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      const rack = String(request.body.rack || '').trim().toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse) || !/^G-\d+[A-E]$/.test(rack)) return response.status(400).json({ error: 'Choose a warehouse and use a rack label such as G-160A.' });
      if (request.user.role !== 'Admin' && warehouse !== request.user.warehouse) return response.status(403).json({ error: 'Store managers can add racks only to their assigned warehouse.' });
      if (context.dataSource === 'mongodb') await Rack.create({ warehouse, rack });
      else {
        if (context.demoRackStore.some((item) => item.warehouse === warehouse && item.rack === rack)) return response.status(409).json({ error: 'That rack already exists in this warehouse.' });
        context.demoRackStore.push({ warehouse, rack });
      }
      if (context.redisClient?.isReady) await context.redisClient.del('stockroom:racks:v1').catch(() => {});
      return response.status(201).json({ warehouse, rack });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/products/search', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const query = String(request.query.q || '').trim().slice(0, 100);
      const vehicle = Object.fromEntries(vehicleFields.map(field => [field, String(request.query['vehicle_' + field] || '').trim().slice(0, 100)]));
      const hasVehicle = Object.values(vehicle).some(Boolean);
      const productOnly = request.query.mode === 'product' || hasVehicle;
      if (vehicle.year && !/^(19|20)\d{2}$/.test(vehicle.year)) return response.status(400).json({ error: 'Enter a four-digit vehicle year.' });
      if (vehicle.engine && !/^\d+(?:\.\d+)?\s*(hp|kw|ccm|cc)?$/i.test(vehicle.engine)) return response.status(400).json({ error: 'Enter engine capacity in cc, or power in HP or kW.' });
      if (hasVehicle && !['make', 'model', 'chassis'].some(field => /[a-z0-9]/i.test(vehicle[field]))) return response.status(400).json({ error: 'Add a make, model or chassis code to narrow the vehicle search.' });
      const warehouse = String(request.query.warehouse || 'all').toUpperCase();
      const category = String(request.query.category || 'all').trim().slice(0, 100).toUpperCase();
      const carType = String(request.query.carType || 'all').trim().toUpperCase();
      const stock = String(request.query.stock || 'all').toUpperCase();
      if (!['ALL', 'KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Unknown warehouse.' });
      if (!['ALL', 'IN', 'LOW', 'OUT'].includes(stock)) return response.status(400).json({ error: 'Unknown stock filter.' });
      if (!['ALL', 'DIESEL', 'PETROL', 'EV'].includes(carType)) return response.status(400).json({ error: 'Unknown car type filter.' });
      if (query.length < 2 && !hasVehicle) return response.json({ items: [], total: 0, query, warehouse: warehouse.toLowerCase(), source: context.dataSource });
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1)); const pageSize = 25;
      const cacheQuery = query.toUpperCase().replace(/\s+/g, ' ');
      const queryTerms = productSearchQueryTerms(query);
      if (!queryTerms.length && !hasVehicle) return response.json({ items: [], total: 0, query, warehouse: warehouse.toLowerCase(), source: context.dataSource });
      const version = await getProductCacheVersion();
      const cacheDigest = createHash('sha256').update(`${context.dataSource}|${warehouse}|${category}|${carType}|${stock}|${cacheQuery}|${page}|${productOnly}|${JSON.stringify(vehicle)}`).digest('hex');
      const cacheKey = `stockroom:search:v6:${version}:${cacheDigest}`;
      const result = await cachedJson(cacheKey, cacheTtlSeconds, async () => {
        if (!productOnly && context.dataSource === 'mongodb' && warehouse === 'ALL' && category === 'ALL' && carType === 'ALL' && stock === 'ALL'
          && /^[a-z0-9./-]+$/i.test(query) && /\d/.test(query) && queryTerms[0].length >= 6) {
          const rows = await batchSku(queryTerms[0]);
          if (rows) return { items: rows.slice((page - 1) * pageSize, page * pageSize).map(normalizeProduct),
            total: rows.length, page, pageSize, query, warehouse: 'all', source: context.dataSource };
        }
        return runInventorySearch(async () => {
          let items; let total;
          if (context.dataSource === 'mongodb' && productOnly) {
            const skus = hasVehicle ? await findVehicleSkus(LocalFitment, vehicle, version) : null;
            const fields = ['sku', 'barcode', 'brand', 'name', 'oe', 'category'];
            const patterns = query.split(/\s+/).filter(Boolean).map(term => flexibleSearchRegex(term)).filter(Boolean);
            const base = { active: { $ne: false }, ...(skus ? { sku: { $in: skus } } : {}), ...(patterns.length ? { $and: patterns.map(pattern => ({ $or: fields.map(field => ({ [field]: pattern })) })) } : {}) };
            const indexed = queryTerms.length ? { ...base, searchTerms: { $all: queryTerms.map(term => new RegExp('^' + escapeRegex(term))) } } : base;
            let [found, count] = await readSearchPage(Product, addInventoryFilters(indexed, { warehouse, category, carType, stock }), page, pageSize);
            if (!count && queryTerms.length) [found, count] = await readSearchPage(Product, addInventoryFilters(base, { warehouse, category, carType, stock }), page, pageSize);
            items = found.map(normalizeProduct); total = count;
          } else if (context.dataSource === 'mongodb') {
            const fields = ['sku', 'barcode', 'brand', 'name', 'oe', 'category', 'vehicleFitment.make', 'vehicleFitment.model'];
            const fitmentMatches = await isProductCategoryQuery(Product, query)
              ? { ids: [], brands: [] } : await searchFitmentProducts(LocalFitment, Product, query, version);
            const fitmentIds = fitmentMatches.ids;
            const brandFilter = fitmentMatches.brands.length ? { brand: { $in: fitmentMatches.brands } } : {};
            const productTerms = { searchTerms: { $all: queryTerms.map((term) => new RegExp(`^${escapeRegex(term)}`)) } };
            const criteria = addInventoryFilters({ active: { $ne: false }, ...brandFilter, ...(fitmentIds.length ? { $or: [productTerms, { _id: { $in: fitmentIds } }] } : productTerms) }, { warehouse, category, carType, stock });
            let [found, count] = await readSearchPage(Product, criteria, page, pageSize);
            if (!count) {
              const fallbackTerms = query.split(/\s+/).map((term) => flexibleSearchRegex(term)).filter(Boolean);
              const fallbackCriteria = addInventoryFilters({ active: { $ne: false }, ...brandFilter, $and: fallbackTerms.map((pattern) => ({ $or: fields.map((field) => ({ [field]: pattern })) })) }, { warehouse, category, carType, stock });
              [found, count] = await readSearchPage(Product, fallbackCriteria, page, pageSize);
            }
            items = found.map(normalizeProduct); total = count;
          } else {
            const normalized = normalizeSearchValue(query);
            const matched = context.demoProductStore.filter((product) => {
              const fields = [product.name, product.sku, product.brand, product.barcode, product.category, ...(product.oe || []), ...(product.vehicleFitment || []).flatMap((fitment) => [fitment.make, fitment.model, fitment.engine])];
              const fieldMatch = normalized
                ? fields.some((value) => normalizeSearchValue(value).includes(normalized))
                : fields.some((value) => String(value || '').toLocaleLowerCase().includes(query.toLocaleLowerCase()));
              return fieldMatch && demoMatchesInventoryFilters(product, { warehouse, category, carType, stock });
            });
            total = matched.length; items = matched.slice((page - 1) * pageSize, page * pageSize);
          }
          return { items, total, page, pageSize, query, warehouse: warehouse.toLowerCase(), source: context.dataSource };
        });
      });
      await recordPartSearchEvent(request.user, query, warehouse, result.value.total);
      return response.json({ ...result.value, query, cached: result.cached });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/products/:id/alternatives', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      let selected;
      let related;
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Product not found.' });
        const record = await Product.findOne({ _id: request.params.id, active: { $ne: false } }).lean();
        if (!record) return response.status(404).json({ error: 'Product not found.' });
        selected = normalizeProduct(record);
        const normalizedOe = [...new Set(selected.oe.map(normalizeSearchValue).filter(Boolean))];
        if (normalizedOe.length) {
          const flexibleOePatterns = normalizedOe.map((number) => flexibleSearchRegex(number)).filter(Boolean);
          const candidates = await Product.find({
            active: { $ne: false },
            $or: [
              { oe: { $in: selected.oe } },
              // Older imports may keep an entire comma-separated OE list in one array value.
              { oe: { $in: flexibleOePatterns } },
              { searchTerms: { $in: normalizedOe } },
            ],
          }).lean();
          related = candidates.map(normalizeProduct).filter((item) => item.oe.some((number) => normalizedOe.includes(normalizeSearchValue(number))));
        } else related = [selected];
      } else {
        selected = context.demoProductStore.find((item) => item.id === request.params.id && item.active !== false);
        if (!selected) return response.status(404).json({ error: 'Product not found.' });
        selected = normalizeProduct(selected);
        const normalizedOe = [...new Set(selected.oe.map(normalizeSearchValue).filter(Boolean))];
        related = context.demoProductStore.map(normalizeProduct).filter((item) => item.active !== false && item.oe.some((number) => normalizedOe.includes(normalizeSearchValue(number))));
      }
      const items = [...new Map([selected, ...related].map((item) => [item.id, item])).values()];
      return response.json({ items, total: items.length, matchingOe: selected.oe });
    } catch (error) { return next(error); }
  });
  
}
