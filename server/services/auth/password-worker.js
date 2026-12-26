import { parentPort } from 'node:worker_threads';
import bcrypt from 'bcryptjs';

parentPort.on('message', async ({ password, hash }) => {
  try {
    parentPort.postMessage({ matches: await bcrypt.compare(password, hash) });
  } catch {
    parentPort.postMessage({ error: 'Password verification failed.' });
  }
});
