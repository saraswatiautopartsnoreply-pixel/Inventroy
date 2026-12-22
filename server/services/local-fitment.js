import { createHash } from 'node:crypto';

const columns = ['sku', 'make', 'model', 'year', 'chassis', 'kw', 'hp', 'ccm'];
const limits = { sku: 80, make: 120, model: 240, year: 100, chassis: 160, kw: 40, hp: 40, ccm: 40 };
const invalid = (message) => Object.assign(new Error(message), { status: 400 });

export function localFitmentSku(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

// Parse quoted CSV fields, including escaped quotes and embedded newlines.
export function parseLocalFitmentCsv(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2_000_000) throw invalid('Provide a CSV smaller than 2 MB.');
  const text = input.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', quoted = false, closedQuote = false;
  const endField = () => { row.push(field); field = ''; closedQuote = false; };
  const endRow = () => { endField(); if (row.some((value) => value.trim())) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closedQuote = true; }
      else field += char;
    } else if (char === '"') {
      if (field || closedQuote) throw invalid('Invalid quote in CSV.');
      quoted = true;
    } else if (char === ',') endField();
    else if (char === '\n' || char === '\r') { if (char === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else { if (closedQuote && !/\s/.test(char)) throw invalid('Unexpected text after a quoted CSV field.'); if (!closedQuote) field += char; }
  }
  if (quoted) throw invalid('CSV has an unclosed quoted field.');
  if (field || row.length || closedQuote) endRow();
  const header = (rows.shift() || []).map((value) => value.trim().toLowerCase());
  if (new Set(header).size !== header.length || !header.includes('sku') || !columns.slice(1).some((column) => header.includes(column))) {
    throw invalid('CSV must contain SKU and at least one vehicle field header.');
  }
  if (!rows.length || rows.length > 5000) throw invalid('CSV must contain between 1 and 5,000 data rows.');
  const seen = new Set();
  return rows.flatMap((values, index) => {
    if (values.length !== header.length) throw invalid(`CSV row ${index + 2} has the wrong number of columns.`);
    const record = Object.fromEntries(columns.map((column) => [column, (values[header.indexOf(column)] || '').trim()]));
    record.sku = localFitmentSku(record.sku);
    if (!record.sku || !columns.slice(1).some((column) => record[column]) || columns.some((column) => record[column].length > limits[column])) {
      throw invalid(`CSV row ${index + 2} needs a SKU and at least one vehicle field, within the size limits.`);
    }
    const rowHash = createHash('sha256').update(JSON.stringify(columns.map((column) => record[column]))).digest('hex');
    if (seen.has(rowHash)) return [];
    seen.add(rowHash);
    return [{ ...record, rowHash }];
  });
}

export async function importLocalFitments(Model, records, sourceFile = '') {
  // The unique index also protects simultaneous imports from creating duplicates.
  await Model.createIndexes();
  const source = String(sourceFile || '').split(/[\\/]/).at(-1).slice(0, 160);
  let inserted = 0;
  for (let i = 0; i < records.length; i += 500) {
    const result = await Model.bulkWrite(records.slice(i, i + 500).map((record) => ({
      updateOne: { filter: { sku: record.sku, rowHash: record.rowHash },
        update: { $setOnInsert: { ...record, sourceFile: source, importedAt: new Date() } }, upsert: true },
    })), { ordered: false });
    inserted += result.upsertedCount;
  }
  return { inserted, existing: records.length - inserted, rows: records.length };
}
