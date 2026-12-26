import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  number: { type: String, required: true, unique: true },
  type: { type: String, enum: ['credit', 'debit'], required: true },
  account: { type: String, enum: ['sales', 'purchases'], required: true },
  warehouse: { type: String, enum: ['KG', 'SPB', 'BG', 'PB'], required: true, index: true },
  amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  reference: { type: String, required: true, maxlength: 100 },
  reason: { type: String, required: true, maxlength: 500 },
  party: { type: String, maxlength: 160, default: '' },
  partyAccountId: { type: String, default: '', index: true },
  recordedById: { type: String, required: true },
  recordedByName: { type: String, required: true },
  reversesId: { type: String, default: undefined },
}, { timestamps: true, versionKey: false });
schema.index({ warehouse: 1, createdAt: -1 });
schema.index({ reversesId: 1 }, { unique: true, sparse: true });
export const TransactionNote = mongoose.models.TransactionNote || mongoose.model('TransactionNote', schema);
