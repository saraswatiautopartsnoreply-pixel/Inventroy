import 'dotenv/config';
import mongoose from 'mongoose';
import { createClient } from 'redis';
import { Product } from '../models/Product.js';
import { productSearchTerms } from '../utils/productSearch.js';

const apply = process.argv.includes('--apply');
const missingTerms = { $or: [{ searchTerms: { $exists: false } }, { searchTerms: { $size: 0 } }] };

try {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  const count = await Product.countDocuments(missingTerms);
  const samples = await Product.find(missingTerms).select('sku brand').limit(8).lean();
  console.log(`${apply ? 'Applying' : 'Preview'}: ${count.toLocaleString()} products need normalized search terms.`);
  console.log('Sample products:', JSON.stringify(samples.map(({ sku, brand }) => ({ sku, brand }))));
  if (!apply) {
    console.log('No database changes made. Run with --apply to build the product search index.');
  } else {
    let operations = [];
    let updated = 0;
    const cursor = Product.find(missingTerms).select('_id sku barcode brand name category oe vehicleFitment').lean().cursor({ batchSize: 300 });
    for await (const product of cursor) {
      operations.push({ updateOne: { filter: { _id: product._id, $or: [{ searchTerms: { $exists: false } }, { searchTerms: { $size: 0 } }] }, update: { $set: { searchTerms: productSearchTerms(product) } } } });
      if (operations.length === 300) {
        const result = await Product.bulkWrite(operations, { ordered: false });
        updated += result.modifiedCount;
        operations = [];
      }
    }
    if (operations.length) {
      const result = await Product.bulkWrite(operations, { ordered: false });
      updated += result.modifiedCount;
    }
    await Product.collection.createIndex({ searchTerms: 1 }, { name: 'product_search_terms_idx' });
    console.log(`Search terms added to ${updated.toLocaleString()} products; indexed search is ready.`);
    if (process.env.REDIS_URL) {
      const redis = createClient({ url: process.env.REDIS_URL });
      redis.on('error', () => {});
      try {
        await redis.connect();
        await redis.incr('stockroom:cache:products:version');
        console.log('Product search caches invalidated.');
      } catch {
        console.log('Cache invalidation was unavailable; cached search results expire by TTL.');
      } finally {
        if (redis.isOpen) await redis.quit().catch(() => {});
      }
    }
  }
} catch {
  console.error('Search index migration could not connect or complete. Check database configuration; no credentials were printed.');
  process.exitCode = 1;
} finally {
  await mongoose.disconnect().catch(() => {});
}
