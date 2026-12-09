import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  phone: { type: String, trim: true, maxlength: 30, default: '' },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 200 },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['Admin', 'Store Manager', 'Sales Person', 'Packer'], default: 'Packer' },
  warehouse: { type: String, enum: ['KG', 'SPB', 'BG', 'PB'], default: undefined },
  approved: { type: Boolean, default: true },
  active: { type: Boolean, default: true },
  activeSessionId: { type: String, default: null },
  sessionExpiresAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

userSchema.index({ activeSessionId: 1 });

export const User = mongoose.models.User || mongoose.model('User', userSchema);
