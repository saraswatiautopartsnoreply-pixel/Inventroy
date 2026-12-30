import test from 'node:test';
import assert from 'node:assert/strict';
import { productLookupAction } from './product-lookup.js';

test('routes a catalog lookup to creation, editing, or selection', () => {
  assert.equal(productLookupAction({ total: 0, items: [] }), 'new');
  assert.equal(productLookupAction({ total: 1, items: [{ id: 'p1' }] }), 'edit');
  assert.equal(productLookupAction({ total: 2, items: [{ id: 'p1' }, { id: 'p2' }] }), 'choose');
  assert.equal(productLookupAction({ total: 1, items: [{ id: 'p1' }] }, 2), 'choose');
  assert.throws(() => productLookupAction({ items: [] }));
  assert.equal(productLookupAction({ total: 0, items: [{ id: 'p1' }] }), 'choose');
});
