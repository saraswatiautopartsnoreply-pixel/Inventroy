

async function readResponse(response) {
  if (response.status === 204) return null;
  const contentType = response.headers.get('content-type') || '';
  const result = contentType.includes('application/json') ? await response.json() : await response.blob();
  if (!response.ok) {
    const failure = new Error(result?.error || `Request failed (${response.status})`);
    failure.code = result?.code;
    failure.status = response.status;
    if (response.status === 401) window.dispatchEvent(new CustomEvent('stockroom:auth-expired', { detail: { code: result?.code, message: result?.error } }));
    throw failure;
  }
  return result;
}

export async function api(path, options = {}) {
  const isBinary = options.body instanceof Blob || options.body instanceof FormData || options.body instanceof ArrayBuffer;
  const headers = { Accept: 'application/json', ...(options.body && !isBinary ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', ...options, headers });
  return readResponse(response);
}

export async function conditionalApi(path, etag, signal) {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', signal, cache: 'no-store',
    headers: { Accept: 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) } });
  if (response.status === 304) return { etag, data: null };
  return { etag: response.headers.get('ETag'), data: await readResponse(response) };
}
