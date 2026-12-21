import 'dotenv/config';
import mongoose from 'mongoose';
import { LocalFitment } from '../server/models/LocalFitment.js';
import { fitmentTokens } from '../server/services/fitment-search.js';
import { fitmentColumns } from '../shared/fitment-csv.js';

try {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  const collection = LocalFitment.collection;
  const count = await collection.countDocuments({ v: { $ne: 2 } });
  console.log('Database:', mongoose.connection.name, 'Documents to index:', count);
  if (!process.argv.includes('--apply')) {
    console.log('Preview only. Add --apply to build the search index.');
  } else {
    await collection.createIndex({ t: 1 }, { sparse: true, name: 'local_fitment_search_tokens' });
    let operations = [], completed = 0;
    const flush = async () => {
      await collection.bulkWrite(operations, { ordered: false });
      completed += operations.length;
      operations = [];
      console.log('Indexed', completed, 'of', count);
    };
    for await (const doc of collection.find({ v: { $ne: 2 } }).batchSize(500)) {
      const values = Array.isArray(doc.a) ? doc.a.flat() : fitmentColumns.slice(1).map((key) => doc[key] || '');
      operations.push({ updateOne: { filter: { _id: doc._id }, update: { $addToSet: { t: { $each: fitmentTokens([doc.sku, ...values]) } }, $set: { v: 2 } } } });
      if (operations.length === 500) await flush();
    }
    if (operations.length) await flush();
    console.log('Fitment search indexing complete.');
  }
} catch (error) {
  console.error('Fitment indexing failed:', error.message);
  process.exitCode = 1;
} finally { await mongoose.disconnect(); }
