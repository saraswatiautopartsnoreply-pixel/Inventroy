import test from 'node:test';
import assert from 'node:assert/strict';
import { saveWithOrderReferences } from './order-references.js';

test('retries only colliding generated references', async () => {
  const order = { orderNumber: 'SO-old', invoiceNumber: 'INV-old' };
  let attempts = 0;
  const result = await saveWithOrderReferences(order, prefix => prefix + '-new', async () => {
    if (++attempts === 1) throw Object.assign(new Error('duplicate'), { code: 11000, keyPattern: { invoiceNumber: 1 } });
    return order;
  });
  assert.equal(attempts, 2);
  assert.deepEqual(result, { orderNumber: 'SO-old', invoiceNumber: 'INV-new' });
});

test('does not retry external order or unrelated unique keys', async () => {
  for (const key of ['orderNumber', 'wooCommerceId']) {
    const error = Object.assign(new Error('duplicate'), { code: 11000, keyPattern: { [key]: 1 } });
    let attempts = 0;
    await assert.rejects(saveWithOrderReferences({}, () => '', async () => {
      attempts++;
      throw error;
    }, { generatedOrderNumber: false }), error);
    assert.equal(attempts, 1);
  }
});

test('stops retrying after three collisions', async () => {
  let attempts = 0;
  await assert.rejects(saveWithOrderReferences({}, () => 'new', async () => {
    attempts++;
    throw Object.assign(new Error('duplicate'), { code: 11000, keyPattern: { orderNumber: 1 } });
  }));
  assert.equal(attempts, 3);
});
