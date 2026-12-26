export function createProductServices(dependencies, state, services) {
  const { isGstRate, productGstRate, Product, ProductCounter, normalizeProductSearchValue, productSearchTerms, gstRate } = dependencies;

  // Treat spaces and common part-number separators as formatting, so e.g. AU-BS101
  // and AUBS101 resolve to the same search term without changing stored SKUs/OEs.
  function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function normalizeSearchValue(value) { return normalizeProductSearchValue(value); }
  function inventoryAvailabilityExpression(warehouse) {
    const input = { $ifNull: ['$locations', []] };
    const locations = warehouse && warehouse !== 'ALL'
      ? { $filter: { input, as: 'loc', cond: { $eq: ['$$loc.warehouse', warehouse] } } }
      : input;
    return { $sum: { $map: { input: locations, as: 'loc', in: { $subtract: [{ $ifNull: ['$$loc.qty', 0] }, { $ifNull: ['$$loc.reserved', 0] }] } } } };
  }
  function addInventoryFilters(criteria, { warehouse = 'ALL', category = 'ALL', stock = 'ALL', carType = 'ALL' } = {}) {
    if (warehouse !== 'ALL') criteria.locations = { $elemMatch: { warehouse } };
    if (category !== 'ALL') criteria.category = new RegExp(`^${escapeRegex(category)}$`, 'i');
    if (carType !== 'ALL') criteria.carType = new RegExp(`^${escapeRegex(carType)}$`, 'i');
    if (stock !== 'ALL') {
      const available = inventoryAvailabilityExpression(warehouse);
      if (stock === 'IN') criteria.$expr = { $gt: [available, 0] };
      if (stock === 'OUT') criteria.$expr = { $lte: [available, 0] };
      if (stock === 'LOW') criteria.$expr = { $and: [{ $gt: [available, 0] }, { $lte: [available, { $ifNull: ['$reorderPoint', 5] }] }] };
    }
    return criteria;
  }
  function demoAvailable(product, warehouse = 'ALL') {
    return (product.locations || []).filter((location) => warehouse === 'ALL' || location.warehouse === warehouse).reduce((sum, location) => sum + Number(location.qty || 0) - Number(location.reserved || 0), 0);
  }
  function demoMatchesInventoryFilters(product, filters) {
    const categoryMatch = filters.category === 'ALL' || String(product.category || '').toLocaleLowerCase() === filters.category.toLocaleLowerCase();
    const carTypeMatch = filters.carType === 'ALL' || String(product.carType || '').toLocaleLowerCase() === filters.carType.toLocaleLowerCase();
    const quantity = demoAvailable(product, filters.warehouse);
    const reorderPoint = Number(product.reorderPoint || 5);
    const stockMatch = filters.stock === 'ALL' || (filters.stock === 'IN' && quantity > 0) || (filters.stock === 'OUT' && quantity <= 0) || (filters.stock === 'LOW' && quantity > 0 && quantity <= reorderPoint);
    return categoryMatch && carTypeMatch && stockMatch && (filters.warehouse === 'ALL' || (product.locations || []).some((location) => location.warehouse === filters.warehouse));
  }
  function flexibleSearchRegex(value, exact = false) {
    const characters = [...normalizeSearchValue(value)];
    if (!characters.length) return null;
    const pattern = characters.map(escapeRegex).join('[^A-Z0-9]*');
    return new RegExp(`${exact ? '^' : ''}${pattern}${exact ? '$' : ''}`, 'i');
  }
  function normalizeProduct(product) {
    const value = typeof product.toObject === 'function' ? product.toObject() : product;
    const oe = (Array.isArray(value.oe) ? value.oe : value.oe ? [value.oe] : [])
      .flatMap((item) => String(item || '').split(/[|;,]/).map((number) => number.trim()).filter(Boolean));
    return {
      id: String(value._id || value.id), productNumber: Number(value.productNumber || 0) || null, name: value.name || '', sku: value.sku, brand: value.brand,
      category: value.category || 'General', carType: value.carType || '', unit: value.unit || 'PCS', vehicleFitment: value.vehicleFitment || [],
      oe, price: Number(value.price || 0), priceIncludesGst: Boolean(value.priceIncludesGst), gstRate: productGstRate(value.gstRate),
      cost: Number(value.cost || 0), reorderPoint: Number(value.reorderPoint || 0), barcode: value.barcode || '',
      locations: Array.isArray(value.locations) ? value.locations.map((location) => ({ warehouse: location.warehouse, rack: location.rack, qty: Number(location.qty || 0), reserved: Number(location.reserved || 0) })) : [],
      wooCommerceId: value.wooCommerceId || null, updatedAt: value.updatedAt ? new Date(value.updatedAt).toISOString() : '',
    };
  }
  function productLabel(product) {
    return String(product?.name || '').trim() || [product?.brand, product?.sku].filter(Boolean).join(' ') || 'Unnamed product';
  }
  async function reserveProductNumbers(count = 1) {
    if (!Number.isInteger(count) || count < 1) return [];
    if (!state.productSequenceReady) {
      state.productSequenceReady = (async () => {
        const highest = await Product.findOne({ productNumber: { $type: 'number' } }).sort({ productNumber: -1 }).select('productNumber').lean();
        await ProductCounter.updateOne({ _id: 'products' }, { $max: { value: Number(highest?.productNumber || 0) } }, { upsert: true });
      })();
    }
    try { await state.productSequenceReady; }
    catch (error) { state.productSequenceReady = null; throw error; }
    const sequence = await ProductCounter.findOneAndUpdate({ _id: 'products' }, { $inc: { value: count } }, { new: true, upsert: true });
    return Array.from({ length: count }, (_unused, index) => sequence.value - count + index + 1);
  }
  function nextDemoProductNumber() {
    return state.demoProductStore.reduce((maximum, product) => Math.max(maximum, Number(product.productNumber || 0)), 0) + 1;
  }
  async function getAllProducts() {
    return state.dataSource === 'mongodb' ? (await Product.find({ active: { $ne: false } }).sort({ sku: 1 }).lean()).map(normalizeProduct) : state.demoProductStore;
  }
  async function findProductBySku(sku, session) {
    const normalized = String(sku).trim().toUpperCase();
    if (state.dataSource === 'mongodb') {
      const query = Product.findOne({ sku: normalized });
      if (session) query.session(session);
      return query;
    }
    return state.demoProductStore.find((product) => product.sku === normalized);
  }
  function validateProduct(input) {
    if (input.gstRate != null && !isGstRate(input.gstRate)) throw Object.assign(new Error('GST rate must be 5% or 18%.'), { status: 400 });
    const sku = String(input.sku || '').trim().toUpperCase();
    const name = String(input.name || '').trim();
    const brand = String(input.brand || '').trim();
    const carTypeInput = String(input.carType || '').trim();
    const carType = carTypeInput ? ({ diesel: 'Diesel', petrol: 'Petrol', ev: 'EV' })[carTypeInput.toLocaleLowerCase()] : '';
    if (carTypeInput && !carType) throw Object.assign(new Error('Car type must be Diesel, Petrol, or EV.'), { status: 400 });
    if (!sku || !brand) throw Object.assign(new Error('SKU and brand are required.'), { status: 400 });
    const locations = (input.locations || []).map((location) => {
      const rawRack = String(location.rack || '').trim();
      const rack = /^G-\d+[A-E]$/i.test(rawRack) ? rawRack.toUpperCase() : rawRack;
      return {
        warehouse: String(location.warehouse || '').toUpperCase(), rack,
        qty: Number(location.qty ?? 0), reserved: 0,
      };
    });
    for (const location of locations) {
      if (location.warehouse && !['KG', 'SPB', 'BG', 'PB'].includes(location.warehouse)) throw Object.assign(new Error('Unknown warehouse code.'), { status: 400 });
      if (location.rack.length > 120 || /[\u0000-\u001F\u007F<>]/.test(location.rack)) throw Object.assign(new Error(`Invalid location label: ${location.rack || '(blank)'}`), { status: 400 });
      if (!Number.isFinite(location.qty)) throw Object.assign(new Error('Stock quantities are invalid.'), { status: 400 });
    }
    const fitments = Array.isArray(input.vehicleFitment) ? input.vehicleFitment.slice(0, 100).map((item) => ({
      make: String(item.make || '').trim(), model: String(item.model || '').trim(),
      yearFrom: item.yearFrom ? Number(item.yearFrom) : undefined, yearTo: item.yearTo ? Number(item.yearTo) : undefined,
      engine: String(item.engine || '').trim(),
    })) : [];
    const category = String(input.category || 'General').trim().slice(0, 100);
    const oe = Array.isArray(input.oe) ? [...new Set(input.oe.map((item) => String(item).trim().toUpperCase()).filter(Boolean))].slice(0, 50) : [];
    const barcode = String(input.barcode || '').trim() || undefined;
    const normalized = {
      name: name.slice(0, 160), sku, brand, category, carType,
      unit: String(input.unit || 'PCS').trim().toUpperCase().slice(0, 20) || 'PCS',
      vehicleFitment: fitments, oe,
      price: Math.max(0, Number(input.price || 0)), priceIncludesGst: Boolean(input.priceIncludesGst), gstRate: productGstRate(input.gstRate), cost: Math.max(0, Number(input.cost || 0)),
      reorderPoint: Math.max(0, Number(input.reorderPoint || 0)), barcode, locations,
    };
    normalized.searchTerms = productSearchTerms(normalized);
    return normalized;
  }
  function preserveReservedStock(existing, updated) {
    if (!updated.locations.length) updated.locations = (existing.locations || []).map((location) => ({ warehouse: location.warehouse, rack: location.rack, qty: location.qty, reserved: location.reserved || 0 }));
    for (const oldLocation of existing.locations || []) {
      if (oldLocation.rack !== 'BACKORDER') continue;
      if (!updated.locations.some((location) => location.warehouse === oldLocation.warehouse && location.rack === 'BACKORDER')) {
        updated.locations.push({ warehouse: oldLocation.warehouse, rack: 'BACKORDER', qty: oldLocation.qty, reserved: 0 });
      }
    }
    for (const oldLocation of existing.locations || []) {
      const reserved = Number(oldLocation.reserved || 0);
      if (!reserved) continue;
      const replacement = updated.locations.find((location) => location.warehouse === oldLocation.warehouse && location.rack === oldLocation.rack);
      if (!replacement) throw Object.assign(new Error(`Cannot move ${oldLocation.rack} while ${reserved} units are reserved for an order.`), { status: 409 });
      if (replacement.qty < reserved) throw Object.assign(new Error(`At least ${reserved} units must remain at ${oldLocation.rack} while an order is reserved.`), { status: 409 });
      replacement.reserved = reserved;
    }
    return updated;
  }
  function sumAvailable(product, warehouse) {
    return product.locations.filter((location) => !warehouse || location.warehouse === warehouse)
      .reduce((sum, location) => sum + Math.max(0, Number(location.qty || 0) - Number(location.reserved || 0)), 0);
  }

  return { escapeRegex, normalizeSearchValue, inventoryAvailabilityExpression, addInventoryFilters, demoAvailable, demoMatchesInventoryFilters, flexibleSearchRegex, normalizeProduct, productLabel, reserveProductNumbers, nextDemoProductNumber, getAllProducts, findProductBySku, validateProduct, preserveReservedStock, sumAvailable };
}
