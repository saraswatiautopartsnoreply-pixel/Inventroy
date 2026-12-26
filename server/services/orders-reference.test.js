import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createOrderServices } from './orders.js';

test('new references use a long random suffix and preserve the date and prefix', () => {
  const { createOrderNumber } = createOrderServices({ randomBytes }, {}, {});
  const references = Array.from({ length: 10000 }, () => createOrderNumber('INV'));
  assert.ok(references.every(reference => /^INV-\d{8}-[0-9A-F]{16}$/.test(reference)));
  assert.equal(new Set(references).size, references.length);
  assert.match(createOrderNumber('SO'), /^SO-\d{8}-[0-9A-F]{16}$/);
});
