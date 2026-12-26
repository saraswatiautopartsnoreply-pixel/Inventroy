import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  number: { type: String, required: true, unique: true },
  sku: { type: String, required: true }, brand: { type: String, required: true },
  name: String, category: String, unit: String, oe: [String], gstRate: Number, sellingPrice: Number,
  items: [{ sku: String, brand: String, name: String, category: String, unit: String, oe: [String], gstRate: Number,
    quantity: Number, unitCost: Number, customerQuantity: Number, customerUnitPrice: Number, productId: String }],
  quantity: { type: Number, required: true, min: 1 }, unitCost: { type: Number, required: true, min: 0 },
  supplier: String, supplierReference: String, customer: String, customerAddress: { type: String, maxlength: 500, default: '' }, notes: String,
  supplierAccountId: { type: String, default: '', index: true },
  customerAccountId: { type: String, default: '', index: true },
  returnVersion: { type: Number, default: 0 },
  warehouse: { type: String, required: true, index: true },
  delivery: { type: String, enum: ['store', 'direct'], required: true },
  status: { type: String, enum: ['pending', 'received', 'direct_sent', 'rejected'], default: 'pending', index: true },
  createdById: { type: String, index: true }, createdByName: String,
  reviewedById: String, reviewedByName: String, reviewedAt: Date, reviewNote: String,
  productId: String, rack: String,
  supplierMethod: { type: String, default: 'credit' }, customerMethod: { type: String, default: 'credit' },
  supplierDueDate: { type: String, default: '' }, customerDueDate: { type: String, default: '' },
  customerSaleTotal: { type: Number, min: 0, default: null },
  settlementVersion: { type: Number, default: 0 },
  supplierPayments: [{ amountPaise: { type: Number, required: true, min: 1 }, method: String, reference: String, requestId: String,
    recordedById: String, recordedByName: String, recordedAt: Date }],
  customerPayments: [{ amountPaise: { type: Number, required: true, min: 1 }, method: String, reference: String, requestId: String,
    recordedById: String, recordedByName: String, recordedAt: Date }],
}, { timestamps: true, versionKey: false });
schema.index({ warehouse: 1, createdAt: -1 });
export const PurchaseEntry = mongoose.models.PurchaseEntry || mongoose.model('PurchaseEntry', schema);
