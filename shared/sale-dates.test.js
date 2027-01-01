import test from 'node:test';
import assert from 'node:assert/strict';
import { indiaDay, validDay, parseSaleDates, effectiveInvoiceDay } from './sale-dates.js';

test('sale dates use India time and default the invoice date to the sale date', () => {
  const now = '2026-12-31T20:00:00Z';
  assert.equal(indiaDay(now), '2027-01-01');
  assert.deepEqual(parseSaleDates({}, now), { saleDate: '2027-01-01', invoiceIssueDate: '2027-01-01' });
  assert.deepEqual(parseSaleDates({ saleDate: '2026-12-25' }, now), { saleDate: '2026-12-25', invoiceIssueDate: '2026-12-25' });
  assert.deepEqual(parseSaleDates({ saleDate: '2026-12-25', invoiceIssueDate: '2026-12-30' }, now),
    { saleDate: '2026-12-25', invoiceIssueDate: '2026-12-30' });
  assert.equal(effectiveInvoiceDay({ createdAt: now }), '2027-01-01');
});

test('invalid and future dates are rejected', () => {
  assert.equal(validDay('2024-02-29'), true);
  assert.equal(validDay('2025-02-29'), false);
  assert.equal(validDay('2026-13-01'), false);
  assert.ok(parseSaleDates({ saleDate: '2027-01-02' }, '2027-01-01T00:00:00Z').error);
  assert.ok(parseSaleDates({ invoiceIssueDate: '2026-02-30' }, '2027-01-01T00:00:00Z').error);
});
