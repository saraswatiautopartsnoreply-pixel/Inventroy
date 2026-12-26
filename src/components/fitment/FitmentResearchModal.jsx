import { useEffect, useState } from 'react';
import { Box, ChevronDown, Search } from 'lucide-react';
import { splitOeNumbers } from '../../../shared/oe-numbers.js';
import { api } from '../../services/api.js';
import { Modal } from '../Modal.jsx';

export function startFitmentResearch(product, requestRef, setResearch) {
  const runId = ++requestRef.current.runId;
  requestRef.current.busy = false;
  const numbers = splitOeNumbers(product.oe);
  const groups = (numbers.length ? numbers : [null]).map(oe => ({ oe, loading: false, error: '', result: null }));
  setResearch({ product, groups, runId });
}

export async function checkFitmentNumber(research, index, requestRef, setResearch) {
  const { product, runId, groups } = research;
  if (requestRef.current.busy || requestRef.current.runId !== runId || !groups[index]) return;
  requestRef.current.busy = true;
  const update = changes => {
    if (requestRef.current.runId === runId) setResearch(old => old?.runId === runId ? {
      ...old, groups: old.groups.map((group, position) => position === index ? { ...group, ...changes } : group),
    } : old);
  };
  const group = groups[index];
  update({ loading: true, error: '' });
  try {
    const result = await api(`/products/${encodeURIComponent(product.id)}/fitment-research`, {
      method: 'POST', body: JSON.stringify({ oe: group.oe, includeImage: false, refresh: Boolean(group.result || group.error) }),
    });
    update({ loading: false, error: '', result });
  } catch (failure) {
    update({ loading: false, error: failure.message || 'Research failed. Please retry.' });
  } finally {
    if (requestRef.current.runId === runId) requestRef.current.busy = false;
  }
}

function FitmentResearchResult({ result }) {
  return <>
            <div className="fitment-research-summary">{result.summary}</div>
            {result.fitments?.length ? <div className="fitment-research-list">{result.fitments.map((item, index) => <article className="fitment-research-row" key={`${item.vehicle}-${item.years}-${index}`}>
              <div className="fitment-research-row-head"><strong>{item.vehicle}</strong><span className={`fitment-evidence-badge ${item.status}`}>{item.status === 'confirmed' ? 'Source-confirmed' : 'Possible · verify'}</span></div>
              <div className="fitment-research-meta">{item.years}{item.engine && item.engine !== 'Unknown' ? ` · ${item.engine}` : ''}</div>
              {(item.partReference || item.matchBasis === 'cross-reference') && <div className="fitment-research-meta">Source part: {item.partReference || 'not identified'}{item.matchBasis === 'cross-reference' ? ' · cross-reference; verify before use' : ''}</div>}
              {item.evidence && <p>{item.evidence}</p>}
              {!!item.sourceIds?.length && <div className="fitment-source-links">{item.sourceIds.map((sourceId) => { const source = result.sources?.find((itemSource) => itemSource.id === sourceId); return source && <a key={sourceId} href={source.url} target="_blank" rel="noreferrer">Source {sourceId}: {source.title}</a>; })}</div>}
            </article>)}</div> : <div className="fitment-research-state"><Search size={20} /><strong>No sourced vehicle applications found</strong><span>The available sources did not explicitly connect this number or a documented cross-reference to a vehicle.</span></div>}
            {!!result.sources?.length && <details className="fitment-all-sources"><summary>All sources ({result.sources.length})</summary><ol>{result.sources.map((source) => <li key={source.id}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></li>)}</ol></details>}
            <div className="fitment-research-disclaimer">AI research can be wrong. Verify fitment with the part manufacturer or an authoritative catalog before confirming compatibility.{result.cached ? ' This report is cached for up to 12 hours.' : ''}</div>
          </>;
}

export function FitmentResearchModal({ research, onClose, onCheck }) {
  const { product, groups } = research;
  const [photoAttempt, setPhotoAttempt] = useState(0);
  const [photo, setPhoto] = useState({ status: 'loading', image: null });
  useEffect(() => {
    let active = true;
    setPhoto({ status: 'loading', image: null });
    api(`/products/${encodeURIComponent(product.id)}/research-image`, { method: 'POST', body: JSON.stringify({ refresh: photoAttempt > 0 }) })
      .then(result => { if (active) setPhoto({ status: result.image?.src ? 'ready' : 'missing', image: result.image || null }); })
      .catch(() => { if (active) setPhoto({ status: 'missing', image: null }); });
    return () => { active = false; };
  }, [product.id, photoAttempt]);
  const image = photo.image;
  const completed = groups.filter(group => group.result).length;
  const searching = groups.some(group => group.loading);
  return <Modal title="AI fitment research" onClose={onClose} wide className="fitment-research-modal">
    <div className="fitment-research-content">
      <div className="fitment-research-product"><div className="fitment-product-image">{image?.src ? <img src={image.src} alt={image.alt || `${product.brand} ${product.sku}`} onError={() => setPhoto({ status: 'missing', image: null })} /> : <Box size={20} aria-label="Product photo unavailable" />}</div><div><strong>{product.brand} {product.sku}</strong><span>{groups.length && groups[0].oe ? `${groups.length} OE number${groups.length === 1 ? '' : 's'} · searched separately` : 'Vehicle compatibility lookup'}</span>{image?.source && image.productUrl && <small><a href={image.productUrl} target="_blank" rel="noreferrer">Product photo from {image.source}</a></small>}{photo.status === 'loading' && <small>Loading product photo…</small>}{photo.status === 'missing' && <small>Product photo unavailable. <button type="button" className="text-button" onClick={() => setPhotoAttempt(value => value + 1)}>Retry photo</button> | <a href={"https://spareto.com/products?" + new URLSearchParams({ keywords: product.sku, brand_match: "1" })} target="_blank" rel="noreferrer">Search Spareto by SKU</a></small>}</div></div>
      <div className="fitment-research-progress" role="status">{completed} of {groups.length} results checked · Select a number to search.</div>
      {groups.map((group, index) => <article className="fitment-research-group" key={group.oe || 'sku'}>
        <header className="fitment-group-header"><strong>{group.oe ? `OE: ${group.oe}` : `SKU: ${product.sku}`}</strong><span>{group.loading ? 'Searching…' : group.error ? 'Search failed' : group.result ? 'Complete' : 'Not checked'}</span>
          <button type="button" className="button button-quiet button-small" disabled={searching} onClick={() => onCheck(index)}>{group.loading ? 'Searching…' : group.error ? 'Retry' : group.result ? 'Search again' : 'Check'}</button>
        </header>
        {group.error && <div className="fitment-research-group-body"><div className="fitment-research-error" role="alert">{group.error}</div></div>}
        {group.result && <details className="fitment-group-result" open><summary><span className="fitment-group-expand">View result</span><span className="fitment-group-collapse">Hide result</span><ChevronDown size={16} /></summary>
          <div className="fitment-research-group-body"><FitmentResearchResult result={group.result} /></div>
        </details>}
      </article>)}
    </div>
  </Modal>;
}
