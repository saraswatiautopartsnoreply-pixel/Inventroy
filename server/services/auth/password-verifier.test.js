import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createPasswordVerifier } from './password-verifier.js';

test('verifies existing bcrypt hashes without blocking the caller', async () => {
  const verifier = createPasswordVerifier({ workers: 2 });
  const hash = bcrypt.hashSync('example-password', 4);
  try {
    assert.deepEqual(await Promise.all([
      verifier.verify('example-password', hash),
      verifier.verify('wrong-password', hash),
      verifier.verify('example-password', hash),
    ]), [true, false, true]);
  } finally { await verifier.close(); }
  await assert.rejects(verifier.verify('example-password', hash), { status: 503 });
});

test('bounds the password verification queue', async () => {
  const verifier = createPasswordVerifier({ workers: 1, maxQueued: 1 });
  const hash = bcrypt.hashSync('example-password', 4);
  try {
    const first = verifier.verify('example-password', hash);
    const second = verifier.verify('example-password', hash);
    await assert.rejects(verifier.verify('example-password', hash), { status: 503 });
    assert.deepEqual(await Promise.all([first, second]), [true, true]);
  } finally { await verifier.close(); }
});
