/** Small helpers the auto-fill sources share. */

/** A collection field whose name matches `re` (and, if given, whose type is one of `types`). */
export function field(col, re, types = null) {
  return (col?.fields || []).find(f => re.test(f) && (!types || !col.types?.[f] || types.includes(col.types[f]))) || null;
}
export const blank = (v) => v === undefined || v === null || String(v).trim() === '' || String(v).trim() === '—';
export const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };
export const round = (n, d = 2) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
