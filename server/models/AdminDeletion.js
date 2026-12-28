import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  type: { type: String, required: true, index: true },
  recordId: { type: String, required: true, index: true },
  reference: String, reason: { type: String, required: true },
  actorId: { type: String, required: true }, actorName: String,
  snapshot: mongoose.Schema.Types.Mixed, options: mongoose.Schema.Types.Mixed,
  mediaCleanup: { type: String, enum: ['none', 'pending', 'done'], default: 'none' },
}, { timestamps: true, versionKey: false });
export const AdminDeletion = mongoose.models.AdminDeletion || mongoose.model('AdminDeletion', schema);
