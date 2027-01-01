import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true, maxlength: 160 },
  nameKey: { type: String, required: true, unique: true },
  identityKey: { type: String, required: true, unique: true },
  type: { type: String, enum: ['customer', 'supplier', 'both', 'other'], required: true },
  phone: { type: String, maxlength: 40, default: '' },
  email: { type: String, maxlength: 200, default: '' },
  contactPerson: { type: String, maxlength: 160, default: '' },
  paymentTerms: { type: String, maxlength: 200, default: '' },
  creditLimitPaise: { type: Number, default: null, min: 0 },
  creditVersion: { type: Number, default: 0 },
  gstin: { type: String, maxlength: 15, default: '' },
  address: { type: String, maxlength: 500, default: '' },
  notes: { type: String, maxlength: 1000, default: '' },
  active: { type: Boolean, default: true },
  createdById: String,
}, { timestamps: true, versionKey: false });
schema.index({ active: 1, type: 1, nameKey: 1 });
export const PartyAccount = mongoose.models.PartyAccount || mongoose.model('PartyAccount', schema);

const postingSchema = new mongoose.Schema({
  accountId: { type: String, required: true, index: true },
  warehouse: { type: String, enum: ['KG', 'SPB', 'BG', 'PB'], required: true },
  date: { type: Date, required: true },
  side: { type: String, enum: ['debit', 'credit'], required: true },
  amountPaise: { type: Number, required: true, min: 1 },
  kind: { type: String, enum: ['opening', 'adjustment', 'reversal', 'receipt', 'payment', 'sales_return', 'purchase_return'], required: true },
  method: { type: String, enum: ['', 'cash', 'bank_transfer', 'upi', 'card'], default: '' },
  returnItem: { sourceType: String, sourceId: String, lineIndex: Number, sku: String, quantity: Number },
  returnInvoiceNumber: { type: String, default: undefined },
  reference: { type: String, required: true, maxlength: 100 },
  reason: { type: String, required: true, maxlength: 500 },
  requestId: { type: String, required: true, unique: true },
  reversesId: { type: String, default: undefined },
  reversedKind: { type: String, default: '' },
  createdById: String, createdByName: String,
}, { timestamps: true, versionKey: false });
postingSchema.index({ accountId: 1, warehouse: 1, date: 1 });
postingSchema.index({ returnInvoiceNumber: 1 }, { unique: true, sparse: true });
postingSchema.index({ reversesId: 1 }, { unique: true, sparse: true });
export const PartyPosting = mongoose.models.PartyPosting || mongoose.model('PartyPosting', postingSchema);
