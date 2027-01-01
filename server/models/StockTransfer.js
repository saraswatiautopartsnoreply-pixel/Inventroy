import mongoose from 'mongoose';

const allocation = new mongoose.Schema({ rack: String, quantity: Number }, { _id: false });
const line = new mongoose.Schema({
  productId: { type: String, required: true }, sku: String, brand: String, name: String,
  unit: String, quantity: { type: Number, required: true, min: 1 },
  destinationRack: { type: String, default: '' }, allocations: [allocation],
}, { _id: false });

const schema = new mongoose.Schema({
  number: { type: String, required: true, unique: true },
  source: { type: String, required: true, index: true },
  destination: { type: String, required: true, index: true },
  items: { type: [line], required: true },
  status: { type: String, enum: ['pending', 'received', 'rejected', 'cancelled'], default: 'pending', index: true },
  note: { type: String, default: '' }, reviewNote: { type: String, default: '' },
  createdById: String, createdByName: String, reviewedById: String, reviewedByName: String, reviewedAt: Date,
}, { timestamps: true, versionKey: false });
schema.index({ destination: 1, status: 1, createdAt: -1 });
schema.index({ source: 1, createdAt: -1 });
export const StockTransfer = mongoose.models.StockTransfer || mongoose.model('StockTransfer', schema);
