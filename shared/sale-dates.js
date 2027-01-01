export function indiaDay(value = Date.now()) {
  const date = new Date(value);
  return Number.isFinite(+date) ? new Date(+date + 330 * 60000).toISOString().slice(0, 10) : '';
}

export function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function parseSaleDates(body = {}, now = Date.now()) {
  const today = indiaDay(now);
  const saleDate = body.saleDate == null || body.saleDate === '' ? today : body.saleDate;
  const invoiceIssueDate = body.invoiceIssueDate == null || body.invoiceIssueDate === '' ? saleDate : body.invoiceIssueDate;
  if (!validDay(saleDate) || saleDate > today) return { error: 'Enter a valid sale date on or before today.' };
  if (!validDay(invoiceIssueDate) || invoiceIssueDate > today) return { error: 'Enter a valid invoice issue date on or before today.' };
  return { saleDate, invoiceIssueDate };
}

export const effectiveSaleDay = order => order.saleDate || indiaDay(order.approvedAt || order.createdAt);
export const effectiveInvoiceDay = order => order.invoiceIssueDate || effectiveSaleDay(order);
