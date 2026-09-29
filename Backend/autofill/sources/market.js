/**
 * Market data from Yahoo Finance's public endpoints (what yfinance reads; no
 * key). A row with a ticker gets its company, its live price and day move,
 * and — when the row has a time or date (a trade) — the price at that moment.
 * Crypto and FX work too with Yahoo symbols (BTC-USD, EURUSD=X).
 */
import axios from 'axios';
import { quotes } from '../../lib/market.js';
import { field, blank, num } from '../util.js';

const HTTP = axios.create({ timeout: 6000, headers: { 'User-Agent': 'Mozilla/5.0 (Noctus)' } });
const clean = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9.\-=^]/g, '').slice(0, 15);
const HIST = new Map(); // `${symbol}|${minute}` → price

// Trade times are market times: a time written without a zone is New York time.
function nyToUtc(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const ny = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const utc = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
  return guess + (utc - ny);
}
const todayNy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).split('-').map(Number);

/** A time from a row: a timestamp, a date (that day's close), a time today ("09:45"), or null. */
export function whenOf(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let t = null, m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) t = nyToUtc(+m[1], +m[2], +m[3], 16, 0);                       // a date: the close
  else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2})?$/))) t = nyToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]); // no zone: NY
  else if ((m = s.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i))) {                                                   // a time: today
    let h = +m[1]; if (m[3]) h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0);
    const [y, mo, d] = todayNy(); t = nyToUtc(y, mo, d, h, +m[2]);
  } else t = Date.parse(s);
  return Number.isFinite(t) && t <= Date.now() + 60_000 ? t : null;
}

/**
 * The price of `symbol` at time `t`: the last candle at or before it. Yahoo keeps
 * 1-minute candles for ~7 days, 5-minute for ~60, then daily.
 */
export async function priceAt(symbol, t) {
  const s = clean(symbol);
  if (!s || !t) return null;
  const key = `${s}|${Math.floor(t / 60000)}`;
  if (HIST.has(key)) return HIST.get(key);
  const age = Date.now() - t;
  const interval = age < 6 * 864e5 ? '1m' : age < 55 * 864e5 ? '5m' : '1d';
  const pad = interval === '1d' ? 5 * 864e5 : 3 * 3600e3;
  try {
    const { data } = await HTTP.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}`, {
      params: { interval, period1: Math.floor((t - pad) / 1000), period2: Math.floor((t + (interval === '1d' ? 864e5 : 120e3)) / 1000) },
    });
    const r = data?.chart?.result?.[0];
    const ts = r?.timestamp || [], close = r?.indicators?.quote?.[0]?.close || [];
    let price = null;
    for (let i = 0; i < ts.length; i++) if (ts[i] * 1000 <= t + 60e3 && Number.isFinite(close[i])) price = close[i];
    if (price === null) price = close.find(Number.isFinite) ?? null; // before the first candle (pre-market): the open
    // Nothing at that minute (a weekend, a holiday, after hours): the last close before it.
    if (price === null && interval !== '1d') {
      const { data: d2 } = await HTTP.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}`, {
        params: { interval: '1d', period1: Math.floor((t - 10 * 864e5) / 1000), period2: Math.floor((t + 864e5) / 1000) },
      });
      const r2 = d2?.chart?.result?.[0], ts2 = r2?.timestamp || [], c2 = r2?.indicators?.quote?.[0]?.close || [];
      for (let i = 0; i < ts2.length; i++) if (ts2[i] * 1000 <= t && Number.isFinite(c2[i])) price = c2[i];
    }
    const out = price === null ? null : Math.round(price * 100) / 100;
    HIST.set(key, out);
    if (HIST.size > 5000) HIST.clear();
    return out;
  } catch { return null; }
}

export default {
  name: 'market',
  detect(col) {
    const ticker = field(col, /^(ticker|symbol|stock|asset|coin)$/i);
    if (!ticker) return null;
    const plan = {
      ticker,
      // Time fields, most specific first; each row uses the first one it has filled.
      when: [/^(entry_?time|entry_?date|opened|open_?time|trade_?time|trade_?date|bought|bought_?at)$/i, /^(datetime|timestamp|time)$/i, /^(date|day|when)$/i]
        .map(re => field(col, re)).filter(Boolean),
      name: field(col, /^(name|company|company_name|asset_name)$/i),
      entry: field(col, /^(entry|entry_?price|buy_?price|open_?price|price_?in|cost_?basis|avg_?price|fill_?price)$/i),
      live: field(col, /^(price|current|current_?price|last|last_?price|mark|now_?price|market_?price)$/i),
      change: field(col, /^(day|change|day_?pct|change_?pct|today|day_?change)$/i),
      currency: field(col, /^currency$/i),
      exchange: field(col, /^(exchange|market)$/i),
    };
    if (!plan.when.length) plan.when = null;
    return Object.values(plan).filter(Boolean).length > 1 ? plan : null;
  },
  async fill(rows, p, { deadline }) {
    const withTicker = rows.filter(r => !blank(r[p.ticker]));
    if (!withTicker.length) return;
    for (const r of withTicker) r[p.ticker] = clean(r[p.ticker]);
    // Live quotes for everyone (one batched, cached call).
    const needLive = withTicker.filter(r => (p.name && blank(r[p.name])) || p.live || p.change || (p.currency && blank(r[p.currency])) || (p.exchange && blank(r[p.exchange])));
    const q = needLive.length ? await quotes(needLive.map(r => r[p.ticker])).catch(() => ({})) : {};
    for (const r of needLive) {
      const x = q[r[p.ticker]];
      if (!x) continue;
      if (p.name && blank(r[p.name])) r[p.name] = x.name;
      if (p.live && x.price !== null) r[p.live] = x.price;
      if (p.change && x.dayPct !== null) r[p.change] = x.dayPct;
      if (p.currency && blank(r[p.currency]) && x.currency) r[p.currency] = x.currency;
      if (p.exchange && blank(r[p.exchange]) && x.exchange) r[p.exchange] = x.exchange;
    }
    // The price at the trade's time, once (it doesn't change).
    if (p.entry && p.when) {
      for (const r of withTicker) {
        if (!blank(r[p.entry]) || Date.now() > deadline) continue;
        const t = p.when.map(f => whenOf(r[f])).find(Boolean);
        const price = t ? await priceAt(r[p.ticker], t) : null;
        if (price !== null) r[p.entry] = price;
      }
    } else if (p.entry && !p.when) {
      // No time column: a new row's entry is today's price.
      for (const r of withTicker) if (blank(r[p.entry]) && q[r[p.ticker]]?.price != null) r[p.entry] = q[r[p.ticker]].price;
    }
    // Keep numbers as numbers.
    for (const r of withTicker) for (const f of [p.entry, p.live, p.change]) if (f && typeof r[f] === 'string' && num(r[f]) !== null) r[f] = num(r[f]);
  },
};
