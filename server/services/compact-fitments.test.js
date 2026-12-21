import test from 'node:test';
import assert from 'node:assert/strict';
import { FitmentCsvParser, readFitmentCsv } from '../../shared/fitment-csv.js';
import { changeCompactFitments, importCompactFitmentBatch } from './compact-fitments.js';

const header = 'SKU,Make,Model,Year,Chassis,KW,HP,CCM';
const row = { sku: 'AB-1', make: 'BMW', model: '3 Series', year: '2010', chassis: 'E90', kw: '100', hp: '136', ccm: '1995' };

test('streaming CSV handles boundaries inside quotes, CRLF and Unicode', async () => {
  const csv = '\uFEFF' + header + '\r\n ab-1 ,BMW,"3 Series, ""Touring"" é",2010,E90,100,136,1995\r\n';
  const chunks = [...csv];
  const records = [];
  for await (const record of readFitmentCsv(chunks)) records.push(record);
  assert.equal(records.length, 1);
  assert.equal(records[0].sku, 'AB-1');
  assert.equal(records[0].model, '3 Series, "Touring" é');
  const parser = new FitmentCsvParser();
  assert.throws(() => parser.push(header + '\nA,B,"C', true));
});

test('large files stream without retaining all rows', async () => {
  async function* chunks() {
    yield header + '\n';
    for (let i = 0; i < 400; i++) yield ('A,B,C,2010,E90,100,136,1995\n').repeat(500);
  }
  let count = 0;
  for await (const _record of readFitmentCsv(chunks())) count++;
  assert.equal(count, 200000);
});

test('rejects oversized batches and groups duplicate applications', async () => {
  let operations;
  const model = { collection: {
    createIndex: async () => {},
    find: () => ({ toArray: async () => [] }),
    bulkWrite: async (ops) => { operations = ops; },
  } };
  await assert.rejects(() => importCompactFitmentBatch(model, Array(501).fill(row)));
  assert.deepEqual(await importCompactFitmentBatch(model, [row, row]), { processed: 2 });
  assert.equal(operations.length, 1);
  assert.equal(operations[0].updateOne.update.$addToSet.a.$each.length, 1);
  assert.match(operations[0].updateOne.filter.rowHash, /^g:[0-9a-f]$/);
});

test('rejects invalid and repeated row edits before writing', async () => {
  await assert.rejects(() => changeCompactFitments({}, 'AB-1', []), { status: 400 });
  await assert.rejects(() => changeCompactFitments({}, 'AB-1', [{ original: row, replacement: { make: '' } }]), { status: 400 });
  await assert.rejects(() => changeCompactFitments({}, 'AB-1', [
    { original: row, replacement: null }, { original: row, replacement: null },
  ]), { status: 400 });
});
