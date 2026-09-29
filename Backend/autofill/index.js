/**
 * Auto-fill: people type the one or two things only they know (a ticker and
 * a time, a run's distance and duration, a city and a date), and everything
 * that can be looked up or worked out is filled in for them.
 *
 * Any app, any collection: each source says which fields it recognises (by
 * name and type) and fills what's empty. It never overwrites what a person
 * typed, except calculated fields (P&L, pace, days left), which are
 * recomputed from their inputs. Every lookup is best-effort with a short
 * timeout: a failed lookup leaves the field for the person to fill.
 *
 *   autofillRows(col, rows)          fill rows in place; returns how many changed
 *   AUTOFILL_GUIDE                   what the app builder and editor are told
 *
 * Sources: sources/market.js (Yahoo Finance), sources/derive.js (maths),
 * sources/lookups.js (weather, currency, books, link titles).
 */
import market from './sources/market.js';
import derive from './sources/derive.js';
import { weather, currency, books, links } from './sources/lookups.js';

// Order matters: lookups first, then the maths that uses what they filled.
const SOURCES = [market, weather, currency, books, links, derive];

export { field, blank, num } from './util.js';

/** Fill what can be filled in `rows` (in place). Returns how many rows changed. Never throws. */
export async function autofillRows(col, rows) {
  if (!col?.fields?.length || !Array.isArray(rows) || !rows.length) return 0;
  const before = rows.map(r => JSON.stringify(r));
  const deadline = Date.now() + 9000; // a save never waits more than ~9s on lookups
  for (const src of SOURCES) {
    const plan = src.detect(col);
    if (!plan) continue;
    try { await src.fill(rows, plan, { deadline }); }
    catch (e) { console.warn(`[autofill] ${src.name}:`, e.message); }
  }
  return rows.reduce((n, r, i) => n + (JSON.stringify(r) !== before[i] ? 1 : 0), 0);
}

/** Fill every collection of an app that a source recognises (in place). */
export async function autofillApp(inst) {
  let changed = 0;
  for (const [key, col] of Object.entries(inst.collections || {})) changed += await autofillRows(col, inst.data?.[key] || []);
  return changed;
}

/**
 * Told to the app builder and the dashboard editor (via WIDGET_GUIDE), so the
 * collections they design ask for as little as possible.
 */
export const AUTOFILL_GUIDE = `Data entry — ask for as little as possible; Noctus fills the rest automatically (fields are matched by name):
- Markets: a "ticker" (plus a "date"/"time"/"entry_time" field for trades) fills "company", "entry_price" (the price at that time), "price"/"current_price" (live), "change_pct", and with "shares" + "exit_price" also "pnl", "pnl_pct" and "r_multiple" (with a "stop"). For a trading journal the user enters only ticker, side and time; stops, targets, exits and notes are optional columns edited later.
- Maths: "pnl"/"pnl_pct" from entry/exit/shares, "pace" from distance and duration, "days_left" from a due date, "weekday" from a date, "total" from quantity × price, "duration" from start and end.
- Weather: a "location"/"city" and a date fill "weather"/"temp" (for runs, events, trips).
- Money: "amount" + "currency" fill "amount_usd" (or amount_<cur>).
- Books: a "book"/"title" or "isbn" fills "author", "pages", "year".
- Links: a "url"/"link" fills "page_title".
Name fields exactly like this so they fill. Put the fields people must type first; auto-filled fields after them. Health data (steps, sleep, heart rate, workouts) arrives from Apple Health through the app's capture link: use fields named date, steps, sleep_hours, resting_hr, active_kcal, workout, distance_km, duration_min.`;
