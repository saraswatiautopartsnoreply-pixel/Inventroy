export function validUpiId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,254}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(value);
}

export function upiPaymentUri(request) {
  const params = new URLSearchParams({
    pa: request.upiId, pn: request.payeeName, am: (request.amountPaise / 100).toFixed(2),
    cu: 'INR', tr: request.reference, tn: request.description || 'Payment'
  });
  return 'upi://pay?' + params.toString().replaceAll('+', '%20');
}

export function compactUpiPaymentUri(request) {
  const params = new URLSearchParams({
    pa: request.upiId, pn: request.payeeName, am: (request.amountPaise / 100).toFixed(2),
    cu: 'INR', tr: request.reference
  });
  return 'upi://pay?' + params.toString().replaceAll('+', '%20').replace('%40', '@');
}

export function upiSettingsInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Invalid UPI settings.' };
  const upiId = String(input.upiId || '').trim().toLowerCase();
  const payeeName = String(input.payeeName || '').trim();
  if (upiId && !validUpiId(upiId)) return { error: 'Enter a valid UPI ID, such as business@bank.' };
  if (upiId && !payeeName) return { error: 'Enter the payee name for this UPI ID.' };
  if (payeeName.length > 100) return { error: 'Payee name must be 100 characters or fewer.' };
  return { value: { upiId, payeeName } };
}
