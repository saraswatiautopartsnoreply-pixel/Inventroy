import mongoose from 'mongoose';

const localFitmentSchema = new mongoose.Schema({
  sku: { type: String, required: true, maxlength: 80 },
  make: { type: String, required: true, maxlength: 120 },
  model: { type: String, required: true, maxlength: 240 },
  year: { type: String, maxlength: 100, default: '' },
  chassis: { type: String, maxlength: 160, default: '' },
  kw: { type: String, maxlength: 40, default: '' },
  hp: { type: String, maxlength: 40, default: '' },
  ccm: { type: String, maxlength: 40, default: '' },
  rowHash: { type: String, required: true },
  sourceFile: { type: String, maxlength: 160, default: '' },
  importedAt: { type: Date, default: Date.now },
}, { versionKey: false, collection: 'local_fitments' });

localFitmentSchema.index({ sku: 1, rowHash: 1 }, { unique: true, name: 'local_fitment_sku_row_unique' });

export const LocalFitment = mongoose.models.LocalFitment || mongoose.model('LocalFitment', localFitmentSchema);
