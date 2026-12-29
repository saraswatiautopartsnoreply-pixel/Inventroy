import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  archiveKey: { type: String, required: true, unique: true },
  token: { type: String, required: true, unique: true },
  type: { type: String, enum: ['sales', 'purchases'], required: true },
  recordId: { type: String, required: true },
  reference: { type: String, required: true },
  status: { type: String, enum: ['building', 'ready'], default: 'building' },
  storageFileId: String, storageFileName: String, sha256: String,
  storageLocation: { type: String, enum: ['default', 'invoice-public'], default: 'default' },
  qrBase: String, pdfFormat: Number,
  canonicalArchiveId: { type: mongoose.Schema.Types.ObjectId, ref: 'InvoiceArchive' },
  pendingDeletes: [{ fileId: String, fileName: String, _id: false }],
  expiresAt: { type: Date, required: true, index: true },
}, { timestamps: true, versionKey: false });

// Never use a TTL index here. The B2 file must be deleted before its metadata.
export const InvoiceArchive = mongoose.models.InvoiceArchive || mongoose.model('InvoiceArchive', schema);
