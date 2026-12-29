// Preview with `node scripts/deduplicate-invoice-archives.mjs`.
// Add --apply to link identical private invoice copies. Requires Python and PyMuPDF.
import 'dotenv/config';
import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { InvoiceArchive } from '../server/models/InvoiceArchive.js';
import { Order } from '../server/models/Order.js';
import { PurchaseEntry } from '../server/models/PurchaseEntry.js';
import { Product } from '../server/models/Product.js';
import { SystemSetting } from '../server/models/SystemSetting.js';
import { invoiceSnapshot, renderInvoicePdf } from '../server/services/invoice-pdf.js';
import { downloadInvoiceFile } from '../server/storage/backblaze.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const apply = process.argv.includes('--apply');
const extract = `import sys,json,base64,fitz,re,hashlib
rows=json.load(sys.stdin)
for row in rows:
    doc=fitz.open(stream=base64.b64decode(row['pdf']),filetype='pdf')
    text='\\n'.join(page.get_text() for page in doc)
    text=re.sub(r'Verify and download this bill|Scan the QR code to open the archived PDF\\.|Digital invoice|Digital purchase record|Scan to view','',text)
    text=re.sub(r'\\s+',' ',text).strip()
    if not text: raise ValueError('Invoice text could not be extracted')
    row['fingerprint']=hashlib.sha256(text.encode()).hexdigest()
    del row['pdf']
print(json.dumps(rows))`;

try {
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, serverSelectionTimeoutMS: 8000 });
  const rows = await InvoiceArchive.find({ status: 'ready', canonicalArchiveId: { $exists: false },
    $or: [{ storageLocation: 'default' }, { storageLocation: { $exists: false } }] }).lean();
  const candidates = [];
  for (const row of rows) {
    if (!row.storageFileId || !row.sha256) continue;
    const response = await downloadInvoiceFile(row.storageFileId, 'default');
    const pdf = Buffer.from(await response.arrayBuffer());
    if (hash(pdf) !== row.sha256) throw new Error('Stored PDF integrity check failed.');
    candidates.push({ id: String(row._id), pdf: pdf.toString('base64') });
  }
  const parsed = spawnSync('python', ['-c', extract], { input: JSON.stringify(candidates), encoding: 'utf8', maxBuffer: 20_000_000 });
  if (parsed.status !== 0) throw new Error('PDF comparison requires Python with PyMuPDF. ' + (parsed.stderr || ''));
  const fingerprints = new Map(JSON.parse(parsed.stdout).map(row => [row.id, row.fingerprint]));
  const groups = new Map();
  for (const row of rows) {
    const fingerprint = fingerprints.get(String(row._id));
    if (!fingerprint) continue;
    const key = [row.type, row.recordId, row.reference, fingerprint].join(':');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  let duplicates = 0, linked = 0;
  for (const group of groups.values()) {
    group.sort((a, b) => +new Date(b.expiresAt) - +new Date(a.expiresAt));
    const [canonical, ...copies] = group;
    for (const copy of copies) {
      duplicates++;
      if (!apply) continue;
      const target = await InvoiceArchive.exists({ _id: canonical._id, status: 'ready', sha256: canonical.sha256 });
      if (!target) continue;
      const result = await InvoiceArchive.updateOne({ _id: copy._id, status: 'ready', sha256: copy.sha256, storageFileId: copy.storageFileId }, {
        $set: { canonicalArchiveId: canonical._id },
        $unset: { storageFileId: '', storageFileName: '', sha256: '' },
        $push: { pendingDeletes: { fileId: copy.storageFileId, fileName: copy.storageFileName } },
      });
      linked += result.modifiedCount;
    }
  }
  // Index matching current snapshots by content so future prints reuse the file
  // even when the app's public address changes. Leave unmatched historical bills alone.
  let indexed = 0;
  const settings = await SystemSetting.findOne({ key: 'global' }).lean();
  for (const row of rows) {
    const model = row.type === 'sales' ? Order : PurchaseEntry;
    const entry = await model.findById(row.recordId).lean();
    if (!entry) continue;
    const skus = [...new Set((entry.items?.length ? entry.items : [entry]).map(item => item.sku).filter(Boolean))];
    const catalog = new Map((await Product.find({ sku: { $in: skus } }).select('sku brand category').lean()).map(p => [p.sku, p]));
    for (const compact of [false, true]) {
      const snapshot = invoiceSnapshot(row.type, entry, settings?.invoiceProfile || {}, compact, catalog);
      const pdf = await renderInvoicePdf(snapshot, 'https://inventory.example/i/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/bill.pdf');
      const comparison = spawnSync('python', ['-c', extract], { input: JSON.stringify([{ id: String(row._id), pdf: pdf.toString('base64') }]), encoding: 'utf8' });
      if (comparison.status !== 0) throw new Error('PDF comparison failed.');
      const fingerprint = JSON.parse(comparison.stdout)[0].fingerprint;
      if (fingerprint !== fingerprints.get(String(row._id))) continue;
      const archiveKey = hash(JSON.stringify({ type: row.type, id: row.recordId, snapshot, location: 'default' }));
      if (apply && row.archiveKey !== archiveKey) {
        try {
          const result = await InvoiceArchive.updateOne({ _id: row._id, sha256: row.sha256, status: 'ready' }, { $set: { archiveKey } });
          indexed += result.modifiedCount;
        } catch (error) { if (error.code !== 11000) throw error; }
      }
      break;
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'preview', matchingCopies: duplicates, linked, indexed,
    note: apply ? 'The server cleanup worker removes superseded B2 files.' : 'No changes made.' }));
} finally { await mongoose.disconnect(); }
