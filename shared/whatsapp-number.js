export function whatsappNumber(value) {
  const input = String(value || '').trim();
  if (!/^\+?[\d\s().-]+$/.test(input)) return '';
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  return /^[1-9]\d{10,14}$/.test(digits) ? digits : '';
}
