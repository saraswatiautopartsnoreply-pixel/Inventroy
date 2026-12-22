import { useEffect, useRef, useState } from 'react';
import { FileUp, Search, Trash2, Undo2 } from 'lucide-react';
import { FITMENT_BATCH_SIZE, importFitmentFile } from './fitment-import';
import './local-fitment.css';

const fields = [['make', 'Make'], ['model', 'Model'], ['year', 'Year'], ['chassis', 'Chassis'], ['kw', 'kW'], ['hp', 'HP'], ['ccm', 'CCM']];
const fieldLimits = { make: 120, model: 240, year: 100, chassis: 160, kw: 40, hp: 40, ccm: 40 };

export function LocalFitmentContent({ api, initialSku = '', canImport = false, canEdit = false }) {
  const [input, setInput] = useState(initialSku);
  const [result, setResult] = useState(null);
  const [related, setRelated] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState([]);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);
  const stopImport = useRef(false);

  useEffect(() => {
    stopImport.current = false;
    return () => { stopImport.current = true; };
  }, []);

  async function search(sku, page = 1, allowRelated = false) {
    if (!sku.trim()) return;
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    setResult(null);
    setRelated(null);
    try {
      const params = new URLSearchParams({ sku: sku.trim(), page: String(page) });
      let data = allowRelated && sku.trim().length > 80
        ? { total: 0 } : await api('/local-fitments?' + params);
      if (data.total && page > Math.ceil(data.total / data.pageSize)) {
        params.set('page', String(Math.ceil(data.total / data.pageSize)));
        data = await api('/local-fitments?' + params);
      }
      if (allowRelated && !data.total) {
        const relatedParams = new URLSearchParams({ q: sku.trim(), page: String(page) });
        const matches = await api('/local-fitments/search?' + relatedParams);
        if (id === requestId.current) setRelated({ ...matches, query: sku.trim() });
      } else if (id === requestId.current) setResult(data);
    } catch (failure) {
      if (id === requestId.current) setError(failure.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (initialSku) search(initialSku);
    return () => { requestId.current += 1; };
    // The selected product determines the initial lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSku]);

  function startEditing() {
    setDraft(result.items.map((item) => ({ original: { ...item }, replacement: { ...item }, deleted: false })));
    setError('');
    setNotice('');
    setEditing(true);
  }

  function changeField(index, key, value) {
    setDraft((rows) => rows.map((row, i) => i === index ? { ...row, replacement: { ...row.replacement, [key]: value } } : row));
  }

  function toggleDelete(index) {
    setDraft((rows) => rows.map((row, i) => i === index ? { ...row, deleted: !row.deleted } : row));
  }

  const changes = draft.flatMap(({ original, replacement, deleted }) => {
    const clean = Object.fromEntries(fields.map(([key]) => [key, replacement[key].trim()]));
    return deleted || fields.some(([key]) => original[key] !== clean[key])
      ? [{ original, replacement: deleted ? null : clean }] : [];
  });

  async function saveChanges() {
    if (!changes.length || saving) return;
    if (changes.some(({ replacement }) => replacement && !fields.some(([key]) => replacement[key]))) {
      setError('Enter at least one vehicle field for each remaining row.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await api('/local-fitments/rows', { method: 'POST', body: JSON.stringify({ sku: result.sku, changes }) });
      setEditing(false);
      setDraft([]);
      await search(result.sku, result.page);
      setNotice('Saved ' + saved.updated + ' edited and ' + saved.deleted + ' deleted rows.');
    } catch (failure) {
      setError(failure.message);
    } finally { setSaving(false); }
  }

  async function importFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setNotice('');
    setError('');
    stopImport.current = false;
    setImporting(true);
    try {
      const data = await importFitmentFile(file, api, setProgress, () => stopImport.current);
      setNotice('Processed ' + data.completed.toLocaleString() + ' rows. Duplicate applications were skipped.');
      if (result?.sku) await search(result.sku, 1);
    } catch (failure) {
      if (failure.paused) setNotice(failure.message);
      else setError(failure.message + ' Select the same file to resume completed batches.');
    } finally {
      setImporting(false);
    }
  }

  return <div className="local-fitment">
    <form className="local-fitment-search" onSubmit={(event) => { event.preventDefault(); setNotice(''); search(input, 1, true); }}>
      <label className="field"><span>Search fitments</span><input value={input} onChange={(event) => setInput(event.target.value)} placeholder="SKU, brand, part type, model or chassis" maxLength={100} disabled={editing} required /></label>
      <button className="button button-primary" disabled={loading || editing || !input.trim()}><Search size={16} /> Search fitment</button>
    </form>
    {canImport && <div className="local-fitment-import">
      <div><strong>Import fitment CSV</strong><small>Required columns · SKU, Make, Model, Year, Chassis, KW, HP, CCM</small><small>Large files upload in batches of {FITMENT_BATCH_SIZE}. Interrupted imports can resume.</small></div>
      <label className="button button-quiet"><FileUp size={16} /> {importing ? 'Importing…' : 'Choose CSV'}<input type="file" accept=".csv,text/csv" onChange={importFile} disabled={importing || editing || saving} /></label>
    </div>}
    {progress && <div className="local-fitment-progress" role="status" aria-live="polite">
      <div><strong>{progress.stage === 'checking' ? 'Checking CSV' : progress.stage === 'complete' ? 'Import complete' : 'Import progress'}</strong>
        <span>{progress.completed.toLocaleString()} {progress.total ? 'of ' + progress.total.toLocaleString() : ''} rows</span></div>
      <progress max={progress.total || 1} value={progress.total ? progress.completed : undefined} />
      {importing && <button className="button button-quiet" type="button" onClick={() => { stopImport.current = true; }}>Pause import</button>}
    </div>}
    {notice && <div className="local-fitment-notice" role="status">{notice}</div>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {loading && <div className="local-fitment-empty" role="status">Loading local fitment…</div>}
    {related && <div className="local-fitment-related">
      <div className="local-fitment-count"><strong>Matching products</strong><span>{related.total.toLocaleString()} matches</span></div>
      {related.items.length ? related.items.map((item) => <div className="local-fitment-related-row" key={item.id || item.sku}>
        <div><strong>{item.brand ? item.brand + ' · ' : ''}{item.sku}</strong><small>{item.category || 'Local fitment'}</small></div>
        <button type="button" className="button button-quiet" onClick={() => { setInput(item.sku); search(item.sku); }}>View fitments</button>
      </div>) : <p className="local-fitment-note">No matching fitments found for this search.</p>}
      {related.total > related.pageSize && <div className="local-fitment-pagination">
        <button type="button" className="button button-quiet" disabled={related.page <= 1} onClick={() => search(related.query, related.page - 1, true)}>Previous</button>
        <span>Page {related.page}</span>
        <button type="button" className="button button-quiet" disabled={related.page * related.pageSize >= related.total} onClick={() => search(related.query, related.page + 1, true)}>Next</button>
      </div>}
    </div>}
    {result && (result.total ? <>
      <div className="local-fitment-count"><strong>{result.sku}</strong><span>{result.total.toLocaleString()} vehicle applications</span></div>
      <div className="local-fitment-table-wrap"><table className="local-fitment-table">
        <thead><tr>{fields.map(([key, label]) => <th key={key}>{label}</th>)}{editing && <th>Action</th>}</tr></thead>
        <tbody>{(editing ? draft : result.items).map((item, index) => <tr key={index} className={editing && item.deleted ? 'fitment-row-deleted' : ''}>
          {fields.map(([key, label]) => <td key={key}>{editing
            ? <input aria-label={label + ' row ' + (index + 1)} value={item.replacement[key] || ''} maxLength={fieldLimits[key]} disabled={item.deleted || saving} onChange={(event) => changeField(index, key, event.target.value)} />
            : item[key] || '—'}</td>)}
          {editing && <td><button type="button" className="button button-quiet fitment-row-action" disabled={saving} onClick={() => toggleDelete(index)}>{item.deleted ? <Undo2 size={15} /> : <Trash2 size={15} />}{item.deleted ? 'Undo' : 'Delete'}</button></td>}
        </tr>)}</tbody>
      </table></div>
      {result.total > result.pageSize && <div className="local-fitment-pagination">
        <button className="button button-quiet" disabled={editing || result.page <= 1} onClick={() => search(result.sku, result.page - 1)}>Previous</button>
        <span>Page {result.page}</span>
        <button className="button button-quiet" disabled={editing || result.page * result.pageSize >= result.total} onClick={() => search(result.sku, result.page + 1)}>Next</button>
      </div>}
      {canEdit && <div className="local-fitment-edit-actions">
        {editing ? <>
          <span>{changes.length} unsaved changes</span>
          <button type="button" className="button button-quiet" disabled={saving} onClick={() => { setEditing(false); setDraft([]); setError(''); }}>Cancel</button>
          <button type="button" className="button button-primary" disabled={saving || !changes.length} onClick={saveChanges}>{saving ? 'Saving…' : 'Save changes'}</button>
        </> : <button type="button" className="button button-quiet" disabled={importing} onClick={startEditing}>Edit fitments</button>}
      </div>}
      <p className="local-fitment-note">Imported catalogue data. Verify the vehicle’s exact configuration before confirming fitment.</p>
    </> : <div className="local-fitment-empty">No local fitments found for <strong>{result.sku}</strong>.</div>)}
    {!result && !related && !loading && !error && <p className="local-fitment-note">Search by SKU, brand, part type, vehicle model or chassis number.</p>}
  </div>;
}
