import test from 'node:test';
import assert from 'node:assert/strict';
import { fitmentQueryTerms, fitmentTokens, matchesFitmentTerms } from './fitment-search.js';

test('matches case, brackets and punctuation in brand and chassis', () => {
  const values = ['MEYLE', 'AIR FILTER', 'MERCEDES-BENZ', 'CLK (C209)', '(123.283)'];
  for (const query of ['meyle (123283)', 'AIR filter c209', 'mercedesbenz 123.283']) {
    assert.equal(matchesFitmentTerms(fitmentQueryTerms(query), values), true, query);
  }
  assert.ok(fitmentTokens(values).includes('123283'));
});

test('requires every term in the same application and preserves model numbers', () => {
  const terms = fitmentQueryTerms('BMW 3 Series E90');
  assert.equal(matchesFitmentTerms(terms, ['BMW', '3 Series', 'E90']), true);
  assert.equal(matchesFitmentTerms(terms, ['BMW', '5 Series', 'E60']), false);
  assert.equal(matchesFitmentTerms(fitmentQueryTerms('MEYLE E90'), ['MANN', 'BMW', 'E90']), false);
});
