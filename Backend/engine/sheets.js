/**
 * A Google Sheet as the source of a collection: paste the sheet's link once
 * and the table (stock counts, a roster, a price list) stays in step with it.
 *
 * It reads the sheet's CSV export, so any sheet shared as "Anyone with the
 * link can view" works with no sign-in. The sheet is the source of truth: each
 * sync replaces the collection's rows with the sheet's (columns matched to
 * fields by name, as uploads are), then runs the app's data watches, so an
 * item that just dropped to its reorder level starts the ordering agent.
 *
 * Synced when the app is opened, every 15 minutes by the scheduler, and on
 * demand from the Uploads panel.
 */
import axios from 'axios';
import { importRows } from '../lib/tableImport.js';
import { putAppInstance } from '../data/appStore.js';
import { checkWatches } from './appRunner.js';

const EVERY = 15 * 60 * 1000;

/** The CSV export URL for a Google Sheets link (keeps the tab, via gid), or null. */
export function sheetCsvUrl(link) {
  const s = String(link || '').trim();
  const id = s.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)?.[1];
  if (!id) return null;
  const gid = s.match(/[#&?]gid=(\d+)/)?.[1];
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
}

/**
 * Pull one collection's sheet into the app. Records the outcome on
 * inst.sheets[collection] ({ url, syncedAt, rows, mapped, error }) and
 * returns it; the caller saves the instance.
 */
export async function syncSheet(inst, collection) {
  const link = inst.sheets?.[collection];
  const col = inst.collections?.[collection];
  if (!link?.url || !col) return null;
  const csvUrl = sheetCsvUrl(link.url);
  const state = { url: link.url, syncedAt: new Date().toISOString() };
  try {
    const { data, headers } = await axios.get(csvUrl, { timeout: 10000, responseType: 'arraybuffer', maxRedirects: 5 });
    // A private sheet answers with Google's sign-in page, not CSV.
    if (/text\/html/.test(headers['content-type'] || '')) throw new Error('private');
    const { rows, mapped } = await importRows(Buffer.from(data), 'sheet.csv', col.fields);
    if (!mapped.length) throw new Error(`None of the sheet's column headers match ${col.label} (${col.fields.join(', ')}).`);
    // Numbers stay numbers, so totals, charts and "qty <= reorder level" work.
    const numeric = new Set(col.fields.filter(f => ['number', 'money', 'percent'].includes(col.types?.[f])));
    inst.data[collection] = rows.slice(0, 500).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, numeric.has(k) && v !== '' && Number.isFinite(Number(String(v).replace(/[^0-9.\-]/g, ''))) ? Number(String(v).replace(/[^0-9.\-]/g, '')) : v])));
    if (inst.sampleData) inst.sampleData = false;
    Object.assign(state, { rows: rows.length, mapped });
  } catch (err) {
    state.error = err.message === 'private' || err.response?.status === 401 || err.response?.status === 403
      ? 'The sheet isn’t shared. In Google Sheets: Share → General access → Anyone with the link (Viewer).'
      : err.response?.status === 404 ? 'That sheet wasn’t found. Check the link.' : err.message;
  }
  inst.sheets = { ...(inst.sheets || {}), [collection]: state };
  return state;
}

/** Sync every linked sheet (all, or only the stale ones), save, and run the watches. */
export async function syncSheets(inst, { staleOnly = false } = {}) {
  const keys = Object.keys(inst.sheets || {}).filter(k => inst.sheets[k]?.url
    && (!staleOnly || !inst.sheets[k].syncedAt || Date.now() - Date.parse(inst.sheets[k].syncedAt) > EVERY));
  if (!keys.length) return { inst, changed: false };
  for (const k of keys) await syncSheet(inst, k);
  const saved = await putAppInstance(inst);
  await checkWatches(saved).catch(err => console.warn('[sheets] watches:', err.message));
  return { inst: saved, changed: true };
}
