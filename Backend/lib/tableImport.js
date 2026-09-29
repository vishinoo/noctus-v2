/**
 * Spreadsheet → app collection rows.
 *
 * Some uploads are data, not reading material: a watchlist CSV should become
 * watchlist rows, a lead list should become deals. Headers are matched to the
 * collection's fields by name and a few common synonyms ("Symbol" → ticker,
 * "Company" → name); columns that match nothing are ignored, and rows with no
 * value for the first field are skipped rather than imported blank.
 */

const SYNONYMS = {
  ticker:  ['ticker', 'symbol', 'stock', 'code'],
  name:    ['name', 'company', 'company name', 'description', 'security', 'account', 'deal', 'deal name'],
  title:   ['title', 'paper', 'article'],
  authors: ['authors', 'author', 'by'],
  year:    ['year', 'published', 'date'],
  company: ['company', 'employer', 'organisation', 'organization'],
  role:    ['role', 'title', 'position', 'job'],
  stage:   ['stage', 'status', 'deal stage'],
  value:   ['value', 'amount', 'mrr', 'deal value'],
  note:    ['note', 'notes', 'comment'],
  code:    ['code', 'course', 'course code'],
  due:     ['due', 'due date', 'deadline'],
};

/** Minimal RFC-4180 CSV parser: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(v => String(v).trim()));
}

async function tableFrom(buffer, filename) {
  const ext = filename.split('.').pop()?.toLowerCase();
  if (ext === 'xlsx' || ext === 'xls') {
    const XLSX = (await import('xlsx')).default;
    const wb = XLSX.read(buffer, { type: 'buffer' });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false })
      .filter(r => r.some(v => String(v ?? '').trim()));
  }
  return parseCsv(buffer.toString('utf-8'));
}

/**
 * Rows for a collection with the given fields. Returns { rows, mapped } where
 * `mapped` lists which fields a column was found for.
 */
export async function importRows(buffer, filename, fields) {
  const table = await tableFrom(buffer, filename);
  if (table.length < 2) return { rows: [], mapped: [] };
  // "Reorder At", "reorder_at" and "Reorder-at" are the same column.
  const flat = (x) => String(x ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const header = table[0].map(flat);
  const colFor = {};
  for (const f of fields) {
    const names = [f, ...(SYNONYMS[f] || [])].map(flat);
    const idx = header.findIndex(h => names.includes(h));
    if (idx >= 0 && !Object.values(colFor).includes(idx)) colFor[f] = idx;
  }
  const mapped = Object.keys(colFor);
  if (!mapped.length) return { rows: [], mapped };
  const first = fields.find(f => f in colFor);
  const rows = table.slice(1).map(r => {
    const o = {};
    for (const f of fields) o[f] = f in colFor ? String(r[colFor[f]] ?? '').trim() : '';
    return o;
  }).filter(o => o[first]);
  return { rows, mapped };
}
