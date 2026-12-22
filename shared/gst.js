export const DEFAULT_GST_RATE = 18;
export const GST_RATES = [5, 18];
export const isGstRate = (rate) => GST_RATES.includes(Number(rate));
export const productGstRate = (rate) => isGstRate(rate) ? Number(rate) : DEFAULT_GST_RATE;
const money = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

export function lineGstAmounts(amount, included, rate = DEFAULT_GST_RATE) {
  const lineTotal = money(amount);
  const taxableAmount = money(included ? lineTotal / (1 + rate / 100) : lineTotal);
  const gstAmount = included ? money(lineTotal - taxableAmount) : money(taxableAmount * rate / 100);
  return { lineTotal, taxableAmount, gstAmount };
}

// Allocate the order discount proportionally across taxable lines, including mixed rates.
export function calculateGstTotals(lines, requestedDiscount = 0, shipping = 0) {
  const subtotal = money(lines.reduce((sum, line) => sum + Number(line.taxableAmount || 0), 0));
  const discountAmount = money(Math.min(subtotal, Math.max(0, Number(requestedDiscount) || 0)));
  let cumulativeBase = 0;
  let allocatedDiscount = 0;
  const lineTaxAmounts = lines.map((line) => {
    const base = Number(line.taxableAmount || 0);
    cumulativeBase += base;
    const cumulativeDiscount = subtotal ? money(discountAmount * cumulativeBase / subtotal) : 0;
    const lineDiscount = money(cumulativeDiscount - allocatedDiscount);
    allocatedDiscount = cumulativeDiscount;
    if (lineDiscount >= base) return 0;
    const rate = Number(line.gstRate || 0);
    const originalTax = line.gstIncluded
      ? money(Number(line.lineTotal || 0) - base)
      : money(base * rate / 100);
    return Math.max(0, money(originalTax - money(lineDiscount * rate / 100)));
  });
  const taxAmount = money(lineTaxAmounts.reduce((sum, amount) => sum + amount, 0));
  const rates = [...new Set(lines.map((line) => Number(line.gstRate || 0)))];
  const taxRate = rates.length === 1 ? rates[0] : 0;
  const total = money(subtotal - discountAmount + taxAmount + Math.max(0, Number(shipping) || 0));
  return { subtotal, discountAmount, taxRate, taxAmount, total, lineTaxAmounts };
}
