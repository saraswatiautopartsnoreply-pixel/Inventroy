const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = value => typeof value === 'number' && Number.isFinite(value);

// A response belongs to the complete request that produced it. React renders
// the new tab before effects run, so the previous tab's data must never be used.
export function transactionRequestKey({ view, warehouse, start, end, side, search, page, revision }) {
  return JSON.stringify([view, warehouse, start, end, side, search, page, revision]);
}

export function transactionResultFor(result, key) {
  return result?.key === key ? result.payload : null;
}

export function validateTransactionResult(view, payload) {
  if (!isRecord(payload) || !Array.isArray(payload.items) || !isNumber(payload.pages)) return false;
  if (view === 'links') {
    return isRecord(payload.warehouses) && Object.values(payload.warehouses).every(w =>
      isRecord(w) && isNumber(w.count) && isNumber(w.outstanding)) && isNumber(payload.total);
  }
  const totals = payload.totals;
  if (!isRecord(totals) || !isRecord(totals.warehouses)) return false;
  if (view === 'balances') return isNumber(payload.total) && isNumber(totals.receivable) && isNumber(totals.payable)
    && Object.values(totals.warehouses).every(w => isRecord(w) && isNumber(w.count) && isNumber(w.receivable) && isNumber(w.payable));
  if (!['documents', 'cash'].includes(view)) return false;
  return isNumber(totals.count) && isNumber(totals.credit) && isNumber(totals.debit)
    && isRecord(totals.notes) && isNumber(totals.notes.credit) && isNumber(totals.notes.debit)
    && Object.values(totals.warehouses).every(w => isRecord(w) && isNumber(w.count) && isNumber(w.credit) && isNumber(w.debit)
      && isRecord(w.notes) && isNumber(w.notes.credit) && isNumber(w.notes.debit));
}
