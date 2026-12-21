import 'dotenv/config';
import { createReadStream } from 'node:fs';
import mongoose from 'mongoose';
import { LocalFitment } from '../server/models/LocalFitment.js';
import { FITMENT_BATCH_SIZE, importCompactFitmentBatch } from '../server/services/compact-fitments.js';
import { readFitmentCsv } from '../shared/fitment-csv.js';

const rows = (file) => readFitmentCsv(createReadStream(file, { encoding: 'utf8' }));

try {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) throw new Error('Usage: node scripts/import-local-fitments.js <file.csv> [--apply]');
  let total = 0;
  const sample = new Set();
  for await (const record of rows(file)) {
    total++;
    if (sample.size < 10) sample.add(record.sku);
  }
  console.log('Validated rows:', total, 'Sample SKUs:', [...sample]);
  if (!process.argv.includes('--apply')) {
    console.log('Preview only. Add --apply to import into the configured MongoDB database.');
  } else {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    console.log('Database:', mongoose.connection.name);
    let batch = [], completed = 0;
    const flush = async () => {
      await importCompactFitmentBatch(LocalFitment, batch);
      completed += batch.length;
      batch = [];
      console.log('Processed', completed, 'of', total);
    };
    for await (const record of rows(file)) {
      batch.push(record);
      if (batch.length === FITMENT_BATCH_SIZE) await flush();
    }
    if (batch.length) await flush();
    console.log('Import complete. Duplicate applications were skipped.');
  }
} catch (error) {
  console.error('Fitment import failed:', error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
