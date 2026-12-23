import test from 'node:test';
import assert from 'node:assert/strict';
import { splitOeNumbers, runWithConcurrency } from '../../shared/oe-numbers.js';

test('splits OE alternatives without changing internal spaces or punctuation', () => {
  assert.deepEqual(splitOeNumbers(['LX752; LX-752 ; A 611 094 00 04', 'lx752| , 613 094 00 04']),
    ['LX752', 'LX-752', 'A 611 094 00 04', '613 094 00 04']);
  assert.deepEqual(splitOeNumbers(null), []);
});

test('limits concurrent lookups and stops scheduling when closed', async () => {
  let active = 0;
  let maximum = 0;
  let current = true;
  const started = [];
  await runWithConcurrency(['A', 'B', 'C', 'D'], 2, async value => {
    started.push(value);
    maximum = Math.max(maximum, ++active);
    await Promise.resolve();
    current = false;
    active--;
  }, () => current);
  assert.equal(maximum, 2);
  assert.deepEqual(started, ['A', 'B']);
});
