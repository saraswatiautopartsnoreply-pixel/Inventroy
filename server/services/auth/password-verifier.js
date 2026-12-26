import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

const busyError = () => Object.assign(new Error('Sign-in is busy. Please try again shortly.'), { status: 503 });

// bcryptjs performs CPU work on the calling thread even with its async API.
// Keep a bounded number of comparisons off the HTTP event loop.
export function createPasswordVerifier({ workers = 4, maxQueued = 128 } = {}) {
  const limit = Math.max(1, Math.min(8, Math.floor(workers) || 1));
  const slots = new Set();
  const queue = [];
  let closed = false;

  function failSlot(slot, error) {
    if (!slots.delete(slot)) return;
    slot.job?.reject(error);
    slot.job = null;
    // A worker startup failure must not cause an unbounded restart loop.
    for (const job of queue.splice(0)) job.reject(error);
    void slot.worker.terminate().catch(() => {});
  }

  function dispatch() {
    while (queue.length && !closed) {
      let slot = [...slots].find(entry => !entry.job);
      if (!slot && slots.size < limit) {
        try {
          const worker = new Worker(new URL('./password-worker.js', import.meta.url));
          slot = { worker, job: null };
          slots.add(slot);
          worker.on('message', result => {
            const job = slot.job;
            if (!job) return;
            slot.job = null;
            worker.unref();
            if (result.error) job.reject(new Error(result.error));
            else job.resolve(result.matches === true);
            dispatch();
          });
          worker.on('error', error => failSlot(slot, error));
          worker.on('exit', code => {
            if (slots.has(slot)) failSlot(slot, new Error('Password verifier stopped (' + code + ').'));
          });
        } catch (error) {
          for (const job of queue.splice(0)) job.reject(error);
          return;
        }
      }
      if (!slot) return;
      slot.job = queue.shift();
      slot.worker.ref();
      try { slot.worker.postMessage({ password: slot.job.password, hash: slot.job.hash }); }
      catch (error) { failSlot(slot, error); }
    }
  }

  function verify(password, hash) {
    if (closed || queue.length >= maxQueued) return Promise.reject(busyError());
    return new Promise((resolve, reject) => {
      queue.push({ password, hash, resolve, reject });
      dispatch();
    });
  }

  async function close() {
    closed = true;
    const error = busyError();
    for (const job of queue.splice(0)) job.reject(error);
    const pending = [...slots];
    slots.clear();
    for (const slot of pending) slot.job?.reject(error);
    await Promise.all(pending.map(slot => slot.worker.terminate()));
  }
  return { verify, close };
}

const configuredWorkers = Number(process.env.PASSWORD_VERIFY_WORKERS);
const defaultWorkers = Math.min(4, Math.max(1, availableParallelism() - 1));
const verifier = createPasswordVerifier({
  workers: Number.isFinite(configuredWorkers) && configuredWorkers > 0 ? configuredWorkers : defaultWorkers,
});
export const verifyPassword = verifier.verify;
