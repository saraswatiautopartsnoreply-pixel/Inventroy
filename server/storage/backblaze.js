import { createHash } from 'node:crypto';

const API_ROOT = 'https://api.backblazeb2.com/b2api/v4';
const authorizations = new Map();
const defaultConfig = () => ({ keyId: process.env.BACKBLAZE_KEY_ID, key: process.env.BACKBLAZE_APPLICATION_KEY, bucketId: process.env.BACKBLAZE_BUCKET_ID });
const invoiceConfig = () => ({ keyId: process.env.INVOICE_B2_KEY_ID, key: process.env.INVOICE_B2_APPLICATION_KEY, bucketId: process.env.INVOICE_B2_BUCKET_ID });

export const backblazeConfigured = () => Boolean(
  process.env.BACKBLAZE_KEY_ID
  && process.env.BACKBLAZE_APPLICATION_KEY
  && process.env.BACKBLAZE_BUCKET_ID,
);

async function getAuthorization(config = defaultConfig(), force = false) {
  if (!config.keyId || !config.key || !config.bucketId) throw new Error('Backblaze B2 storage is not configured on the server.');
  const cacheKey = config.keyId + ':' + config.bucketId;
  const cached = authorizations.get(cacheKey);
  if (!force && cached && Date.now() < cached.expiresAt) return cached.value;

  const credentials = Buffer.from(`${config.keyId}:${config.key}`).toString('base64');
  const response = await fetch(`${API_ROOT}/b2_authorize_account`, {
    headers: { Authorization: `Basic ${credentials}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Backblaze authorization failed (${response.status}). Check the bucket-restricted app key and its capabilities.`);
  const result = await response.json();
  // Backblaze returns the storage API URLs under apiInfo.storageApi.
  // Flatten them so upload/download helpers can use a consistent shape.
  const authorization = { ...result, ...(result.apiInfo?.storageApi || {}) };
  authorizations.set(cacheKey, { value: authorization, expiresAt: Date.now() + 20 * 60 * 60 * 1000 });
  return authorization;
}

async function apiRequest(path, options = {}, retried = false, config = defaultConfig()) {
  const auth = await getAuthorization(config, retried);
  const response = await fetch(`${auth.apiUrl}/b2api/v4/${path}`, {
    ...options,
    headers: { Authorization: auth.authorizationToken, Accept: 'application/json', ...(options.headers || {}) },
    signal: options.signal || AbortSignal.timeout(30_000),
  });
  if (response.status === 401 && !retried) {
    return apiRequest(path, options, true, config);
  }
  return { response, auth };
}

// Respect the application key's file-name restriction when choosing a storage path.
export function invoiceArchiveFileName(token, prefix = '', reference = 'invoice') {
  const folder = prefix && !'invoice-archives/'.startsWith(prefix) ? prefix : '';
  const name = String(reference || 'invoice').replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 180);
  return `${folder}invoice-archives/${token}/${name}.pdf`;
}

export async function resolveInvoiceArchiveFileName(token, reference, config = defaultConfig()) {
  const auth = await getAuthorization(config);
  const allowed = auth.allowed || {};
  const capabilities = allowed.capabilities || [];
  if (['readFiles', 'writeFiles', 'deleteFiles'].some(capability => !capabilities.includes(capability))
    || (allowed.buckets && !allowed.buckets.some(bucket => bucket.id === config.bucketId))) {
    throw Object.assign(new Error('The Backblaze key needs read, write and delete access to the configured bucket.'), { status: 503 });
  }
  return invoiceArchiveFileName(token, allowed.namePrefix || '', reference);
}

export async function uploadBackblazeMedia({ body, contentType, fileName }, config = defaultConfig()) {
  const sha1 = createHash('sha1').update(body).digest('hex');
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const { response: urlResponse } = await apiRequest(`b2_get_upload_url?bucketId=${encodeURIComponent(config.bucketId)}`, {}, false, config);
      if (!urlResponse.ok) throw new Error(`Backblaze could not prepare an upload (${urlResponse.status}).`);
      const uploadTarget = await urlResponse.json();
      const uploadResponse = await fetch(uploadTarget.uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: uploadTarget.authorizationToken,
          'X-Bz-File-Name': encodeURIComponent(fileName),
          'Content-Type': contentType,
          'X-Bz-Content-Sha1': sha1,
          'X-Bz-Info-Original': 'saraswati-inventory',
        },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      if (uploadResponse.ok) return uploadResponse.json();
      if (uploadResponse.status < 500) throw new Error(`Backblaze rejected the media upload (${uploadResponse.status}).`);
      lastError = new Error(`Backblaze upload server returned ${uploadResponse.status}.`);
    } catch (error) {
      lastError = error;
      if (error?.status && error.status < 500) throw error;
    }
  }
  throw lastError || new Error('Backblaze could not upload the media.');
}

export async function downloadBackblazeMedia(fileId, range = '', config = defaultConfig()) {
  const auth = await getAuthorization(config);
  const url = `${auth.downloadUrl}/b2api/v4/b2_download_file_by_id?fileId=${encodeURIComponent(fileId)}`;
  const response = await fetch(url, {
    headers: { Authorization: auth.authorizationToken, ...(range ? { Range: range } : {}) },
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw Object.assign(new Error('Backblaze media could not be downloaded.'), { status: response.status });
  return response;
}

export async function deleteBackblazeMedia(fileId, fileName, config = defaultConfig()) {
  if (!fileId || !fileName) return;
  const { response } = await apiRequest('b2_delete_file_version', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileId, fileName }),
  }, false, config);
  if (response.ok) return;
  const result = await response.json().catch(() => ({}));
  if (response.status === 404 || result.code === 'file_not_present') return;
  throw new Error(`Backblaze could not delete media (${response.status}).`);
}

// Public invoice storage uses a separate bucket and key, leaving packing media private.
export function invoiceStorageLocation() {
  if (!process.env.PUBLIC_INVOICE_B2_BASE_URL) return 'default';
  const config = invoiceConfig();
  if (!config.keyId || !config.key || !config.bucketId || config.bucketId === process.env.BACKBLAZE_BUCKET_ID) {
    throw Object.assign(new Error('Configure a separate public invoice B2 bucket and key.'), { status: 503 });
  }
  return 'invoice-public';
}

const locationConfig = location => location === 'invoice-public' ? invoiceConfig() : defaultConfig();
export const resolveInvoiceFileName = (token, reference, location) => resolveInvoiceArchiveFileName(token, reference, locationConfig(location));
export const uploadInvoiceFile = (file, location) => uploadBackblazeMedia(file, locationConfig(location));
export const downloadInvoiceFile = (fileId, location) => downloadBackblazeMedia(fileId, '', locationConfig(location));
export const deleteInvoiceFile = (fileId, fileName, location) => deleteBackblazeMedia(fileId, fileName, locationConfig(location));
