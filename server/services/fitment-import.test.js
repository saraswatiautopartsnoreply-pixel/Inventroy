import test from 'node:test';
import assert from 'node:assert/strict';
import { importFitmentFile } from '../../src/fitment-import.js';

test('an interrupted upload resumes after the last acknowledged batch', async () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const csv = 'SKU,Make,Model,Year,Chassis,KW,HP,CCM\n' +
    Array.from({ length: 1100 }, (_, index) => 'S' + index + ',BMW,3 Series,2010,E90,100,136,1995\n').join('');
  const file = new File([csv], 'fitments.csv', { lastModified: 123 });
  const sent = [];
  const failSecond = async (_path, options) => {
    const records = JSON.parse(options.body).records;
    if (sent.length) throw Object.assign(new Error('Bad request'), { status: 400 });
    sent.push(...records);
    return { processed: records.length };
  };
  await assert.rejects(() => importFitmentFile(file, failSecond, () => {}, () => false));
  assert.equal(sent.length, 500);
  assert.equal(storage.size, 1);
  const resume = async (_path, options) => {
    const records = JSON.parse(options.body).records;
    sent.push(...records);
    return { processed: records.length };
  };
  assert.deepEqual(await importFitmentFile(file, resume, () => {}, () => false), { completed: 1100, total: 1100 });
  assert.equal(sent.length, 1100);
  assert.equal(new Set(sent.map((record) => record.sku)).size, 1100);
  assert.equal(storage.size, 0);
  delete globalThis.localStorage;
});

test('invalid CSV is rejected before any upload', async () => {
  globalThis.localStorage = { getItem: () => null };
  let calls = 0;
  const file = new File(['SKU,Make,Model,Year,Chassis,KW,HP,CCM\nA,B,C,1,2,3,4,5\nbad,row'], 'bad.csv');
  await assert.rejects(() => importFitmentFile(file, async () => { calls++; }, () => {}, () => false));
  assert.equal(calls, 0);
  delete globalThis.localStorage;
});

test('oversized requests are split into smaller batches', async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const csv = 'SKU,Make,Model,Year,Chassis,KW,HP,CCM\n' + ('A,B,C,1,2,3,4,5\n').repeat(500);
  const sizes = [];
  await importFitmentFile(new File([csv], 'split.csv'), async (_path, options) => {
    const size = JSON.parse(options.body).records.length;
    if (size > 125) throw Object.assign(new Error('Too large'), { status: 413 });
    sizes.push(size);
  }, () => {}, () => false);
  assert.deepEqual(sizes, [125, 125, 125, 125]);
  delete globalThis.localStorage;
});
