/**
 * The business's live numbers from the accounts an app uses (Shopify, Stripe,
 * QuickBooks), for its agents: "Find the three biggest things holding this
 * company back" starts from real orders, payments and books, not guesses.
 *
 * Each source is a compact 30-day summary, fetched only when the app lists
 * that integration and the user connected it, cached for ten minutes per
 * user, and skipped quietly when an account can't be read.
 */
import axios from 'axios';
import { getAllCredentials } from '../data/credentials.js';

const cache = new Map();   // `${uid}:${keys}` → { at, text }
const TTL = 10 * 60e3;
const since = () => new Date(Date.now() - 30 * 86400e3);
const money = (n, cur = '') => `${cur}${(Math.round(Number(n) * 100) / 100).toLocaleString('en-US')}`;

async function shopify(c) {
  if (!c?.shopDomain || !c?.accessToken || !/^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(c.shopDomain)) return null;
  const base = `https://${c.shopDomain}/admin/api/2024-01`, headers = { 'X-Shopify-Access-Token': c.accessToken };
  const [orders, checkouts, products] = await Promise.all([
    axios.get(`${base}/orders.json`, { headers, timeout: 9000, params: { status: 'any', created_at_min: since().toISOString(), limit: 250, fields: 'total_price,currency,financial_status,cancelled_at,line_items,refunds' } }).then(r => r.data.orders || []),
    axios.get(`${base}/checkouts/count.json`, { headers, timeout: 9000, params: { created_at_min: since().toISOString() } }).then(r => r.data.count).catch(() => null),
    axios.get(`${base}/products.json`, { headers, timeout: 9000, params: { limit: 100, fields: 'title,variants' } }).then(r => r.data.products || []).catch(() => []),
  ]);
  const live = orders.filter(o => !o.cancelled_at);
  const revenue = live.reduce((s, o) => s + Number(o.total_price || 0), 0);
  const top = {};
  for (const o of live) for (const li of o.line_items || []) top[li.title] = (top[li.title] || 0) + Number(li.quantity || 0);
  const low = products.flatMap(p => (p.variants || []).filter(v => Number(v.inventory_quantity) <= 5).map(v => `${p.title}${v.title && v.title !== 'Default Title' ? ` (${v.title})` : ''}: ${v.inventory_quantity}`));
  return [`Shopify (last 30 days): ${live.length} orders, revenue ${money(revenue)} ${live[0]?.currency || ''}, average order ${money(live.length ? revenue / live.length : 0)}, ${orders.length - live.length} cancelled, ${orders.filter(o => (o.refunds || []).length).length} refunded.`,
    checkouts != null ? `Abandoned checkouts: ${checkouts} (vs ${live.length} orders placed).` : '',
    Object.keys(top).length ? `Top products: ${Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, q]) => `${t} (${q})`).join(', ')}.` : '',
    low.length ? `Low stock (5 or fewer): ${low.slice(0, 8).join('; ')}.` : ''].filter(Boolean).join('\n');
}

async function stripe(c) {
  if (!c?.secretKey) return null;
  const headers = { Authorization: `Bearer ${c.secretKey}` };
  const [charges, balance] = await Promise.all([
    axios.get('https://api.stripe.com/v1/charges', { headers, timeout: 9000, params: { limit: 100, 'created[gte]': Math.floor(since().getTime() / 1000) } }).then(r => r.data.data || []),
    axios.get('https://api.stripe.com/v1/balance', { headers, timeout: 9000 }).then(r => r.data).catch(() => null),
  ]);
  const paid = charges.filter(x => x.paid && x.status === 'succeeded');
  const cur = (paid[0]?.currency || '').toUpperCase();
  const gross = paid.reduce((s, x) => s + x.amount, 0) / 100, refunded = charges.reduce((s, x) => s + (x.amount_refunded || 0), 0) / 100;
  const avail = balance?.available?.map(b => `${money(b.amount / 100)} ${b.currency.toUpperCase()}`).join(', ');
  return `Stripe (last 30 days${charges.length >= 100 ? ', latest 100 payments' : ''}): ${paid.length} payments, ${money(gross)} ${cur} collected, ${money(refunded)} refunded, ${charges.filter(x => x.status === 'failed').length} failed.${avail ? ` Available balance: ${avail}.` : ''}`;
}

async function quickbooks(c) {
  if (!c?.accessToken || !c?.realmId) return null;
  const base = `https://quickbooks.api.intuit.com/v3/company/${c.realmId}`, headers = { Authorization: `Bearer ${c.accessToken}`, Accept: 'application/json' };
  const day = (d) => d.toISOString().slice(0, 10);
  const [pl, open] = await Promise.all([
    axios.get(`${base}/reports/ProfitAndLoss`, { headers, timeout: 9000, params: { start_date: day(since()), end_date: day(new Date()), minorversion: 65 } }).then(r => r.data),
    axios.get(`${base}/query`, { headers, timeout: 9000, params: { query: "select Balance, DueDate from Invoice where Balance > '0' maxresults 200", minorversion: 65 } }).then(r => r.data.QueryResponse?.Invoice || []).catch(() => []),
  ]);
  const sum = (group) => (pl.Rows?.Row || []).find(r => r.group === group)?.Summary?.ColData?.[1]?.value;
  const today = day(new Date());
  const overdue = open.filter(i => i.DueDate && i.DueDate < today);
  return `QuickBooks (last 30 days): income ${money(sum('Income') || 0)}, expenses ${money(sum('Expenses') || 0)}, net ${money(sum('NetIncome') || 0)}. Unpaid invoices: ${open.length} worth ${money(open.reduce((s, i) => s + Number(i.Balance || 0), 0))}, ${overdue.length} overdue.`;
}

const SOURCES = { shopify: ['ecommerce_platform', shopify], stripe: ['stripe', stripe], quickbooks: ['accounting', quickbooks] };

/** The summary for an app's connected accounts, or '' when it uses none (or none are connected). */
export async function connectedData(inst) {
  const keys = (inst.integrations || []).filter(k => SOURCES[k]);
  if (!keys.length) return '';
  const ck = `${inst.uid}:${keys.join(',')}`;
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < TTL) return hit.text;
  const creds = await getAllCredentials(inst.uid).catch(() => ({}));
  const parts = await Promise.all(keys.map(async k => {
    const [binding, read] = SOURCES[k];
    try { return await read(creds[binding]); }
    catch (err) { console.warn(`[connectedData] ${k}:`, err.response?.status || err.message); return null; }
  }));
  const text = parts.filter(Boolean).join('\n\n');
  cache.set(ck, { at: Date.now(), text });
  return text;
}
