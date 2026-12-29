import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Box, Search, Shield, CarFront } from 'lucide-react';
import { fmt } from '../utils/app-constants.js';
import { api } from '../services/api.js';

export function CarCheckPage({ connected }) {
  const [makes, setMakes] = useState([]); const [models, setModels] = useState([]); const [years, setYears] = useState([]);
  const [make, setMake] = useState(''); const [model, setModel] = useState(''); const [year, setYear] = useState('');
  const [results, setResults] = useState([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [loadingOptions, setLoadingOptions] = useState(false); const [loadingResults, setLoadingResults] = useState(false);
  const [error, setError] = useState(''); const [searched, setSearched] = useState(false);
  const [optionsRevision, setOptionsRevision] = useState(0);
  useEffect(() => {
    if (!connected) return undefined;
    let active = true; setLoadingOptions(true); setError('');
    api('/integrations/woocommerce/fitments/options')
      .then((data) => { if (active) setMakes(data.makes || []); })
      .catch((failure) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoadingOptions(false); });
    return () => { active = false; };
  }, [connected, optionsRevision]);
  useEffect(() => {
    if (!connected || !make) { setModels([]); return undefined; }
    let active = true;
    api(`/integrations/woocommerce/fitments/options?make=${encodeURIComponent(make)}`)
      .then((data) => { if (active) setModels(data.models || []); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [connected, make, optionsRevision]);
  useEffect(() => {
    if (!connected || !make || !model) { setYears([]); return undefined; }
    let active = true;
    api(`/integrations/woocommerce/fitments/options?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}`)
      .then((data) => { if (active) setYears(data.years || []); })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [connected, make, model, optionsRevision]);
  useEffect(() => {
    if (!connected || !searched || !make || !model || !year) return undefined;
    let active = true; setLoadingResults(true); setError('');
    api(`/integrations/woocommerce/fitments/products?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&year=${encodeURIComponent(year)}&page=${page}`)
      .then((data) => { if (active) { setResults(data.items || []); setTotal(data.total || 0); } })
      .catch((failure) => { if (active) { setError(failure.message); setResults([]); setTotal(0); } })
      .finally(() => { if (active) setLoadingResults(false); });
    return () => { active = false; };
  }, [connected, searched, make, model, year, page, optionsRevision]);
  const reset = () => { setMake(''); setModel(''); setYear(''); setModels([]); setYears([]); setResults([]); setTotal(0); setPage(1); setSearched(false); setError(''); };
  const findParts = (event) => { event.preventDefault(); setPage(1); setSearched(true); };
  return <div className="car-check-page">
    <section className="page-heading"><div><h1>Car Check</h1><p>Find WooCommerce spare parts that fit a specific make, model, and year.</p></div><span className={`connection-state ${connected ? 'connected' : 'not-connected'}`}><i /> {connected ? 'Store data connected' : 'Connecting to store...'}</span></section>
    <form className="car-check-panel" onSubmit={findParts}>
      <div className="car-check-title"><span><CarFront size={22} /></span><div><small>VEHICLE FITMENT</small><h2>Find parts for your vehicle</h2><p>Select a vehicle to see compatible parts from your store.</p></div></div>
      <div className="car-check-fields">
        <label className="field"><span>Make</span><select required value={make} disabled={!connected || loadingOptions} onChange={(event) => { setMake(event.target.value); setModel(''); setYear(''); setSearched(false); setResults([]); }}><option value="">{loadingOptions ? 'Loading makes...' : 'Select make'}</option>{makes.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="field"><span>Model</span><select required value={model} disabled={!make} onChange={(event) => { setModel(event.target.value); setYear(''); setSearched(false); setResults([]); }}><option value="">Select model</option>{models.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="field"><span>Year</span><select required value={year} disabled={!model} onChange={(event) => { setYear(event.target.value); setSearched(false); setResults([]); }}><option value="">Select year</option>{years.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <button className="button button-primary car-check-submit" type="submit" disabled={!connected || !make || !model || !year || loadingResults}>{loadingResults ? 'Searching...' : 'Find compatible parts'} <Search size={15} /></button>
      </div>
      <div className="car-check-foot"><button type="button" className="text-button" onClick={reset}>Reset vehicle</button>{searched && <span>{loadingResults ? 'Searching fitment data...' : `${total.toLocaleString('en-IN')} compatible products found`}</span>}</div>
      {error && <div className="form-error car-check-error" role="alert"><span>{error}</span> <button type="button" className="button button-quiet button-small" onClick={() => { setError(''); setOptionsRevision(n => n + 1); }}>{searched ? 'Retry search' : 'Reload vehicle options'}</button></div>}
      {!connected && <div className="integration-note car-check-error"><Shield size={16} /><p>Connect WooCommerce to load vehicle fitment and store product information.</p></div>}
    </form>
    {searched && <section className="car-check-results" aria-live="polite">{loadingResults ? <div className="empty-state"><Activity size={22} /><strong>Finding compatible parts</strong><span>Checking the store fitment list.</span></div> : results.length ? <><header><div><h2>{make} {model} · {year}</h2><p>{total.toLocaleString('en-IN')} compatible parts</p></div><span>Page {page} of {Math.max(1, Math.ceil(total / 24))}</span></header><div className="car-part-grid">{results.map((product) => <article className="car-part-card" key={product.id}><div className="car-part-image">{product.image?.src ? <img src={product.image.src} alt={product.image.alt || product.name} loading="lazy" /> : <Box size={30} />}</div><div className={`car-part-stock ${product.stockStatus === 'instock' ? 'in-stock' : 'out-stock'}`}>{product.stockStatus === 'instock' ? product.manageStock && product.stockQuantity != null ? `In stock · ${product.stockQuantity}` : 'In stock' : 'Out of stock'}</div><h3>{product.name}</h3><small>{product.sku || `Product ${product.id}`}</small><strong className="car-part-price">{product.salePrice > 0 ? <><del>{fmt(product.regularPrice)}</del> {fmt(product.salePrice)}</> : fmt(product.regularPrice)}</strong>{product.permalink && <a className="button button-primary button-small" href={product.permalink} target="_blank" rel="noreferrer">View product <ArrowRight size={13} /></a>}</article>)}</div><footer className="car-check-pagination"><button className="button button-quiet button-small" disabled={page <= 1 || loadingResults} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} · {total.toLocaleString('en-IN')} products</span><button className="button button-quiet button-small" disabled={page >= Math.ceil(total / 24) || loadingResults} onClick={() => setPage((value) => value + 1)}>Next</button></footer></> : <div className="empty-state"><CarFront size={24} /><strong>No compatible parts found</strong><span>No published WooCommerce products match {make} {model} {year}.</span></div>}</section>}
  </div>;
}
