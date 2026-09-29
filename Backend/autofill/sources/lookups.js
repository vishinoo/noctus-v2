/**
 * Free lookups with no key: weather (Open-Meteo), currency (Frankfurter, ECB
 * rates), books (Open Library) and link titles. Each fills empty fields only,
 * caches what it learns, and gives up quietly after a short timeout.
 */
import axios from 'axios';
import { field, blank, num, round } from '../util.js';

const HTTP = axios.create({ timeout: 5000, headers: { 'User-Agent': 'Noctus/2 (autofill)' } });
const cache = new Map();
async function cached(key, fn) {
  if (cache.has(key)) return cache.get(key);
  const v = await fn().catch(() => null);
  cache.set(key, v);
  if (cache.size > 3000) cache.clear();
  return v;
}
const dayOf = (v) => { const t = Date.parse(String(v || '').trim()); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null; };

const WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog', 51: 'Drizzle', 53: 'Drizzle', 55: 'Drizzle', 61: 'Rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm' };

export const weather = {
  name: 'weather',
  detect(col) {
    const place = field(col, /^(location|city|place|where|venue)$/i);
    const out = field(col, /^(weather|conditions)$/i), temp = field(col, /^(temp|temperature|temp_?c)$/i);
    const date = field(col, /^(date|day|when|start|event_?date)$/i);
    return place && (out || temp) ? { place, out, temp, date } : null;
  },
  async fill(rows, p, { deadline }) {
    for (const r of rows) {
      if (Date.now() > deadline || blank(r[p.place]) || ((!p.out || !blank(r[p.out])) && (!p.temp || !blank(r[p.temp])))) continue;
      const geo = await cached(`geo:${String(r[p.place]).toLowerCase()}`, async () => {
        const { data } = await HTTP.get('https://geocoding-api.open-meteo.com/v1/search', { params: { name: String(r[p.place]).slice(0, 60), count: 1 } });
        const g = data?.results?.[0]; return g ? { lat: g.latitude, lon: g.longitude } : null;
      });
      if (!geo) continue;
      const day = (p.date && dayOf(r[p.date])) || new Date().toISOString().slice(0, 10);
      const past = day < new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
      const w = await cached(`wx:${geo.lat},${geo.lon},${day}`, async () => {
        const { data } = await HTTP.get(past ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast', {
          params: { latitude: geo.lat, longitude: geo.lon, daily: 'weather_code,temperature_2m_max', start_date: day, end_date: day, timezone: 'auto' },
        });
        const d = data?.daily; return d?.time?.length ? { code: d.weather_code?.[0], max: d.temperature_2m_max?.[0] } : null;
      });
      if (!w) continue;
      if (p.out && blank(r[p.out]) && w.code != null) r[p.out] = `${WMO[w.code] || 'Mixed'}${w.max != null ? `, ${Math.round(w.max)}°C` : ''}`;
      if (p.temp && blank(r[p.temp]) && w.max != null) r[p.temp] = Math.round(w.max);
    }
  },
};

export const currency = {
  name: 'currency',
  detect(col) {
    const amount = field(col, /^(amount|cost|price|value|total)$/i), cur = field(col, /^(currency|ccy|cur)$/i);
    const target = (col.fields || []).find(f => /^(amount|cost|value|total)_?(usd|eur|gbp|cad|aud|jpy|inr|chf)$/i.test(f));
    const date = field(col, /^(date|day|when|paid_?on)$/i);
    return amount && cur && target ? { amount, cur, target, to: target.split('_').pop().toUpperCase(), date } : null;
  },
  async fill(rows, p, { deadline }) {
    for (const r of rows) {
      if (Date.now() > deadline || !blank(r[p.target])) continue;
      const a = num(r[p.amount]), from = String(r[p.cur] || '').trim().toUpperCase();
      if (a === null || !/^[A-Z]{3}$/.test(from)) continue;
      if (from === p.to) { r[p.target] = a; continue; }
      const day = (p.date && dayOf(r[p.date])) || 'latest';
      const rate = await cached(`fx:${day}:${from}:${p.to}`, async () => {
        const { data } = await HTTP.get(`https://api.frankfurter.app/${day}`, { params: { from, to: p.to } });
        return data?.rates?.[p.to] ?? null;
      });
      if (rate) r[p.target] = round(a * rate, 2);
    }
  },
};

export const books = {
  name: 'books',
  detect(col) {
    const title = field(col, /^(book|book_?title|title)$/i), isbn = field(col, /^isbn$/i);
    const author = field(col, /^(author|authors|writer)$/i), pages = field(col, /^(pages|page_?count)$/i), year = field(col, /^(year|published)$/i);
    // Only a books list: "title" alone is too common (tasks have titles too).
    const looksLikeBooks = isbn || /book/i.test(title || '') || (author && (pages || year));
    return looksLikeBooks && (title || isbn) && (author || pages || year) ? { title, isbn, author, pages, year } : null;
  },
  async fill(rows, p, { deadline }) {
    for (const r of rows) {
      if (Date.now() > deadline) break;
      const need = [p.author, p.pages, p.year].some(f => f && blank(r[f]));
      const q = (p.isbn && String(r[p.isbn] || '').replace(/[^0-9X]/gi, '')) || (p.title && String(r[p.title] || '').trim());
      if (!need || !q) continue;
      const b = await cached(`book:${q.toLowerCase()}`, async () => {
        const { data } = await HTTP.get('https://openlibrary.org/search.json', { params: { [p.isbn && /^\d{9,13}X?$/i.test(q) ? 'isbn' : 'title']: q, limit: 1, fields: 'author_name,number_of_pages_median,first_publish_year' } });
        const d = data?.docs?.[0]; return d ? { author: d.author_name?.[0], pages: d.number_of_pages_median, year: d.first_publish_year } : null;
      });
      if (!b) continue;
      if (p.author && blank(r[p.author]) && b.author) r[p.author] = b.author;
      if (p.pages && blank(r[p.pages]) && b.pages) r[p.pages] = b.pages;
      if (p.year && blank(r[p.year]) && b.year) r[p.year] = b.year;
    }
  },
};

export const links = {
  name: 'links',
  detect(col) {
    const url = field(col, /^(url|link|website|source_?url)$/i), title = field(col, /^(page_?title|link_?title|site_?name)$/i);
    return url && title ? { url, title } : null;
  },
  async fill(rows, p, { deadline }) {
    for (const r of rows) {
      if (Date.now() > deadline || !blank(r[p.title]) || !/^https?:\/\//i.test(String(r[p.url] || ''))) continue;
      const t = await cached(`link:${r[p.url]}`, async () => {
        const { data } = await HTTP.get(r[p.url], { responseType: 'text', maxContentLength: 500_000, headers: { Accept: 'text/html' } });
        const m = String(data).match(/<title[^>]*>([^<]{1,200})<\/title>/i);
        return m ? m[1].replace(/\s+/g, ' ').trim() : null;
      });
      if (t) r[p.title] = t;
    }
  },
};
