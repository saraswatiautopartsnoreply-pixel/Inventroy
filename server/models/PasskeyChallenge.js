import mongoose from 'mongoose';

const passkeyChallengeSchema = new mongoose.Schema({
  flowId: { type: String, required: true },
  type: { type: String, enum: ['registration', 'authentication'], required: true },
  challenge: { type: String, required: true },
  userId: { type: String, default: '' },
  userHandle: { type: String, default: '' },
  expiresAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });

passkeyChallengeSchema.index({ flowId: 1, type: 1 }, { unique: true });
passkeyChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PasskeyChallenge = mongoose.models.PasskeyChallenge || mongoose.model('PasskeyChallenge', passkeyChallengeSchema);
