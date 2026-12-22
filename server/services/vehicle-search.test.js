import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesVehicle, findVehicleSkus } from './vehicle-search.js';
const row = { make: 'MERCEDES-BENZ', model: 'E-Class (W124) 230 CE', year: '1987-03 - 1993-06', chassis: '(124.043)', ccm: '2298', hp: '136', kw: '100' };
test('vehicle fields normalize punctuation and case, and match year ranges and engine units', () => {
 assert.equal(matchesVehicle(row, { make: 'mercedes benz', model: '(w124)', year: '1988', chassis: '124043', engine: '136 HP' }), true);
 assert.equal(matchesVehicle(row, { year: '1986' }), false);
 assert.equal(matchesVehicle(row, { engine: '136 kw' }), false);
 assert.equal(matchesVehicle(row, { engine: '2298 cc' }), true);
 assert.equal(matchesVehicle(row, { model: 'BMW' }), false);
});
test('all vehicle fields must match the same application; cache reuses lookup', async () => {
 let reads = 0;
 const fake = { collection: { findOne: async () => null, find: () => { reads++; return { batchSize: () => (async function* () {
 yield { sku: 'wrong', a: [['BMW', '5'], ['AUDI', '3']] };
 yield { sku: 'right', a: [['BMW', '3']] };
 })() }; } } };
 const filters = { make: 'BMW', model: '3' };
 assert.deepEqual(await findVehicleSkus(fake, filters, 'test-1'), ['right']);
 assert.deepEqual(await findVehicleSkus(fake, filters, 'test-1'), ['right']);
 assert.equal(reads, 1);
 await findVehicleSkus(fake, filters, 'test-2');
 assert.equal(reads, 2);
});
