/**
 * Worked-out fields: the maths people do by hand in a spreadsheet. These are
 * recomputed whenever their inputs change (a calculated field isn't something
 * a person types), and left alone when an input is missing.
 *
 *   pnl, pnl_pct, r_multiple   trades: entry, exit (or live price), shares, side, stop
 *   pace                       runs: duration and distance (min per km/mile)
 *   total                      quantity × price / unit_cost
 *   days_left                  a due date
 *   weekday                    a date
 *   duration                   start and end times
 */
import { field, blank, num, round } from '../util.js';

const dateOf = (v) => { const t = Date.parse(String(v || '').trim()); return Number.isFinite(t) ? new Date(t) : null; };
function minutesOf(v) {
  const s = String(v ?? '').trim();
  const hms = s.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);          // 1:05:30 or 45:10
  if (hms) return hms[3] !== undefined ? (+hms[1]) * 60 + (+hms[2]) + (+hms[3]) / 60 : (+hms[1]) + (+hms[2]) / 60;
  return num(s);
}
const clock = (mins) => `${Math.floor(mins)}:${String(Math.round((mins % 1) * 60)).padStart(2, '0')}`;

export default {
  name: 'derive',
  detect(col) {
    const f = (re, types) => field(col, re, types);
    const p = {
      entry: f(/^(entry|entry_?price|buy_?price|open_?price|price_?in|avg_?price|fill_?price)$/i),
      exit: f(/^(exit|exit_?price|sell_?price|close_?price|price_?out)$/i),
      live: f(/^(price|current|current_?price|last|last_?price|mark)$/i),
      shares: f(/^(shares|qty|quantity|size|units|contracts|position_?size)$/i),
      side: f(/^(side|direction|long_?short|type)$/i),
      stop: f(/^(stop|stop_?loss|sl)$/i),
      pnl: f(/^(pnl|p_?l|profit|profit_?loss|gain|realized_?pnl)$/i),
      pnlPct: f(/^(pnl_?pct|return|return_?pct|gain_?pct|pct_?return|roi)$/i),
      r: f(/^(r|r_?multiple|rr|risk_?reward)$/i),
      distance: f(/^(distance|km|miles|distance_?km|distance_?mi)$/i),
      duration: f(/^(duration|time_?min|minutes|moving_?time|duration_?min|elapsed)$/i),
      pace: f(/^(pace|pace_?min_?km|pace_?min_?mi|avg_?pace)$/i),
      qty: f(/^(qty|quantity|count|units)$/i),
      unit: f(/^(unit_?price|unit_?cost|price_?each|cost_?each|rate)$/i),
      total: f(/^(total|total_?cost|amount_?total|line_?total|subtotal)$/i),
      due: f(/^(due|due_?date|deadline)$/i),
      daysLeft: f(/^(days_?left|days_?until|days_?to_?go)$/i),
      date: f(/^(date|day|when|entry_?date|trade_?date)$/i),
      weekday: f(/^(weekday|day_?of_?week|dow)$/i),
      // A plain date column next to a timestamp (a trade's entry time): the date follows it.
      dateOnly: f(/^(date|day)$/i), stamp: f(/^(entry_?time|trade_?time|opened|datetime|timestamp|time|start_?time)$/i),
      start: f(/^(start|start_?time|from|begin)$/i),
      end: f(/^(end|end_?time|to|finish)$/i),
      spent: f(/^(duration|hours|time_?spent|elapsed)$/i),
    };
    const can = (p.entry && (p.pnl || p.pnlPct || p.r)) || (p.pace && p.distance && p.duration) || (p.total && p.qty && p.unit)
      || (p.daysLeft && p.due) || (p.weekday && p.date) || (p.spent && p.start && p.end && p.spent !== p.duration) || (p.dateOnly && p.stamp);
    return can ? p : null;
  },
  async fill(rows, p) {
    for (const r of rows) {
      if (p.dateOnly && p.stamp && blank(r[p.dateOnly])) {
        const s = String(r[p.stamp] || '').trim();
        const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
        if (m) r[p.dateOnly] = m[1];
        else if (/^\d{1,2}:\d{2}/.test(s)) r[p.dateOnly] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      }
      // Trades
      const entry = p.entry ? num(r[p.entry]) : null;
      if (entry) {
        const exit = p.exit ? num(r[p.exit]) : null;
        const to = exit ?? (p.live ? num(r[p.live]) : null);
        const short = p.side && /short|sell/i.test(String(r[p.side] || ''));
        if (to !== null) {
          const move = short ? entry - to : to - entry;
          if (p.pnlPct) r[p.pnlPct] = round((move / entry) * 100, 2);
          const sh = p.shares ? num(r[p.shares]) : null;
          if (p.pnl && sh) r[p.pnl] = round(move * sh, 2);
          const stop = p.stop ? num(r[p.stop]) : null;
          if (p.r && stop !== null && stop !== entry) r[p.r] = round(move / Math.abs(entry - stop), 2);
        }
      }
      // Runs
      if (p.pace && p.distance && p.duration) {
        const d = num(r[p.distance]), m = minutesOf(r[p.duration]);
        if (d && m) r[p.pace] = clock(m / d);
      }
      // Totals
      if (p.total && p.qty && p.unit) {
        const q = num(r[p.qty]), u = num(r[p.unit]);
        if (q !== null && u !== null) r[p.total] = round(q * u, 2);
      }
      // Dates
      if (p.daysLeft && p.due) {
        const d = dateOf(r[p.due]);
        if (d) r[p.daysLeft] = Math.ceil((d - new Date(new Date().toDateString())) / 864e5);
      }
      if (p.weekday && p.date && blank(r[p.weekday])) {
        const d = dateOf(r[p.date]);
        if (d) r[p.weekday] = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
      }
      if (p.spent && p.start && p.end && p.spent !== p.duration) {
        const a = dateOf(r[p.start]) || null, b = dateOf(r[p.end]) || null;
        const mins = a && b ? (b - a) / 60000 : null;
        if (mins !== null && mins >= 0) r[p.spent] = /hour/i.test(p.spent) ? round(mins / 60, 2) : Math.round(mins);
      }
    }
  },
};
