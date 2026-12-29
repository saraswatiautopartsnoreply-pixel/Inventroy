import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  reference: { type: String, required: true, unique: true },
  shareToken: { type: String, unique: true, sparse: true },
  upiId: { type: String, required: true },
  payeeName: { type: String, required: true },
  amountPaise: { type: Number, required: true, min: 1 },
  description: { type: String, required: true, maxlength: 255 },
  customerName: { type: String, default: '' },
  phone: { type: String, default: '' },
  warehouse: { type: String, default: '' },
  orderId: { type: String, default: '' },
  orderNumber: { type: String, default: '' },
  orderOwnerId: { type: String, default: '', index: true },
  status: { type: String, enum: ['pending', 'verified', 'cancelled'], default: 'pending', index: true },
  bankReference: { type: String },
  customerClaimedAt: Date,
  customerReferenceSuffix: { type: String, default: '' },
  createdById: { type: String, required: true },
  createdByName: { type: String, default: '' },
  verifiedById: String,
  verifiedAt: Date
}, { timestamps: true, versionKey: false });
schema.index({ bankReference: 1 }, { unique: true, sparse: true });
schema.index({ orderId: 1 }, { unique: true, partialFilterExpression: { status: 'pending', orderId: { $gt: '' } } });
schema.index({ createdAt: -1 });
export const UpiRequest = mongoose.models.UpiRequest || mongoose.model('UpiRequest', schema);
