/**
 * Live market data from Yahoo Finance's public endpoints (the same source the
 * yfinance library reads; no key needed). Used to fill in watchlists — name,
 * price, day and week moves — so nobody types them, and to give finance
 * agents real quotes to work from.
 *
 * Quotes are cached for five minutes. Every call is best-effort: a symbol
 * Yahoo doesn't know, or a network failure, just comes back without data.
 */
import axios from 'axios';

const HTTP = axios.create({ timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0 (Noctus)' } });
const CACHE = new Map();       // symbol → { at, quote }
const TTL = 5 * 60 * 1000;

const clean = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9.\-=^]/g, '').slice(0, 15);
const round = (n, d = 2) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);

/** One symbol's quote: { symbol, name, price, currency, dayPct, weekPct, high52, low52, exchange } or null. */
export async function quote(symbol) {
  const s = clean(symbol);
  if (!s) return null;
  const hit = CACHE.get(s);
  if (hit && Date.now() - hit.at < TTL) return hit.quote;
  try {
    const { data } = await HTTP.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}`, { params: { range: '5d', interval: '1d' } });
    const r = data?.chart?.result?.[0];
    const m = r?.meta;
    if (!m?.regularMarketPrice) { CACHE.set(s, { at: Date.now(), quote: null }); return null; }
    const closes = (r.indicators?.quote?.[0]?.close || []).filter(Number.isFinite);
    const price = m.regularMarketPrice;
    const prev = closes.length >= 2 ? closes[closes.length - 2] : m.chartPreviousClose;
    const first = closes[0] ?? m.chartPreviousClose;
    const q = {
      symbol: m.symbol || s, name: m.longName || m.shortName || s, price: round(price), currency: m.currency || 'USD',
      dayPct: prev ? round(((price - prev) / prev) * 100) : null,
      weekPct: first ? round(((price - first) / first) * 100) : null,
      high52: round(m.fiftyTwoWeekHigh), low52: round(m.fiftyTwoWeekLow), exchange: m.fullExchangeName || m.exchangeName || '',
      at: new Date().toISOString(),
    };
    CACHE.set(s, { at: Date.now(), quote: q });
    return q;
  } catch {
    return hit?.quote || null;
  }
}

/** Several quotes at once (a few in parallel), keyed by symbol. */
export async function quotes(symbols = []) {
  const list = [...new Set(symbols.map(clean).filter(Boolean))].slice(0, 40);
  const out = {};
  for (let i = 0; i < list.length; i += 6) {
    const chunk = await Promise.all(list.slice(i, i + 6).map(quote));
    chunk.forEach((q, j) => { if (q) out[list[i + j]] = q; });
  }
  return out;
}

/** Ticker search for the add box: [{ symbol, name, type, exchange }]. */
export async function searchSymbols(q) {
  const text = String(q || '').trim().slice(0, 40);
  if (!text) return [];
  try {
    const { data } = await HTTP.get('https://query1.finance.yahoo.com/v1/finance/search', { params: { q: text, quotesCount: 8, newsCount: 0 } });
    return (data?.quotes || [])
      .filter(x => x.symbol && ['EQUITY', 'ETF', 'INDEX', 'MUTUALFUND', 'CRYPTOCURRENCY', 'CURRENCY'].includes(x.quoteType))
      .map(x => ({ symbol: x.symbol, name: x.shortname || x.longname || x.symbol, type: x.quoteType, exchange: x.exchDisp || x.exchange || '' }))
      .slice(0, 8);
  } catch {
    return [];
  }
}

/** The collection field that holds tickers, if the collection has one. */
export const tickerField = (col) => (col?.fields || []).find(f => /^(ticker|symbol|stock)$/i.test(f)) || null;

/**
 * Fill market fields on rows that have a ticker: whichever of these the
 * collection has — name/company, price, day, week — are written from live
 * quotes. Returns how many rows changed.
 */
export async function enrichRows(col, rows) {
  const tf = tickerField(col);
  if (!tf || !rows?.length) return 0;
  const f = (re) => col.fields.find(x => re.test(x));
  const nameF = f(/^(name|company)$/i), priceF = f(/^(price|last)$/i), dayF = f(/^(day|change|day_?pct|today)$/i), weekF = f(/^(week|week_?pct|wk)$/i);
  if (!nameF && !priceF && !dayF && !weekF) return 0;
  const qs = await quotes(rows.map(r => r[tf]));
  let changed = 0;
  for (const r of rows) {
    const q = qs[clean(r[tf])];
    if (!q) continue;
    if (nameF && !String(r[nameF] || '').trim()) r[nameF] = q.name;
    if (priceF) r[priceF] = q.price;
    if (dayF && q.dayPct !== null) r[dayF] = q.dayPct;
    if (weekF && q.weekPct !== null) r[weekF] = q.weekPct;
    changed++;
  }
  return changed;
}

// Price history for charts and sparklines: range → Yahoo interval.
const RANGES = { '5d': '30m', '1mo': '1d', '3mo': '1d', '6mo': '1d', '1y': '1d', '5y': '1wk' };
const HIST = new Map();        // `${symbol}|${range}` → { at, data }
const HIST_TTL = 15 * 60 * 1000;

/** A symbol's closes over `range`: { symbol, range, points: [{ t, c }], first, last, changePct } or null. */
export async function history(symbol, range = '1mo') {
  const s = clean(symbol);
  const r = RANGES[range] ? range : '1mo';
  if (!s) return null;
  const key = `${s}|${r}`;
  const hit = HIST.get(key);
  if (hit && Date.now() - hit.at < HIST_TTL) return hit.data;
  try {
    const { data } = await HTTP.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}`, { params: { range: r, interval: RANGES[r] } });
    const res = data?.chart?.result?.[0];
    const ts = res?.timestamp || [], cl = res?.indicators?.quote?.[0]?.close || [];
    const points = ts.map((t, i) => ({ t: t * 1000, c: round(cl[i]) })).filter(p => Number.isFinite(p.c));
    if (!points.length) return null;
    const out = { symbol: res.meta?.symbol || s, range: r, currency: res.meta?.currency || 'USD', points, first: points[0].c, last: points.at(-1).c, changePct: round(((points.at(-1).c - points[0].c) / points[0].c) * 100) };
    HIST.set(key, { at: Date.now(), data: out });
    if (HIST.size > 500) HIST.clear();
    return out;
  } catch {
    return hit?.data || null;
  }
}

// ── Technicals, computed from a year of daily candles (no model guesses a number) ──

const TECH = new Map();          // symbol → { at, data }
const TECH_TTL = 30 * 60 * 1000;
const sma = (xs, n) => (xs.length >= n ? xs.slice(-n).reduce((a, v) => a + v, 0) / n : null);
const pctChg = (xs, n) => (xs.length > n ? ((xs.at(-1) - xs.at(-1 - n)) / xs.at(-1 - n)) * 100 : null);

function rsi(closes, n = 14) {
  if (closes.length <= n) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - n; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) gain += d; else loss -= d; }
  if (!loss) return 100;
  return 100 - 100 / (1 + gain / loss);
}
function atr(h, l, c, n = 14) {
  if (c.length <= n) return null;
  const tr = [];
  for (let i = c.length - n; i < c.length; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  return tr.reduce((a, v) => a + v, 0) / n;
}

async function daily(symbol) {
  const s = clean(symbol);
  const hit = TECH.get(s);
  if (hit && Date.now() - hit.at < TECH_TTL) return hit.data;
  try {
    const { data } = await HTTP.get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}`, { params: { range: '1y', interval: '1d' } });
    const r = data?.chart?.result?.[0];
    const q = r?.indicators?.quote?.[0] || {};
    const rows = (r?.timestamp || []).map((t, i) => ({ t, o: q.open?.[i], h: q.high?.[i], l: q.low?.[i], c: q.close?.[i], v: q.volume?.[i] })).filter(x => Number.isFinite(x.c) && Number.isFinite(x.h) && Number.isFinite(x.l));
    const out = rows.length ? { symbol: r.meta?.symbol || s, name: r.meta?.longName || r.meta?.shortName || s, currency: r.meta?.currency || 'USD', rows } : null;
    TECH.set(s, { at: Date.now(), data: out });
    if (TECH.size > 300) TECH.clear();
    return out;
  } catch { return hit?.data || null; }
}

/**
 * A ticker's technical picture from a year of daily candles: returns over 1d/1w/1m/3m/6m,
 * the 20/50/200-day moving averages and where price sits against them, RSI(14), ATR(14) in
 * $ and %, the 52-week range, volume against its 20-day average, and relative strength
 * against SPY over 3 months. Null when there's no data.
 */
export async function technicals(symbol, bench = null) {
  const d = await daily(symbol);
  if (!d || d.rows.length < 30) return null;
  const c = d.rows.map(x => x.c), h = d.rows.map(x => x.h), l = d.rows.map(x => x.l), v = d.rows.map(x => x.v || 0);
  const last = c.at(-1), a = atr(h, l, c);
  const m20 = sma(c, 20), m50 = sma(c, 50), m200 = sma(c, 200);
  const hi = Math.max(...h), lo = Math.min(...l);
  const vol20 = sma(v.slice(0, -1), 20);
  const r3m = pctChg(c, 63);
  const b = bench ? await daily(bench).catch(() => null) : null;
  const b3m = b ? pctChg(b.rows.map(x => x.c), 63) : null;
  return {
    symbol: d.symbol, name: d.name, last: round(last), currency: d.currency,
    ret: { d1: round(pctChg(c, 1)), w1: round(pctChg(c, 5)), m1: round(pctChg(c, 21)), m3: round(r3m), m6: round(pctChg(c, 126)) },
    sma: { s20: round(m20), s50: round(m50), s200: round(m200) },
    vsSma: { s20: m20 ? round(((last - m20) / m20) * 100) : null, s50: m50 ? round(((last - m50) / m50) * 100) : null, s200: m200 ? round(((last - m200) / m200) * 100) : null },
    trend: m50 && m200 ? (last > m50 && m50 > m200 ? 'uptrend' : last < m50 && m50 < m200 ? 'downtrend' : 'mixed') : 'n/a',
    rsi14: round(rsi(c), 1), atr14: round(a), atrPct: a ? round((a / last) * 100) : null,
    high52: round(hi), low52: round(lo), fromHigh: round(((last - hi) / hi) * 100), fromLow: round(((last - lo) / lo) * 100),
    volVsAvg: vol20 ? round(v.at(-1) / vol20, 2) : null,
    rs3mVsSpy: r3m !== null && b3m !== null ? round(r3m - b3m) : null,
  };
}

/** One line per ticker, for an agent to read. */
export const techLine = (t) => `${t.symbol} (${t.name}) ${t.last} ${t.currency} | ret 1d ${t.ret.d1}% 1w ${t.ret.w1}% 1m ${t.ret.m1}% 3m ${t.ret.m3}% 6m ${t.ret.m6}% | ${t.trend}; vs SMA20 ${t.vsSma.s20}% SMA50 ${t.vsSma.s50}% SMA200 ${t.vsSma.s200}% | RSI14 ${t.rsi14} | ATR14 ${t.atr14} (${t.atrPct}%) | 52w ${t.low52}-${t.high52} (${t.fromHigh}% from high) ${t.volVsAvg !== null ? ` | vol ${t.volVsAvg}x 20d avg` : ''}${t.rs3mVsSpy !== null ? ` | RS vs SPY 3m ${t.rs3mVsSpy > 0 ? '+' : ''}${t.rs3mVsSpy}pts` : ''}`;

// The tape a macro or regime call reads: indexes, rates, volatility, dollar, commodities, sectors.
export const MARKET_BOARD = ['SPY', 'QQQ', 'IWM', 'DIA', '^VIX', 'TLT', 'IEF', 'HYG', 'UUP', 'GLD', 'USO', 'BTC-USD', 'XLK', 'XLF', 'XLE', 'XLV', 'XLY', 'XLP', 'XLI', 'XLU', 'XLB', 'XLRE', 'XLC'];

/** Technicals for many tickers at once (a few in parallel), as lines; failures are skipped. */
export async function technicalLines(symbols, { bench = 'SPY', max = 25 } = {}) {
  const list = [...new Set(symbols.map(clean).filter(Boolean))].slice(0, max);
  const out = [];
  for (let i = 0; i < list.length; i += 5) {
    const got = await Promise.all(list.slice(i, i + 5).map(s => technicals(s, s === bench ? null : bench).catch(() => null)));
    for (const t of got) if (t) out.push(techLine(t));
  }
  return out;
}
