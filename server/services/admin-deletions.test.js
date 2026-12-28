import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminDeletionService } from './admin-deletions.js';
import { AdminDeletion } from '../models/AdminDeletion.js';

const parentId = '111111111111111111111111';
const paymentId = '222222222222222222222222';
const actor = { id: 'admin', name: 'Admin' };
function fixture(t, overrides = {}) {
  const changes = [], audits = [];
  const parent = { _id: parentId, invoiceNumber: 'INV-1', total: 1000, amountPaid: 600,
    paymentLink: { id: '', status: '' }, creditPayments: [{ _id: paymentId, amount: 200, method: 'cash' }] };
  const Order = {
    findById: () => ({ session() { return this; }, lean: async () => parent }),
    updateOne: async (...args) => { changes.push(args); return { modifiedCount: 1 }; },
    exists: () => ({ session: async () => false }),
  };
  const session = { withTransaction: async fn => fn(), endSession: async () => {} };
  t.mock.method(AdminDeletion, 'create', async rows => { audits.push(...rows); return [{ _id: 'audit' }]; });
  const context = { Order, mongoose: { isValidObjectId: value => /^[a-f0-9]{24}$/.test(value || ''),
    startSession: async () => session }, ...overrides };
  return { service: createAdminDeletionService(context), changes, audits, parent };
}
test('requires a reason and rejects unknown types before writing', async t => {
  const { service, changes } = fixture(t);
  await assert.rejects(service.deleteRecord('sales', parentId, {}, actor), /reason/);
  await assert.rejects(service.deleteRecord('unknown', parentId, { reason: 'test' }, actor), /Unknown/);
  assert.equal(changes.length, 0);
});
test('removing a recorded sale payment recalculates the balance and audits it', async t => {
  const { service, changes, audits } = fixture(t);
  await service.deleteRecord('salePayments', parentId + ':creditPayments:' + paymentId, { reason: 'Duplicate' }, actor);
  assert.equal(changes[0][1].$set.amountPaid, 400);
  assert.equal(changes[0][1].$set.balanceDue, 600);
  assert.equal(changes[0][1].$set.paymentStatus, 'partial');
  assert.equal(audits[0].reason, 'Duplicate');
  assert.equal(audits[0].snapshot.amount, 200);
});
test('a payment cannot be removed while an active link exists', async t => {
  const { service, parent, changes } = fixture(t);
  parent.paymentLink = { id: 'plink_123', status: 'created' };
  await assert.rejects(service.deleteRecord('salePayments', parentId + ':creditPayments:' + paymentId,
    { reason: 'Duplicate' }, actor), /active Razorpay/);
  assert.equal(changes.length, 0);
});
test('a linked party cannot be deleted', async t => {
  const linked = { exists: () => ({ session: async () => true }) };
  const PartyAccount = { findById: () => ({ session() { return this; }, lean: async () => ({ _id: parentId }) }) };
  const { service, audits } = fixture(t, { PartyAccount, Order: linked });
  await assert.rejects(service.deleteRecord('parties', parentId, { reason: 'Duplicate' }, actor), /linked/);
  assert.equal(audits.length, 0);
});
