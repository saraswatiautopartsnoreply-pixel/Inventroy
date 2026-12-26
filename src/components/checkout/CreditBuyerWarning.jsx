import { useEffect, useRef, useState } from 'react';
import { fmt } from '../../utils/app-constants.js';
import { api } from '../../services/api.js';
import { Modal } from '../Modal.jsx';

export function useCreditBuyerWarning() {
  const [matches, setMatches] = useState(null);
  const resolver = useRef(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; resolver.current?.(false); }; }, []);
  const [creditMode, setCreditMode] = useState(false);
  const [accountLinked, setAccountLinked] = useState(false);
  const confirmCreditBuyer = async (customer, paymentMethod, linked = false) => {
    if (!customer?.name?.trim() && !customer?.phone?.trim() && !customer?.gstin?.trim()) return {};
    if (/^walk[ -]?in customer$/i.test(customer.name?.trim() || '') && !customer.phone?.trim() && !customer.gstin?.trim()) return {};
    const result = await api('/credit-buyers/checkout-check', { method: 'POST', body: JSON.stringify({
      name: customer.name, phone: customer.phone, gstin: customer.gstin,
    }) });
    if (!mounted.current) return null;
    if (!result.matches?.length) return {};
    return new Promise(resolve => { resolver.current = resolve; setCreditMode(paymentMethod === 'credit'); setAccountLinked(linked); setMatches(result.matches); });
  };
  const decide = (proceed) => { const resolve = resolver.current; resolver.current = null; setMatches(null); resolve?.(proceed); };
  const warning = matches && <Modal title="Credit buyer outstanding" onClose={() => decide(false)} className="checkout-credit-warning">
    <div className="checkout-credit-body" role="alert">
      <p>Matching by name, phone or GSTIN found an outstanding balance. {accountLinked ? 'Verify the outstanding balance for the selected account before continuing.' : creditMode ? 'Choose the existing buyer to use their saved name and add this sale to their balance.' : 'Check the buyer before continuing.'}</p>
      {matches.map((match, index) => <div className="checkout-credit-match" key={index}>
        <div><strong>{match.name}</strong><small>{match.phoneEnding ? `Phone ending ${match.phoneEnding} · ` : ''}{match.orders} outstanding order{match.orders === 1 ? '' : 's'}{match.matchedBy === 'name' ? ' · Name match' : ''}</small></div>
        <b>{fmt(match.due)}</b>
        {creditMode && !accountLinked && match.buyerOrderId && <button type="button" className="button button-quiet button-small" onClick={() => decide({ creditBuyerOrderId: match.buyerOrderId })}>Use this buyer</button>}
      </div>)}
      {matches.some(match => match.matchedBy === 'name') && <p>Names can be shared. Verify the buyer’s phone or GSTIN before linking.</p>}
      <footer className="checkout-credit-actions"><button type="button" className="button button-quiet" onClick={() => decide(false)}>Go back</button>
        <button type="button" className="button button-primary" onClick={() => decide({})}>{accountLinked ? 'Continue with account' : creditMode ? 'Continue without linking' : 'Continue with order'}</button></footer>
    </div>
  </Modal>;
  return { confirmCreditBuyer, warning };
}
