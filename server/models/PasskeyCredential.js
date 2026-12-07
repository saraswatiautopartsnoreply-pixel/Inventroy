import mongoose from 'mongoose';

const passkeyCredentialSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  userHandle: { type: String, required: true },
  credentialId: { type: String, required: true, unique: true },
  publicKey: { type: String, required: true },
  counter: { type: Number, default: 0 },
  transports: { type: [String], default: [] },
  deviceType: { type: String, default: 'singleDevice' },
  backedUp: { type: Boolean, default: false },
  name: { type: String, required: true, maxlength: 80 },
  lastUsedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

passkeyCredentialSchema.index({ userId: 1, createdAt: -1 });

export const PasskeyCredential = mongoose.models.PasskeyCredential || mongoose.model('PasskeyCredential', passkeyCredentialSchema);
