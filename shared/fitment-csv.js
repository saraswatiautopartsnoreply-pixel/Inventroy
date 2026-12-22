export const fitmentColumns = ['sku', 'make', 'model', 'year', 'chassis', 'kw', 'hp', 'ccm'];
const limits = { sku: 80, make: 120, model: 240, year: 100, chassis: 160, kw: 40, hp: 40, ccm: 40 };

export function normalizeFitmentRecord(input) {
  const record = Object.fromEntries(fitmentColumns.map((key) => [key, typeof input?.[key] === 'string' ? input[key].trim() : '']));
  record.sku = record.sku.toUpperCase();
  if (!record.sku || !fitmentColumns.slice(1).some((key) => record[key]) || fitmentColumns.some((key) => record[key].length > limits[key])) {
    throw new Error('Enter a SKU and at least one vehicle field, within the field size limits.');
  }
  return record;
}

// State is retained between chunks, including inside quoted fields and CRLF pairs.
export class FitmentCsvParser {
  constructor() {
    this.header = null;
    this.row = [];
    this.field = '';
    this.quoted = false;
    this.afterQuote = false;
    this.skipLF = false;
    this.started = false;
    this.rowNumber = 0;
  }

  push(chunk, final = false) {
    const records = [];
    const endField = () => { this.row.push(this.field); this.field = ''; this.afterQuote = false; };
    const endRow = () => {
      endField();
      const row = this.row;
      this.row = [];
      if (!row.some((value) => value.trim())) return;
      this.rowNumber++;
      if (!this.header) {
        this.header = row.map((value) => value.trim().toLowerCase());
        if (new Set(this.header).size !== this.header.length || !this.header.includes('sku') || !fitmentColumns.slice(1).some((key) => this.header.includes(key))) {
          throw new Error('CSV must contain SKU and at least one vehicle field header.');
        }
        return;
      }
      if (row.length !== this.header.length) throw new Error('CSV row ' + this.rowNumber + ' has the wrong number of columns.');
      try {
        records.push(normalizeFitmentRecord(Object.fromEntries(fitmentColumns.map((key) => [key, this.header.includes(key) ? row[this.header.indexOf(key)] : '']))));
      } catch (error) { throw new Error('CSV row ' + this.rowNumber + ': ' + error.message); }
    };
    for (const char of chunk) {
      if (!this.started) { this.started = true; if (char === '\uFEFF') continue; }
      if (this.skipLF) { this.skipLF = false; if (char === '\n') continue; }
      if (this.quoted) {
        if (char === '"') { this.quoted = false; this.afterQuote = true; }
        else this.field += char;
      } else if (this.afterQuote && char === '"') {
        this.field += '"'; this.quoted = true; this.afterQuote = false;
      } else if (char === ',') endField();
      else if (char === '\r' || char === '\n') { endRow(); this.skipLF = char === '\r'; }
      else if (char === '"') {
        if (this.field || this.afterQuote) throw new Error('Invalid quote in CSV.');
        this.quoted = true;
      } else if (this.afterQuote) {
        if (!/\s/.test(char)) throw new Error('Unexpected text after a quoted CSV field.');
      } else this.field += char;
      if (this.field.length > 10000 || this.row.length > 100) throw new Error('CSV field or row is too large.');
    }
    if (final) {
      if (this.quoted) throw new Error('CSV has an unclosed quoted field.');
      if (this.field || this.row.length || this.afterQuote) endRow();
      if (!this.header || this.rowNumber < 2) throw new Error('CSV contains no fitment rows.');
    }
    return records;
  }
}

export async function* readFitmentCsv(chunks) {
  const parser = new FitmentCsvParser();
  for await (const chunk of chunks) {
    for (const record of parser.push(chunk)) yield record;
  }
  for (const record of parser.push('', true)) yield record;
}
