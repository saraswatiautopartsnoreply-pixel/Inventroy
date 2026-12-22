export function registerProductManagementRoutes(context) {
  const {
    Order,
    Product,
    app,
    canManageWarehouse,
    cachedJson,
    escapeRegex,
    getProductCacheVersion,
    invalidateSearchCache,
    mongoose,
    nextDemoProductNumber,
    normalizeProduct,
    preserveReservedStock,
    productQueryCacheSeconds,
    productSearchTerms,
    requireAuth,
    requireManager,
    requireInquiry,
    reserveProductNumbers,
    validateProduct
  } = context;

  app.get('/api/products/oe-mappings', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
      const pageSize = Math.min(50, Math.max(1, Math.floor(Number(request.query.limit) || 30)));
      const version = await getProductCacheVersion();
      const key = `stockroom:oe-mappings:v1:${version}:page:${page}:limit:${pageSize}`;
      const result = await cachedJson(key, productQueryCacheSeconds, async () => {
        if (context.dataSource !== 'mongodb') {
          const mapping = new Map();
          for (const product of context.demoProductStore.filter((item) => item.active !== false)) for (const oe of new Set(product.oe || [])) {
            if (!oe) continue;
            if (!mapping.has(oe)) mapping.set(oe, []);
            mapping.get(oe).push(product);
          }
          const entries = [...mapping.entries()].sort(([left], [right]) => left.localeCompare(right));
          const groups = entries.slice((page - 1) * pageSize, page * pageSize).map(([oe, products]) => ({ oe, products }));
          return { groups, total: entries.length, page, pageSize };
        }
        const [aggregateResult] = await Product.aggregate([
          { $match: { active: { $ne: false }, oe: { $exists: true, $ne: [] } } },
          { $unwind: '$oe' },
          { $match: { oe: { $type: 'string', $ne: '' } } },
          { $group: { _id: '$oe' } },
          { $sort: { _id: 1 } },
          { $facet: { groups: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }], count: [{ $count: 'total' }] } },
        ]);
        const oeNumbers = (aggregateResult?.groups || []).map((group) => group._id);
        const matchingProducts = oeNumbers.length ? (await Product.find({ active: { $ne: false }, oe: { $in: oeNumbers } }).lean()).map(normalizeProduct) : [];
        const groups = oeNumbers.map((oe) => ({ oe, products: matchingProducts.filter((product) => product.oe.includes(oe)) }));
        const total = aggregateResult?.count?.[0]?.total || 0;
        return { groups, total, page, pageSize };
      });
      return response.json(result.value);
    } catch (error) { return next(error); }
  });
  
  app.post('/api/products', requireAuth, requireManager, async (request, response, next) => {
    try {
      const product = validateProduct(request.body);
      if (!canManageWarehouse(request.user, request.user.warehouse) || (!request.user.role.includes('Admin') && product.locations.some((location) => location.warehouse !== request.user.warehouse))) return response.status(403).json({ error: 'Store managers can add stock only to their assigned warehouse.' });
      const saved = context.dataSource === 'mongodb' ? await Product.create({ ...product, productNumber: (await reserveProductNumbers())[0] }) : (() => { if (context.demoProductStore.some((item) => item.sku === product.sku)) throw Object.assign(new Error('SKU already exists.'), { status: 409 }); const created = { ...product, id: `p-${Date.now()}`, productNumber: nextDemoProductNumber() }; context.demoProductStore.unshift(created); return created; })();
      await invalidateSearchCache({ productMetadataChanged: true }); return response.status(201).json({ product: normalizeProduct(saved) });
    } catch (error) { return next(error); }
  });
  
  app.put('/api/products/:id', requireAuth, requireManager, async (request, response, next) => {
    try {
      const updated = validateProduct(request.body);
      let saved;
      const assertWarehouseScope = (existing) => {
        if (request.user.role === 'Admin') return;
        const warehouse = request.user.warehouse;
        const stable = (locations) => (locations || []).filter((location) => location.warehouse !== warehouse).map((location) => ({ warehouse: location.warehouse || '', rack: location.rack || '', qty: Number(location.qty || 0) })).sort((a, b) => `${a.warehouse}|${a.rack}`.localeCompare(`${b.warehouse}|${b.rack}`));
        if (JSON.stringify(stable(existing.locations)) !== JSON.stringify(stable(updated.locations))) throw Object.assign(new Error('Store managers can change stock only in their assigned warehouse.'), { status: 403 });
      };
      if (context.dataSource === 'mongodb') { const existing = await Product.findById(request.params.id); if (existing) { assertWarehouseScope(existing); saved = await Product.findByIdAndUpdate(existing.id, preserveReservedStock(existing, updated), { new: true, runValidators: true }); } }
      else { const index = context.demoProductStore.findIndex((item) => item.id === request.params.id); if (index < 0) return response.status(404).json({ error: 'Product not found.' }); assertWarehouseScope(context.demoProductStore[index]); saved = { ...context.demoProductStore[index], ...preserveReservedStock(context.demoProductStore[index], updated) }; context.demoProductStore[index] = saved; }
      if (!saved) return response.status(404).json({ error: 'Product not found.' });
      await invalidateSearchCache({ productMetadataChanged: true }); return response.json({ product: normalizeProduct(saved) });
    } catch (error) { return next(error); }
  });
  
  app.delete('/api/products/:id', requireAuth, requireManager, async (request, response, next) => {
    try {
      let deleted;
      if (context.dataSource === 'mongodb') {
        if (!mongoose.isValidObjectId(request.params.id)) return response.status(404).json({ error: 'Product not found.' });
        const product = await Product.findById(request.params.id).select('locations').lean();
        if (!product) return response.status(404).json({ error: 'Product not found.' });
        if (request.user.role !== 'Admin' && (product.locations || []).some((location) => location.warehouse !== request.user.warehouse && Number(location.qty || 0) !== 0)) return response.status(403).json({ error: 'Store managers cannot delete a product that has stock in another warehouse.' });
        if ((product.locations || []).some((location) => Number(location.reserved || 0) > 0)) return response.status(409).json({ error: 'This product has units reserved for open orders. Complete or cancel those orders before deleting it.' });
        if (await Order.exists({ 'items.productId': product._id, status: { $in: ['pending_approval', 'ready_to_pack', 'accepted', 'packing'] } })) return response.status(409).json({ error: 'This product is part of an open order. Complete or cancel that order before deleting it.' });
        deleted = await Product.findByIdAndDelete(request.params.id);
      } else {
        const index = context.demoProductStore.findIndex((product) => product.id === request.params.id);
        if (index < 0) return response.status(404).json({ error: 'Product not found.' });
        if (request.user.role !== 'Admin' && context.demoProductStore[index].locations.some((location) => location.warehouse !== request.user.warehouse && Number(location.qty || 0) !== 0)) return response.status(403).json({ error: 'Store managers cannot delete a product that has stock in another warehouse.' });
        if (context.demoProductStore[index].locations.some((location) => Number(location.reserved || 0) > 0)) return response.status(409).json({ error: 'This product has units reserved for open orders. Complete or cancel those orders before deleting it.' });
        if (context.demoOrders.some((order) => ['pending_approval', 'ready_to_pack', 'accepted', 'packing'].includes(order.status) && order.items.some((item) => item.sku === context.demoProductStore[index].sku))) return response.status(409).json({ error: 'This product is part of an open order. Complete or cancel that order before deleting it.' });
        [deleted] = context.demoProductStore.splice(index, 1);
      }
      await invalidateSearchCache({ productMetadataChanged: true });
      return response.json({ deleted: true, sku: deleted.sku });
    } catch (error) { return next(error); }
  });
  
  app.post('/api/products/import', requireAuth, requireManager, async (request, response, next) => {
    try {
      const rows = request.body.products;
      const warehouse = String(request.body.warehouse || '').toUpperCase();
      const updateMatchingOnly = request.body.mode === 'update-matching';
      if (!Array.isArray(rows) || rows.length > 5000) return response.status(400).json({ error: 'Import between 1 and 5,000 rows per file.' });
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Select a warehouse for this import.' });
      if (request.user.role !== 'Admin' && warehouse !== request.user.warehouse) return response.status(403).json({ error: 'Store managers can import stock only to their assigned warehouse.' });
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'Bulk import requires persistent MongoDB storage. Configure MONGODB_URI before importing so stock is not lost on restart.' });
      const errors = []; let inserted = 0; let updated = 0; let skipped = 0;
      const prepared = [];
      for (let index = 0; index < rows.length; index += 1) {
        try {
          const product = validateProduct(rows[index]);
          const id = String(rows[index]?.id || '').trim();
          const idDigits = id.replaceAll(',', '');
          const productNumber = /^\d+$/.test(idDigits) && Number.isSafeInteger(Number(idDigits)) && Number(idDigits) > 0 ? Number(idDigits) : null;
          const legacyMongoId = /^[a-f\d]{24}$/i.test(id);
          if (id && !productNumber && !legacyMongoId) throw Object.assign(new Error('Product ID is invalid. Re-export the warehouse CSV to get the current ID.'), { status: 400 });
          if (!product.locations.length) throw Object.assign(new Error('This SKU has no valid stock quantity row. Fix the qty column before importing.'), { status: 400 });
          const warehouseLocations = product.locations.filter((location) => location.rack !== 'BACKORDER').map((location) => ({ ...location, warehouse }));
          const byRack = new Map();
          for (const location of warehouseLocations) {
            const key = location.rack;
            const current = byRack.get(key);
            if (current) current.qty += location.qty;
            else byRack.set(key, { ...location });
          }
          const selectedLocations = [...byRack.values()];
          prepared.push({ index, id, productNumber, product, selectedLocations });
        } catch (error) { errors.push({ row: index + 2, sku: rows[index]?.sku || '', error: error.message }); }
      }
      const ids = prepared.map(({ id }) => id).filter(Boolean);
      const productNumbers = prepared.map(({ productNumber }) => productNumber).filter(Number.isSafeInteger);
      const legacyMongoIds = ids.filter((id) => /^[a-f\d]{24}$/i.test(id));
      const skus = prepared.map(({ product }) => product.sku);
      const existingProducts = prepared.length ? await Product.find({ $or: [...(productNumbers.length ? [{ productNumber: { $in: productNumbers } }] : []), ...(legacyMongoIds.length ? [{ _id: { $in: legacyMongoIds } }] : []), { sku: { $in: skus } }] }).lean() : [];
      const existingById = new Map(existingProducts.filter((product) => product.productNumber).map((product) => [String(product.productNumber), product]));
      const existingByMongoId = new Map(existingProducts.map((product) => [String(product._id), product]));
      const existingBySku = new Map();
      for (const product of existingProducts) {
        const matches = existingBySku.get(product.sku) || [];
        matches.push(product);
        existingBySku.set(product.sku, matches);
      }
      const operations = [];
      const newProducts = [];
      const claimedProductKeys = new Set();
      for (const { index, id, productNumber, product, selectedLocations } of prepared) {
        const productKey = id ? `id:${productNumber || id}` : `sku:${product.sku}`;
        if (claimedProductKeys.has(productKey)) {
          errors.push({ row: index + 2, sku: product.sku, error: `This file contains more than one row for product ${id ? `ID ${id}` : `SKU ${product.sku}`}.` });
          continue;
        }
        claimedProductKeys.add(productKey);
        const existing = id ? (productNumber ? existingById.get(String(productNumber)) : existingByMongoId.get(id)) : null;
        if (id && !existing) {
          if (updateMatchingOnly) { skipped += 1; continue; }
          errors.push({ row: index + 2, sku: product.sku, error: `Product ID ${id} was not found. IDs are never created or changed by imports.` });
          continue;
        }
        if (!existing) {
          const sameSku = existingBySku.get(product.sku) || [];
          if (sameSku.length) {
            if (updateMatchingOnly) { skipped += 1; continue; }
            errors.push({ row: index + 2, sku: product.sku, error: `This SKU already exists. Include the product ID column to update the intended product or add another product with this SKU.` });
            continue;
          }
          newProducts.push({ product, selectedLocations });
          continue;
        }
        const retained = (existing.locations || []).filter((location) => location.warehouse !== warehouse || location.rack === 'BACKORDER');
        const oldSelected = (existing.locations || []).filter((location) => location.warehouse === warehouse);
        let problem = '';
        for (const oldLocation of oldSelected) {
          const replacement = selectedLocations.find((location) => location.rack === oldLocation.rack);
          if (Number(oldLocation.reserved || 0) > 0 && (!replacement || replacement.qty < Number(oldLocation.reserved))) {
            problem = `At least ${oldLocation.reserved} units must remain at ${oldLocation.rack || warehouse} while an order is reserved.`;
            break;
          }
        }
        if (problem) { errors.push({ row: index + 2, sku: product.sku, error: problem }); continue; }
        const mergedLocations = [...retained, ...selectedLocations.map((location) => {
          const oldLocation = oldSelected.find((current) => current.rack === location.rack);
          return { ...location, reserved: Number(oldLocation?.reserved || 0) };
        })];
        const fields = new Set(rows[index]?.providedFields || []);
        const productUpdates = {};
        if (fields.has('sku')) productUpdates.sku = product.sku;
        if (fields.has('name')) productUpdates.name = product.name;
        if (fields.has('brand')) productUpdates.brand = product.brand;
        if (fields.has('category')) productUpdates.category = product.category;
        if (fields.has('cartype')) productUpdates.carType = product.carType;
        if (fields.has('unit') || fields.has('uom')) productUpdates.unit = product.unit;
        if (fields.has('oe')) productUpdates.oe = product.oe;
        if (fields.has('barcode')) productUpdates.barcode = product.barcode;
        if (fields.has('price')) productUpdates.price = product.price;
        if (fields.has('priceincludesgst')) productUpdates.priceIncludesGst = product.priceIncludesGst;
        if (fields.has('gstrate')) productUpdates.gstRate = product.gstRate;
        if (fields.has('cost')) productUpdates.cost = product.cost;
        if (fields.has('reorderpoint')) productUpdates.reorderPoint = product.reorderPoint;
        if (['fitments', 'vehiclemake', 'vehiclemodel', 'yearfrom', 'yearto', 'engine'].some((field) => fields.has(field))) productUpdates.vehicleFitment = product.vehicleFitment;
        if (['sku', 'name', 'brand', 'category', 'oe', 'barcode', 'fitments', 'vehiclemake', 'vehiclemodel', 'engine'].some((field) => fields.has(field))) {
          productUpdates.searchTerms = productSearchTerms({ ...existing, ...productUpdates });
        }
        operations.push({ updateOne: { filter: { _id: existing._id, locations: existing.locations }, update: { $set: { locations: mergedLocations, ...productUpdates } } } });
      }
      if (newProducts.length) {
        const numbers = await reserveProductNumbers(newProducts.length);
        newProducts.forEach(({ product, selectedLocations }, index) => operations.push({ insertOne: { document: { ...product, productNumber: numbers[index], locations: selectedLocations } } }));
      }
      if (operations.length) {
        const result = await Product.bulkWrite(operations, { ordered: false });
        inserted = result.insertedCount || 0; updated = result.modifiedCount || 0;
        if (result.matchedCount < operations.filter((operation) => operation.updateOne).length) {
          errors.push({ row: 0, sku: '', error: 'Some products changed while the file was importing. Re-export this warehouse and retry the remaining rows.' });
        }
      }
      await invalidateSearchCache({ productMetadataChanged: true }); return response.json({ warehouse, inserted, updated, skipped, failed: errors.length, errors: errors.slice(0, 100) });
    } catch (error) { return next(error); }
  });
  
  app.get('/api/products/export', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      const warehouse = String(request.query.warehouse || '').toUpperCase();
      if (!['KG', 'SPB', 'BG', 'PB'].includes(warehouse)) return response.status(400).json({ error: 'Select a warehouse to export.' });
      const filterBy = String(request.query.filterBy || '').toLowerCase();
      const filterValue = String(request.query.filterValue || '').trim().slice(0, 120);
      if (filterBy && !['category', 'brand', 'oe'].includes(filterBy)) return response.status(400).json({ error: 'Choose category, brand, or OE number as the export filter.' });
      if (filterBy && !filterValue) return response.status(400).json({ error: 'Enter an exact value for the selected export filter.' });
      if (!filterBy && filterValue) return response.status(400).json({ error: 'Choose a filter type for the export value.' });
      const columns = ['id', 'sku', 'name', 'brand', 'category', 'carType', 'unit', 'oe', 'barcode', 'price', 'priceIncludesGst', 'gstRate', 'cost', 'reorderPoint', 'warehouse', 'rack', 'qty', 'vehicleMake', 'vehicleModel', 'yearFrom', 'yearTo', 'engine', 'fitments'];
      const escapeCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
      const filenameValue = filterValue.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
      const filename = `saraswati-${warehouse.toLowerCase()}-${filterBy ? `${filterBy}-${filenameValue}` : 'inventory'}.csv`;
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      response.setHeader('Cache-Control', 'no-store');
      response.write(`\uFEFF${columns.join(',')}\r\n`);
      const matchesFilter = (product) => {
        if (!filterBy) return true;
        const actual = filterBy === 'oe' ? (product.oe || []).some((value) => String(value).localeCompare(filterValue, undefined, { sensitivity: 'accent' }) === 0) : String(product[filterBy] || '').localeCompare(filterValue, undefined, { sensitivity: 'accent' }) === 0;
        return actual;
      };
      const writeRow = async (values) => {
        if (!response.write(`${values.map(escapeCsv).join(',')}\r\n`)) await new Promise((resolve) => response.once('drain', resolve));
      };
      if (context.dataSource === 'mongodb') {
        const filter = { active: { $ne: false }, 'locations.warehouse': warehouse };
        if (filterBy === 'category' || filterBy === 'brand') filter[filterBy] = { $regex: `^${escapeRegex(filterValue)}$`, $options: 'i' };
        if (filterBy === 'oe') filter.oe = { $regex: `^${escapeRegex(filterValue)}$`, $options: 'i' };
        const cursor = Product.find(filter)
          .select('_id productNumber sku name brand category carType unit oe barcode price priceIncludesGst gstRate cost reorderPoint vehicleFitment locations')
          .sort({ sku: 1 }).lean().cursor({ batchSize: 250 });
        for await (const product of cursor) {
          if (!matchesFilter(product)) continue;
          for (const location of product.locations || []) {
            if (location.warehouse !== warehouse) continue;
            const fitment = product.vehicleFitment?.[0] || {};
            await writeRow([String(product.productNumber || ''), product.sku, product.name || '', product.brand, product.category, product.carType || '', product.unit || 'PCS', (product.oe || []).join('|'), product.barcode, product.price, product.priceIncludesGst, product.gstRate || 18, product.cost, product.reorderPoint, warehouse, location.rack, location.qty, fitment.make, fitment.model, fitment.yearFrom, fitment.yearTo, fitment.engine, JSON.stringify(product.vehicleFitment || [])]);
          }
        }
      } else {
        for (const product of context.demoProductStore) for (const location of product.locations || []) {
          if (location.warehouse !== warehouse || !matchesFilter(product)) continue;
          const fitment = product.vehicleFitment?.[0] || {};
          await writeRow([String(product.productNumber), product.sku, product.name || '', product.brand, product.category, product.carType || '', product.unit || 'PCS', (product.oe || []).join('|'), product.barcode, product.price, product.priceIncludesGst, product.gstRate || 18, product.cost, product.reorderPoint, warehouse, location.rack, location.qty, fitment.make, fitment.model, fitment.yearFrom, fitment.yearTo, fitment.engine, JSON.stringify(product.vehicleFitment || [])]);
        }
      }
      return response.end();
    } catch (error) { return next(error); }
  });
  
}
