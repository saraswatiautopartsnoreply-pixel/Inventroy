const limits = { legalName: 160, address: 500, gstin: 15, phone: 40, email: 200, state: 80, stateCode: 2 };

export function invoiceProfileInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Invalid invoice profile.' };
  const profile = Object.fromEntries(Object.keys(limits).map(key => [key, String(input[key] || '').trim()]));
  profile.gstin = profile.gstin.toUpperCase();
  if (Object.entries(limits).some(([key, max]) => profile[key].length > max)
    || (profile.gstin && !/^[0-9A-Z]{15}$/.test(profile.gstin))
    || (profile.stateCode && !/^\d{2}$/.test(profile.stateCode))
    || (profile.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))) return { error: 'Check the invoice profile contact details, GSTIN and state code.' };
  return { value: profile };
}
