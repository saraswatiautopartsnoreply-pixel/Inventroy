import { useEffect, useState } from 'react';
import { api } from '../../services/api.js';

export function PartyPicker({ type, value, onChange, label = 'Party account' }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState({ items: [] });
  useEffect(() => {
    if (!open || value) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setResult({ loading: true, items: [] });
      const params = new URLSearchParams({ select: '1', type, search: query });
      api('/accounts?' + params, { signal: controller.signal }).then(setResult)
        .catch(error => { if (!controller.signal.aborted) setResult({ items: [], error: error.message }); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, type, value]);
  if (value) return <div className="party-picker-selected"><span><strong>{value.name}</strong><small>{value.code} · {value.phone || value.gstin || value.type}</small></span>
    <button type="button" className="button button-quiet button-small" onClick={() => { onChange(null); setQuery(''); setOpen(true); }}>Change</button></div>;
  return <div className="party-picker" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <label className="field"><span>{label}</span><input value={query} placeholder="Search name, phone, code or GSTIN" autoComplete="off"
      onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setOpen(true); }} /></label>
    {open && <div className="party-picker-results">
      {result.loading ? <small>Searching…</small> : result.error ? <small role="alert">{result.error}</small> : !result.items.length ? <small>No matching accounts. Create one in Accounts.</small> :
        result.items.map(account => <button type="button" key={account.id} onClick={() => { onChange(account); setOpen(false); setQuery(''); }}>
          <strong>{account.name}</strong><small>{account.code} · {account.phone || account.gstin || account.type}</small></button>)}
    </div>}
  </div>;
}

export function AccountCustomerChoice({ enabled, onToggle, account, onChange }) {
  return <div className="account-customer-choice">
    <label className="inline-check"><input type="checkbox" checked={enabled} onChange={event => onToggle(event.target.checked)} /><span>Accounts</span></label>
    {enabled && <PartyPicker type="customer" value={account} onChange={onChange} label="Saved customer" />}
  </div>;
}
