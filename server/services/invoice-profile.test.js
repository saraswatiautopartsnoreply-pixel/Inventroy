import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceProfileInput } from './invoice-profile.js';

test('normalizes invoice business details and supports an empty profile', () => {
  assert.equal(invoiceProfileInput({ legalName: '  Saraswati  ', gstin: '07abcde1234f1z5' }).value.gstin, '07ABCDE1234F1Z5');
  assert.equal(invoiceProfileInput({ legalName: '  Saraswati  ' }).value.legalName, 'Saraswati');
  assert.equal(invoiceProfileInput({}).value.address, '');
});

test('rejects malformed invoice business details', () => {
  for (const value of [null, [], { gstin: '123' }, { stateCode: 'X1' }, { email: 'invalid' }, { legalName: 'a'.repeat(161) }])
    assert.ok(invoiceProfileInput(value).error);
});
