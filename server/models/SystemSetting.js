import mongoose from 'mongoose';
import { defaultManagerPermissions } from '../../shared/manager-permissions.js';

const systemSettingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'global' },
  managerPermissions: { type: Object, default: defaultManagerPermissions },
  allowZeroStockSales: { type: Boolean, default: true },
  invoiceProfile: { legalName: String, address: String, gstin: String, phone: String, email: String, state: String, stateCode: String },
  upiPayment: { upiId: String, payeeName: String },
  paymentTunnelUrl: String,
  useCurrentPaymentOrigin: { type: Boolean, default: undefined },
}, { timestamps: true, versionKey: false });

export const SystemSetting = mongoose.models.SystemSetting || mongoose.model('SystemSetting', systemSettingSchema);
