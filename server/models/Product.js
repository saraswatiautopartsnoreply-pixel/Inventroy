import mongoose from 'mongoose';
import { productSearchTerms } from '../utils/productSearch.js';

const locationSchema = new mongoose.Schema({
  warehouse: { type: String, default: '', validate: { validator: (value) => !value || ['KG', 'SPB', 'BG', 'PB'].includes(value) }, index: true },
  rack: { type: String, trim: true, maxlength: 120, default: '' },
  qty: { type: Number, required: true, default: 0 },
  reserved: { type: Number, required: true, min: 0, default: 0 },
}, { _id: false });

const productSchema = new mongoose.Schema({
  productNumber: { type: Number, min: 1, immutable: true, unique: true, sparse: true },
  name: { type: String, trim: true, maxlength: 160, default: '' },
  sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, index: true },
  brand: { type: String, required: true, trim: true, maxlength: 100 },
  category: { type: String, trim: true, maxlength: 100, default: 'General' },
  carType: { type: String, enum: ['', 'Diesel', 'Petrol', 'EV'], default: '' },
  searchTerms: { type: [String], default: [] },
  unit: { type: String, trim: true, uppercase: true, maxlength: 20, default: 'PCS' },
  vehicleFitment: { type: [{ make: String, model: String, yearFrom: Number, yearTo: Number, engine: String }], default: [] },
  oe: { type: [String], default: [], index: true },
  oeSources: { type: [new mongoose.Schema({
    numbers: { type: [String], default: [] },
    url: { type: String, required: true },
    method: { type: String, enum: ['catalogue', 'manual', 'browser'], default: 'catalogue' },
    approvedBy: { type: String, required: true },
    approvedAt: { type: Date, required: true },
  }, { _id: false })], default: [] },
  price: { type: Number, min: 0, default: 0 },
  priceIncludesGst: { type: Boolean, default: false },
  cost: { type: Number, min: 0, default: 0 },
  reorderPoint: { type: Number, min: 0, default: 0 },
  barcode: { type: String, unique: true, sparse: true, trim: true, maxlength: 80 },
  wooCommerceId: { type: Number, index: true },
  active: { type: Boolean, default: true },
  keepPackingPhotos: { type: Boolean, default: false },
  locations: { type: [locationSchema], default: [] },
}, { timestamps: true, versionKey: false, strict: 'throw' });

productSchema.index({ name: 'text', brand: 'text', sku: 'text', oe: 'text', barcode: 'text' });
productSchema.index({ searchTerms: 1 }, { name: 'product_search_terms_idx' });
productSchema.pre('validate', function updateSearchTerms() {
  this.searchTerms = productSearchTerms(this);
});

export const Product = mongoose.models.Product || mongoose.model('Product', productSchema);
