import { LocalFitment } from '../models/LocalFitment.js';
import { localFitmentSku, parseLocalFitmentCsv } from '../services/local-fitment.js';
import { FITMENT_BATCH_SIZE, changeCompactFitments, findCompactFitments, importCompactFitmentBatch } from '../services/compact-fitments.js';
import { searchFitmentProducts } from '../services/fitment-search.js';

export function registerLocalFitmentRoutes(context) {
  const { app, requireAuth, requireInquiry, requireAdmin, requireManager, Product } = context;
  app.get('/api/local-fitments/search', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for local fitments.' });
      const query = String(request.query.q || '').trim().slice(0, 100);
      if (query.length < 2) return response.json({ items: [], total: 0, page: 1, pageSize: 25 });
      const page = Math.min(100000, Math.max(1, Math.floor(Number(request.query.page) || 1)));
      const { ids, orphanSkus } = await searchFitmentProducts(LocalFitment, context.Product, query, await context.getProductCacheVersion());
      const pageSize = 25, offset = (page - 1) * pageSize;
      const linked = offset < ids.length ? await context.Product.find({ _id: { $in: ids } })
        .select('sku brand category').sort({ sku: 1, brand: 1, _id: 1 }).skip(offset).limit(pageSize).lean() : [];
      const orphans = [...orphanSkus].sort().slice(Math.max(0, offset - ids.length), Math.max(0, offset - ids.length) + pageSize - linked.length);
      const items = [...linked.map((item) => ({ id: String(item._id), sku: item.sku, brand: item.brand, category: item.category })), ...orphans.map((sku) => ({ sku }))];
      return response.json({ items, total: ids.length + orphanSkus.length, page, pageSize });
    } catch (error) { return next(error); }
  });
  app.get('/api/local-fitments', requireAuth, requireInquiry, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for local fitments.' });
      const sku = localFitmentSku(request.query.sku);
      if (!sku || sku.length > 80) return response.status(400).json({ error: 'Enter a valid SKU.' });
      const page = Math.min(100000, Math.max(1, Math.floor(Number(request.query.page) || 1)));
      return response.json(await findCompactFitments(LocalFitment, sku, page));
    } catch (error) { return next(error); }
  });

  app.post('/api/products/:id/local-fitments', requireAuth, requireManager, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for local fitments.' });
      const product = await Product.findById(request.params.id).select('sku').lean();
      if (!product) return response.status(404).json({ error: 'Product not found.' });
      const rows = request.body?.rows;
      if (!Array.isArray(rows) || !rows.length || rows.length > 100) return response.status(400).json({ error: 'Provide 1 to 100 vehicle applications.' });
      const result = await importCompactFitmentBatch(LocalFitment, rows.map(row => ({ ...row, sku: product.sku })));
      await context.invalidateSearchCache();
      return response.json({ ...result, sku: product.sku });
    } catch (error) { return next(error); }
  });

  app.post('/api/local-fitments/import', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for local fitments.' });
      // Accept the previous small CSV request format as well as the batched format.
      const records = request.body?.records || (typeof request.body?.csv === 'string' ? parseLocalFitmentCsv(request.body.csv) : null);
      if (!Array.isArray(records) || !records.length || records.length > FITMENT_BATCH_SIZE) {
        return response.status(400).json({ error: 'Send between 1 and 500 fitment rows per batch.' });
      }
      const result = await importCompactFitmentBatch(LocalFitment, records);
      await context.invalidateSearchCache();
      return response.json(result);
    } catch (error) { return next(error); }
  });

  app.post('/api/local-fitments/rows', requireAuth, requireAdmin, async (request, response, next) => {
    try {
      if (context.dataSource !== 'mongodb') return response.status(503).json({ error: 'MongoDB is required for local fitments.' });
      const result = await changeCompactFitments(LocalFitment, request.body?.sku, request.body?.changes);
      await context.invalidateSearchCache();
      return response.json(result);
    } catch (error) { return next(error); }
  });
}
