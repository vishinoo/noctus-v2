/**
 * Trade arithmetic done in code, not by a model: when an agent writes a trade
 * (a ticket, a position plan) with an entry and a stop, the numbers that follow
 * from them are recomputed here before the rows are saved:
 *
 *   rr        reward-to-risk to the first target: |target − entry| ÷ |entry − stop|
 *   shares    floor(NAV × risk_bps / 10,000 ÷ |entry − stop|), capped at the max position size
 *   pct_nav   shares × entry ÷ NAV, as a percent
 *
 * NAV, risk per trade and the max position come from the app's facts (an
 * agent's "Fund NAV: 50M", "Max position size: 10% of NAV"); a row's own
 * risk_bps wins over the default. Rows without what a number needs keep
 * what they have.
 */
const num = (v) => { if (typeof v === 'number') return v; const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };

/** "50M", "$50,000,000", "50 million", "2.5bn" → a number. */
export function parseAmount(v) {
  const s = String(v ?? '').toLowerCase().replace(/,/g, '');
  const n = parseFloat(s.replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(n)) return null;
  // The unit right after the number, with or without a space: 2.5bn, 50 M, 50mm, 300k.
  if (/[\d\s](bn|billion|b)\b/.test(s)) return n * 1e9;
  if (/[\d\s](mm|mn|million|m)\b/.test(s)) return n * 1e6;
  if (/[\d\s](k|thousand)\b/.test(s)) return n * 1e3;
  return n;
}

function factOf(inst, re) {
  for (const a of inst.agents || []) for (const f of a.facts || []) if (re.test(f.label) && String(f.value || '').trim()) return f.value;
  return null;
}

const field = (col, re) => col.fields.find(f => re.test(f));

/** Recompute trade numbers on `rows` of list `key` in place. Returns how many rows changed. */
export function deriveTrades(inst, key, rows) {
  const col = inst.collections?.[key];
  if (!col || !Array.isArray(rows)) return 0;
  // A plan (an entry price), never a held position: the Book's real shares are never resized.
  const fEntry = field(col, /^(entry|entry_?price|planned_?entry)$/i), fStop = field(col, /^(stop|stop_?loss)$/i);
  if (!fEntry || !fStop) return 0;
  const fTarget = field(col, /^(target_?1|target|take_?profit)$/i), fRr = field(col, /^(rr|r_?r|reward_?risk)$/i);
  const fShares = field(col, /^(shares|qty|quantity|units|size)$/i), fPct = field(col, /^(pct_?nav|%_?nav|weight|pct_?of_?nav)$/i), fBps = field(col, /^(risk_?bps)$/i);
  const nav = parseAmount(factOf(inst, /\b(nav|fund size|account size|capital|aum)\b/i));
  const riskFact = factOf(inst, /risk per trade/i);
  const defBps = riskFact === null ? null : /%/.test(String(riskFact)) ? num(riskFact) * 100 : num(riskFact);   // "1%" = 100 bps
  const maxPct = num(factOf(inst, /max(imum)? position/i));
  let changed = 0;
  for (const r of rows) {
    const entry = num(r[fEntry]), stop = num(r[fStop]);
    if (entry === null || stop === null || entry === stop) continue;
    const per = Math.abs(entry - stop);
    const before = JSON.stringify(r);
    if (fTarget && fRr && num(r[fTarget]) !== null) r[fRr] = Math.round((Math.abs(num(r[fTarget]) - entry) / per) * 100) / 100;
    const bps = (fBps && num(r[fBps])) || defBps;
    if (fShares && nav && bps) {
      let shares = Math.floor((nav * bps / 10000) / per);
      if (maxPct) shares = Math.min(shares, Math.floor((nav * maxPct / 100) / entry));
      r[fShares] = shares;
      if (fBps && num(r[fBps]) === null) r[fBps] = bps;
      if (fPct) r[fPct] = Math.round((shares * entry / nav) * 10000) / 100;
    }
    if (JSON.stringify(r) !== before) changed++;
  }
  return changed;
}
