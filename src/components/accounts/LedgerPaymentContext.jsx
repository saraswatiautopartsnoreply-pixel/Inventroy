import { fmt } from '../../utils/app-constants.js';

export function LedgerPaymentContext({ entry }) {
  if (!entry) return null;
  const date = new Date(entry.date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  return <div className="invoice-note ledger-payment-context"><strong>{entry.label} · {fmt(entry.amount)}</strong>
    <span>{entry.reference || 'No reference'} · {date}{entry.method ? ' · ' + entry.method.replaceAll('_', ' ') : ''}</span></div>;
}
