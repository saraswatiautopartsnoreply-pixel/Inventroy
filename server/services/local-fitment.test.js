import test from 'node:test';
import assert from 'node:assert/strict';
import { importLocalFitments, localFitmentSku, parseLocalFitmentCsv } from './local-fitment.js';

const header = 'SKU,Make,Model,Year,Chassis,KW,HP,CCM';

test('parses CSV with BOM, quoted fields, escaped quotes and duplicate rows', () => {
  const csv = '\uFEFF' + header + '\r\n ab-1 ,BMW,"3 Series, ""Touring""",2010-2015,E90,100,136,1995\r\n' +
    'AB-1,BMW,"3 Series, ""Touring""",2010-2015,E90,100,136,1995\r\n';
  const rows = parseLocalFitmentCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sku, 'AB-1');
  assert.equal(rows[0].model, '3 Series, "Touring"');
  assert.equal(rows[0].rowHash.length, 64);
  assert.equal(localFitmentSku(' ab-1 '), 'AB-1');
});

test('rejects incomplete headers, malformed rows and unclosed quotes', () => {
  assert.throws(() => parseLocalFitmentCsv('SKU\nA'));
  assert.throws(() => parseLocalFitmentCsv(header + '\nA,B,C'));
  assert.throws(() => parseLocalFitmentCsv(header + '\nA,B,"C'));
  assert.throws(() => parseLocalFitmentCsv(header + '\n,B,C,1,2,3,4,5'));
});

test('imports with insert-only upserts keyed by SKU and row hash', async () => {
  const rows = parseLocalFitmentCsv(header + '\nA,B,C,1,2,3,4,5');
  let operations;
  const model = {
    createIndexes: async () => {},
    bulkWrite: async (ops) => { operations = ops; return { upsertedCount: 1 }; },
  };
  assert.deepEqual(await importLocalFitments(model, rows, 'folder/source.csv'), { inserted: 1, existing: 0, rows: 1 });
  assert.deepEqual(operations[0].updateOne.filter, { sku: 'A', rowHash: rows[0].rowHash });
  assert.equal(operations[0].updateOne.update.$setOnInsert.sourceFile, 'source.csv');
  assert.equal(operations[0].updateOne.upsert, true);
});

test('accepts a single vehicle field with a SKU', () => {
  const [row] = parseLocalFitmentCsv('SKU,Chassis\nABC,2360');
  assert.equal(row.chassis, '2360');
  assert.equal(row.make, '');
  assert.equal(row.model, '');
  assert.throws(() => parseLocalFitmentCsv('SKU,Chassis\nABC,'));
});
