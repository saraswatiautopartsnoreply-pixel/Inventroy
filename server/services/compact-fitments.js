import { createHash } from 'node:crypto';
import { fitmentColumns, normalizeFitmentRecord } from '../../shared/fitment-csv.js';
import { fitmentTokens } from './fitment-search.js';

export const FITMENT_BATCH_SIZE = 500;
const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const tupleFields = fitmentColumns.slice(1);
const toTuple = (record) => tupleFields.map((key) => record[key]);
const bucketFor = (tuple) => createHash('sha256').update(JSON.stringify(tuple)).digest('hex').slice(0, 1);
const legacyHashFor = (record) => createHash('sha256').update(JSON.stringify(fitmentColumns.map((key) => record[key]))).digest('hex');
let indexPromise;

async function ensureIndex(Model) {
  if (!indexPromise) {
    indexPromise = Promise.all([
      Model.collection.createIndex({ sku: 1, rowHash: 1 }, { unique: true, name: 'local_fitment_sku_row_unique' }),
      Model.collection.createIndex({ t: 1 }, { sparse: true, name: 'local_fitment_search_tokens' }),
    ])
      .catch((error) => { indexPromise = null; throw error; });
  }
  return indexPromise;
}

// Each SKU has up to 16 deterministic buckets. Tuples are stored once per bucket.
// $addToSet makes retries and repeated imports safe, including concurrent requests.
export async function importCompactFitmentBatch(Model, input) {
  if (!Array.isArray(input) || !input.length || input.length > FITMENT_BATCH_SIZE) {
    throw invalid('Provide between 1 and 500 fitment rows per batch.');
  }
  const records = [];
  for (const value of input) {
    let record;
    try { record = normalizeFitmentRecord(value); } catch (error) { throw invalid(error.message); }
    records.push(record);
  }
  await ensureIndex(Model);
  // Older imports used one document per row, with a SHA-256 of all eight fields.
  const legacyHashes = records.map(legacyHashFor);
  const legacy = await Model.collection.find(
    { $or: records.map((record, index) => ({ sku: record.sku, rowHash: legacyHashes[index] })) },
    { projection: { rowHash: 1 } },
  ).toArray();
  const existingLegacy = new Set(legacy.map((item) => item.rowHash));
  const groups = new Map();
  for (const [index, record] of records.entries()) {
    if (existingLegacy.has(legacyHashes[index])) continue;
    const tuple = toTuple(record);
    const rowHash = 'g:' + bucketFor(tuple);
    const key = JSON.stringify([record.sku, rowHash]);
    if (!groups.has(key)) groups.set(key, { sku: record.sku, rowHash, tuples: new Map() });
    groups.get(key).tuples.set(JSON.stringify(tuple), tuple);
  }
  const operations = [...groups.values()].map(({ sku, rowHash, tuples }) => ({
    updateOne: {
      filter: { sku, rowHash },
      update: { $addToSet: { a: { $each: [...tuples.values()] }, t: { $each: fitmentTokens([sku, ...[...tuples.values()].flat()]) } }, $setOnInsert: { v: 2 } },
      upsert: true,
    },
  }));
  if (operations.length) {
    try {
      await Model.collection.bulkWrite(operations, { ordered: false });
    } catch (error) {
      const errors = error.writeErrors || [];
      if (errors.length && errors.every((entry) => entry.code === 11000)) {
        await Model.collection.bulkWrite(operations, { ordered: false });
      } else throw error;
    }
  }
  return { processed: input.length };
}

// Apply staged edits atomically across compact buckets and older individual rows.
export async function changeCompactFitments(Model, sku, changes) {
  if (typeof sku !== 'string' || !sku.trim() || sku.length > 80 || !Array.isArray(changes) || !changes.length || changes.length > 100) {
    throw invalid('Provide a SKU and between 1 and 100 row changes.');
  }
  sku = sku.trim().toUpperCase();
  const normalize = (value) => {
    try { return normalizeFitmentRecord({ ...value, sku }); } catch (error) { throw invalid(error.message); }
  };
  const edits = changes.map((change) => {
    if (!change?.original || !Object.hasOwn(change, 'replacement')) throw invalid('Each change needs an original row and a replacement or null.');
    const original = normalize(change.original);
    const replacement = change.replacement === null ? null : normalize(change.replacement);
    return { original, replacement };
  });
  const ids = edits.map(({ original }) => legacyHashFor(original));
  if (new Set(ids).size !== ids.length) throw invalid('The same fitment row was changed more than once.');
  const actual = edits.filter(({ original, replacement }) => !replacement || legacyHashFor(original) !== legacyHashFor(replacement));
  if (!actual.length) return { updated: 0, deleted: 0 };
  await ensureIndex(Model);
  const session = await Model.startSession();
  try {
    await session.withTransaction(async () => {
      const originals = actual.map(({ original }) => original);
      const hashes = originals.map(legacyHashFor);
      const buckets = [...new Set(originals.map((record) => 'g:' + bucketFor(toTuple(record))))];
      const legacy = await Model.collection.find({ sku, rowHash: { $in: hashes } }, { session, projection: { rowHash: 1 } }).toArray();
      const groups = await Model.collection.find({ sku, rowHash: { $in: buckets } }, { session, projection: { rowHash: 1, a: 1 } }).toArray();
      const legacySet = new Set(legacy.map((item) => item.rowHash));
      const groupSets = new Map(groups.map((item) => [item.rowHash, new Set((item.a || []).map((tuple) => JSON.stringify(tuple)))]));
      for (const original of originals) {
        const tuple = toTuple(original);
        if (!legacySet.has(legacyHashFor(original)) && !groupSets.get('g:' + bucketFor(tuple))?.has(JSON.stringify(tuple))) {
          throw Object.assign(new Error('A fitment row changed or was deleted by someone else. Refresh and try again.'), { status: 409 });
        }
      }
      await Model.collection.deleteMany({ sku, rowHash: { $in: hashes } }, { session });
      const removals = originals.map((record) => {
        const tuple = toTuple(record);
        return { updateOne: { filter: { sku, rowHash: 'g:' + bucketFor(tuple) }, update: { $pull: { a: tuple } } } };
      });
      await Model.collection.bulkWrite(removals, { session, ordered: true });
      const replacements = actual.flatMap(({ replacement }) => replacement ? [replacement] : []);
      if (replacements.length) {
        const existing = await Model.collection.find({ sku, rowHash: { $in: replacements.map(legacyHashFor) } }, { session, projection: { rowHash: 1 } }).toArray();
        const existingHashes = new Set(existing.map((item) => item.rowHash));
        const additions = replacements.filter((record) => !existingHashes.has(legacyHashFor(record))).map((record) => {
          const tuple = toTuple(record);
          return { updateOne: { filter: { sku, rowHash: 'g:' + bucketFor(tuple) }, update: {
            $addToSet: { a: tuple, t: { $each: fitmentTokens([sku, ...tuple]) } }, $setOnInsert: { v: 2 },
          }, upsert: true } };
        });
        if (additions.length) await Model.collection.bulkWrite(additions, { session, ordered: true });
      }
      await Model.collection.deleteMany({ sku, rowHash: { $in: buckets }, a: { $size: 0 } }, { session });
      const touched = [...new Set([...buckets, ...replacements.map((record) => 'g:' + bucketFor(toTuple(record)))])];
      const current = await Model.collection.find({ sku, rowHash: { $in: touched } }, { session, projection: { a: 1 } }).toArray();
      if (current.length) await Model.collection.bulkWrite(current.map((group) => ({
        updateOne: { filter: { _id: group._id }, update: { $set: { t: fitmentTokens([sku, ...(group.a || []).flat()]), v: 2 } } },
      })), { session, ordered: true });
    });
    return {
      updated: actual.filter(({ replacement }) => replacement).length,
      deleted: actual.filter(({ replacement }) => !replacement).length,
    };
  } finally { await session.endSession(); }
}

// Read both compact buckets and previously imported individual documents.
export async function findCompactFitments(Model, sku, page = 1) {
  const legacyTuple = tupleFields.map((key) => ({ $ifNull: ['$' + key, ''] }));
  const [result] = await Model.collection.aggregate([
    { $match: { sku } },
    { $project: { entries: { $cond: [{ $isArray: '$a' }, '$a', [legacyTuple]] } } },
    { $unwind: '$entries' },
    { $group: { _id: '$entries' } },
    { $sort: { _id: 1 } },
    { $facet: {
      items: [{ $skip: (page - 1) * 100 }, { $limit: 100 }],
      count: [{ $count: 'total' }],
    } },
  ], { allowDiskUse: true }).toArray();
  return {
    sku, page, pageSize: 100, total: result?.count?.[0]?.total || 0,
    items: (result?.items || []).map(({ _id }) => Object.fromEntries(tupleFields.map((key, index) => [key, _id[index] || '']))),
  };
}
