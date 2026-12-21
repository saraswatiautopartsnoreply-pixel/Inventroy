import { readFitmentCsv } from '../shared/fitment-csv.js';

export const FITMENT_BATCH_SIZE = 500;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stopped = () => Object.assign(new Error('Import paused. Select the same file to resume.'), { paused: true });

async function* fileChunks(file) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function checkpointKey(file) {
  const sample = new Uint8Array(await new Blob([file.slice(0, 65536), file.slice(Math.max(0, file.size - 65536))]).arrayBuffer());
  let digest;
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', sample));
    digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  } else {
    let hash = 2166136261;
    for (const byte of sample) hash = Math.imul(hash ^ byte, 16777619);
    digest = String(hash >>> 0);
  }
  return 'fitment-import:v1:' + JSON.stringify([file.name, file.size, file.lastModified, digest]);
}

function readCheckpoint(key) {
  try { return Number(JSON.parse(localStorage.getItem(key))?.completed) || 0; } catch { return 0; }
}
function saveCheckpoint(key, completed) {
  try { localStorage.setItem(key, JSON.stringify({ completed })); } catch { /* Storage may be disabled. */ }
}
function clearCheckpoint(key) {
  try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
}

async function sendBatch(api, records, isStopped) {
  for (let attempt = 0; ; attempt++) {
    if (isStopped()) throw stopped();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      return await api('/local-fitments/import', {
        method: 'POST', body: JSON.stringify({ records }), signal: controller.signal,
      });
    } catch (error) {
      const canSplit = !error.status || [408, 413, 500, 502, 503, 504].includes(error.status);
      if (canSplit && records.length > 50 && (error.status === 413 || attempt >= 1)) {
        const middle = Math.ceil(records.length / 2);
        await sendBatch(api, records.slice(0, middle), isStopped);
        await sendBatch(api, records.slice(middle), isStopped);
        return;
      }
      const retryable = !error.status || [408, 429, 500, 502, 503, 504].includes(error.status);
      if (!retryable || attempt >= 4) throw error;
    } finally { clearTimeout(timeout); }
    await delay(Math.min(1000 * 2 ** attempt, 12000));
  }
}

// Validate the entire file before writing. Both passes stream from disk.
export async function importFitmentFile(file, api, onProgress, isStopped) {
  const key = await checkpointKey(file);
  let total = 0;
  onProgress({ stage: 'checking', completed: 0, total: 0 });
  for await (const _record of readFitmentCsv(fileChunks(file))) {
    if (isStopped()) throw stopped();
    total++;
    if (total % 5000 === 0) {
      onProgress({ stage: 'checking', completed: total, total: 0 });
      await delay(0);
    }
  }
  let completed = readCheckpoint(key);
  if (!Number.isSafeInteger(completed) || completed < 0 || completed > total) completed = 0;
  let position = 0;
  let batch = [];
  onProgress({ stage: 'importing', completed, total });
  const flush = async () => {
    await sendBatch(api, batch, isStopped);
    completed += batch.length;
    saveCheckpoint(key, completed);
    batch = [];
    onProgress({ stage: 'importing', completed, total });
    await delay(0);
  };
  for await (const record of readFitmentCsv(fileChunks(file))) {
    if (isStopped()) throw stopped();
    position++;
    if (position <= completed) continue;
    batch.push(record);
    if (batch.length === FITMENT_BATCH_SIZE) await flush();
  }
  if (batch.length) await flush();
  clearCheckpoint(key);
  onProgress({ stage: 'complete', completed, total });
  return { completed, total };
}
