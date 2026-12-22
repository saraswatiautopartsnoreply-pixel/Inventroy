import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFitmentRecord, FitmentCsvParser } from '../../shared/fitment-csv.js';

test('each vehicle field can be saved independently with a SKU', () => {
  for (const field of ['make', 'model', 'year', 'chassis', 'kw', 'hp', 'ccm']) {
    const row = normalizeFitmentRecord({ sku: ' abc ', [field]: ' 2360 ' });
    assert.equal(row.sku, 'ABC');
    assert.equal(row[field], '2360');
  }
  assert.throws(() => normalizeFitmentRecord({ sku: 'ABC' }));
  assert.throws(() => normalizeFitmentRecord({ chassis: '2360' }));
  assert.throws(() => normalizeFitmentRecord({ sku: 'ABC', chassis: 'x'.repeat(161) }));
});

test('streaming CSV accepts a single vehicle column', () => {
  const parser = new FitmentCsvParser();
  const rows = parser.push('SKU,Chassis\nABC,2360', true);
  assert.equal(rows[0].chassis, '2360');
  assert.equal(rows[0].model, '');
  assert.throws(() => new FitmentCsvParser().push('SKU,Chassis\nABC,', true));
});
