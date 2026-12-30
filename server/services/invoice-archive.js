import { createHash, randomBytes } from 'node:crypto';
import { InvoiceArchive } from '../models/InvoiceArchive.js';
import { renderInvoicePdf } from './invoice-pdf.js';

const digest = value => createHash('sha256').update(value).digest('hex');

// Optional native B2 URL for an explicitly configured public invoice bucket.
export function publicBackblazeInvoiceUrl(fileName, base = process.env.PUBLIC_INVOICE_B2_BASE_URL) {
  if (!base) return null;
  let url;
  try { url = new URL(base); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:' || !/^f\d+\.backblazeb2\.com$/i.test(url.hostname)
    || !/^\/file\/[A-Za-z0-9-]+\/?$/.test(url.pathname) || url.username || url.password || url.search || url.hash || url.port) {
    throw Object.assign(new Error('The public Backblaze invoice base URL is invalid.'), { status: 503 });
  }
  return url.origin + url.pathname.replace(/\/$/, '') + '/' + fileName.split('/').map(encodeURIComponent).join('/');
}

export function invoiceExpiry(start = new Date()) {
  const result = new Date(start);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 6);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export function invoicePublicOrigin(req, production = false, env = process.env) {
  const configured = env.PUBLIC_INVOICE_BASE_URL || env.RENDER_EXTERNAL_URL;
  const origin = req.get('origin');
  const host = req.get('host');
  const candidate = origin || configured || (host && (production ? 'https://' : 'http://') + host);
  const valid = value => {
    try {
      const url = new URL(value);
      if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !production)) return null;
      return url;
    } catch { return null; }
  };
  if (env.PUBLIC_INVOICE_BASE_URL) return valid(env.PUBLIC_INVOICE_BASE_URL)?.origin || null;
  const url = valid(candidate);
  const configuredUrl = valid(configured);
  if (!url) return configuredUrl?.origin || null;
  if (production && url.host !== host && url.origin !== configuredUrl?.origin) return configuredUrl?.origin || null;
  return url.origin;
}

async function verifyPublicPdf(directUrl) {
  if (!directUrl) return;
  try {
    const response = await fetch(directUrl, { headers: { Range: 'bytes=0-4' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    const prefix = Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString();
    if (!response.ok || prefix !== '%PDF-') throw new Error('Public PDF unavailable');
  } catch (cause) {
    throw Object.assign(new Error('The configured Backblaze URL cannot be opened publicly. Check the invoice bucket URL and access settings.'), { status: 502, cause });
  }
}

export async function createInvoiceArchive({ type, id, snapshot, origin, storage, Archive = InvoiceArchive, render = renderInvoicePdf, now = new Date() }) {
  const publicBase = process.env.PUBLIC_INVOICE_B2_BASE_URL || '';
  if (!origin && !publicBase) throw Object.assign(new Error('A public HTTPS invoice address is required.'), { status: 400 });
  if (!storage.configured()) throw Object.assign(new Error('Backblaze B2 is not configured for invoice archives.'), { status: 503 });
  // The document content identifies an archive. Host and PDF layout changes should
  // never create a second stored bill for the same content.
  const archiveKey = digest(JSON.stringify({ type, id, snapshot, location: storage.location || 'default' }));
  const pdfFormat = 6;
  const qrBase = publicBase || origin;
  let existing = await Archive.findOne({ archiveKey }).lean();
  if (!existing) {
    const legacyKeys = [2, 3].map(format => digest(JSON.stringify({ format, type, id, snapshot, origin, publicBase, location: storage.location })));
    existing = await Archive.findOne({ archiveKey: { $in: legacyKeys } }).lean();
  }
  if (existing?.canonicalArchiveId) existing = await Archive.findById(existing.canonicalArchiveId).lean();
  if (existing) {
    if (existing.status !== 'ready' || +new Date(existing.expiresAt) <= +now) {
      throw Object.assign(new Error('This archive is being prepared or expired. Please retry shortly.'), { status: 409 });
    }
    if (existing.qrBase === qrBase && existing.pdfFormat === pdfFormat) return existing;
    // Refresh the PDF in the same archive when the QR address or layout changes.
    // A new B2 version is uploaded before the old version is removed.
    const locked = await Archive.findOneAndUpdate({ _id: existing._id, status: 'ready' },
      { $set: { status: 'building', archiveKey } }, { new: true }).lean().catch(error => {
      if (error.code === 11000) return null;
      throw error;
    });
    if (!locked) throw Object.assign(new Error('This archive is being prepared. Please retry shortly.'), { status: 409 });
    let uploaded, fileName;
    try {
      fileName = storage.resolveFileName ? await storage.resolveFileName(existing.token, snapshot.reference) : existing.storageFileName;
      const directUrl = publicBackblazeInvoiceUrl(fileName, publicBase);
      const pdf = await render(snapshot, directUrl || origin + '/i/' + existing.token + '/bill.pdf');
      uploaded = await storage.upload({ body: pdf, contentType: 'application/pdf', fileName });
      await verifyPublicPdf(directUrl);
      const previous = { fileId: existing.storageFileId, fileName: existing.storageFileName };
      const update = { status: 'ready', storageFileId: uploaded.fileId, storageFileName: fileName,
        sha256: digest(pdf), qrBase, pdfFormat };
      await Archive.updateOne({ _id: existing._id }, { $set: update, ...(previous.fileId ? { $push: { pendingDeletes: previous } } : {}) });
      if (previous.fileId) {
        try {
          await storage.delete(previous.fileId, previous.fileName);
          await Archive.updateOne({ _id: existing._id }, { $pull: { pendingDeletes: { fileId: previous.fileId } } });
        } catch { /* The cleanup worker will retry. */ }
      }
      return { ...existing, ...update, archiveKey };
    } catch (error) {
      if (uploaded?.fileId) {
        try { await storage.delete(uploaded.fileId, fileName); }
        catch { await Archive.updateOne({ _id: existing._id }, { $push: { pendingDeletes: { fileId: uploaded.fileId, fileName } } }); }
      }
      await Archive.updateOne({ _id: existing._id }, { $set: { status: 'ready' } });
      throw error;
    }
  }
  const token = randomBytes(24).toString('base64url');
  const expiresAt = invoiceExpiry(now);
  let row;
  try {
    row = await Archive.create({ archiveKey, token, type, recordId: id, reference: snapshot.reference || id, expiresAt });
  } catch (error) {
    if (error.code === 11000) throw Object.assign(new Error('This archive is being prepared. Please retry shortly.'), { status: 409 });
    throw error;
  }
  let uploaded, fileName;
  try {
    fileName = storage.resolveFileName ? await storage.resolveFileName(token, snapshot.reference)
      : 'invoice-archives/' + token + '/' + String(snapshot.reference || 'invoice').replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 180) + '.pdf';
    const directUrl = publicBackblazeInvoiceUrl(fileName, publicBase);
    let pdf;
    try { pdf = await render(snapshot, directUrl || origin + '/i/' + token + '/bill.pdf'); }
    catch (cause) {
      throw Object.assign(new Error('The invoice PDF could not be generated. Please try again or print without QR.'), { status: 500, cause });
    }
    try { uploaded = await storage.upload({ body: pdf, contentType: 'application/pdf', fileName }); }
    catch (cause) {
      throw Object.assign(new Error('Backblaze could not store the QR bill. Check the server bucket permissions and try again, or print without QR.'), { status: 502, cause });
    }
    await verifyPublicPdf(directUrl);
    const update = { status: 'ready', storageFileId: uploaded.fileId, storageFileName: fileName, storageLocation: storage.location || 'default', sha256: digest(pdf), qrBase, pdfFormat };
    await Archive.updateOne({ _id: row._id }, { $set: update });
    return { ...row.toObject(), ...update };
  } catch (error) {
    if (uploaded?.fileId) {
      try { await storage.delete(uploaded.fileId, fileName); }
      catch {
        // Preserve the file identity so the cleanup worker can retry.
        await Archive.updateOne({ _id: row._id }, { $set: { storageFileId: uploaded.fileId, storageFileName: fileName, storageLocation: storage.location || 'default', expiresAt: now } });
        throw error;
      }
    }
    await Archive.deleteOne({ _id: row._id });
    throw error;
  }
}

export async function readVerifiedInvoice(row, download) {
  const response = await download(row.storageFileId, row.storageLocation || 'default');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== row.sha256) throw new Error('Stored invoice integrity check failed.');
  return bytes;
}

export async function sweepExpiredInvoiceArchives({ Archive = InvoiceArchive, deleteFile, now = new Date() }) {
  const pending = await Archive.find({ 'pendingDeletes.0': { $exists: true } }).limit(100).lean();
  for (const row of pending) {
    for (const file of row.pendingDeletes || []) {
      try {
        await deleteFile(file.fileId, file.fileName, row.storageLocation || 'default');
        await Archive.updateOne({ _id: row._id }, { $pull: { pendingDeletes: { fileId: file.fileId } } });
      } catch (error) { console.warn('Invoice version cleanup will retry:', error.message); }
    }
  }
  const expired = await Archive.find({ expiresAt: { $lte: now } }).limit(100).lean();
  for (const row of expired) {
    try {
      for (const file of row.pendingDeletes || []) await deleteFile(file.fileId, file.fileName, row.storageLocation || 'default');
      if (row.storageFileId) await deleteFile(row.storageFileId, row.storageFileName, row.storageLocation || 'default');
      await Archive.deleteOne({ _id: row._id });
    } catch (error) { console.warn('Invoice archive cleanup will retry:', error.message); }
  }
}
