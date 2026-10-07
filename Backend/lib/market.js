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
