/**
 * Credit accounts and the ledger (schema: db/migrations/2026-09-26_credits.sql).
 *
 * Every movement is a row; a balance is the sum of its rows. Two buckets:
 * 'plan' credits renew each month (Free resets, paid plans roll over one month),
 * 'topup' credits are bought and never expire. Spending draws on plan first.
 *
 * Grants and purchases carry a `ref` (the month, the Stripe invoice or
 * checkout), so a replayed webhook or a double page load can't grant twice.
 *
 * Same storage rule as the rest of Noctus 2: Supabase, or a JSON file for the
 * dev-bypass user and when Supabase isn't configured.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { supabase } from '../lib/supabase.js';
import { PLANS, MC } from './config.js';

const DEV_UID = 'dev-user-123';
const FILE = process.env.CREDITS_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'credits-dev.json');
const useFs = (uid) => !supabase() || uid === DEV_UID;
const sb = () => supabase();

let _fs = null;
function fsData() {
  if (_fs) return _fs;
  try { _fs = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null; } catch { _fs = null; }
  _fs ||= {};
  _fs.accounts ||= {};
  _fs.ledger ||= [];
  return _fs;
}
let _saveTimer = null;
function fsSave() {
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => { try { writeFileSync(FILE, JSON.stringify(_fs)); } catch (e) { console.warn('[credits] save failed:', e.message); } }, 200);
}

// ── Accounts ──────────────────────────────────────────────────────────────────

export async function getAccount(uid) {
  if (useFs(uid)) return { uid, plan: 'free', status: 'active', ...fsData().accounts[uid] };
  const { data, error } = await sb().from('credit_accounts').select('*').eq('uid', uid).maybeSingle();
  if (error) console.warn('[credits] account read failed:', error.message);
  return data || { uid, plan: 'free', status: 'active' };
}

export async function putAccount(uid, patch) {
  // Undefined fields mean "leave as is", never "erase".
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const next = { ...(await getAccount(uid)), ...clean, uid, updated_at: new Date().toISOString() };
  if (useFs(uid)) { fsData().accounts[uid] = next; fsSave(); return next; }
  const { error } = await sb().from('credit_accounts').upsert(next, { onConflict: 'uid' });
  if (error) throw new Error(`[credits] account save failed: ${error.message}`);
  return next;
}

export async function accountByCustomer(customerId) {
  if (!customerId) return null;
  const local = Object.values(fsData().accounts).find(a => a.stripe_customer_id === customerId);
  if (local) return local;
  if (!sb()) return null;
  const { data } = await sb().from('credit_accounts').select('*').eq('stripe_customer_id', customerId).maybeSingle();
  return data || null;
}

// ── Ledger ────────────────────────────────────────────────────────────────────

// Balances are read on every gated request; keep them in memory, refreshed on write.
const cache = new Map(); // uid → { plan, topup } in mc

async function rows(uid, sinceIso = null) {
  if (useFs(uid)) return fsData().ledger.filter(r => r.uid === uid && (!sinceIso || r.created_at >= sinceIso));
  const out = [];
  for (let from = 0; ; from += 5000) {
    let q = sb().from('credit_ledger').select('bucket,delta_mc,kind,ref,meta,created_at').eq('uid', uid).order('id', { ascending: true }).range(from, from + 4999);
    if (sinceIso) q = q.gte('created_at', sinceIso);
    const { data, error } = await q;
    if (error) { console.warn('[credits] ledger read failed:', error.message); break; }
    out.push(...data);
    if (data.length < 5000) break;
  }
  return out;
}

export async function balance(uid) {
  if (cache.has(uid)) return cache.get(uid);
  const b = { plan: 0, topup: 0 };
  for (const r of await rows(uid)) b[r.bucket === 'topup' ? 'topup' : 'plan'] += Number(r.delta_mc);
  cache.set(uid, b);
  return b;
}

async function hasRef(uid, ref) {
  if (useFs(uid)) return fsData().ledger.some(r => r.ref === ref);
  const { data } = await sb().from('credit_ledger').select('id').eq('ref', ref).maybeSingle();
  return !!data;
}

async function insert(uid, list) {
  const stamped = list.filter(r => r.delta_mc).map(r => ({ uid, meta: {}, ref: null, ...r, created_at: new Date().toISOString() }));
  if (!stamped.length) return;
  if (useFs(uid)) { fsData().ledger.push(...stamped); fsSave(); }
  else {
    const { error } = await sb().from('credit_ledger').insert(stamped.map(({ created_at, ...r }) => r));
    // A duplicate ref means this grant already happened (a replayed webhook): not an error.
    if (error && !/duplicate|unique/i.test(error.message)) throw new Error(`[credits] ledger write failed: ${error.message}`);
    if (error) { cache.delete(uid); return; }
  }
  const b = cache.get(uid);
  if (b) for (const r of stamped) b[r.bucket === 'topup' ? 'topup' : 'plan'] += Number(r.delta_mc);
}

/** Add credits (a monthly grant, a purchase). Idempotent on `ref`. */
export async function grant(uid, mc, { bucket = 'plan', kind = 'grant', ref = null, meta = {} } = {}) {
  if (ref && await hasRef(uid, ref)) return false;
  await insert(uid, [{ bucket, delta_mc: Math.round(mc), kind, ref, meta }]);
  return true;
}

/**
 * Spend credits: plan credits first, then top-ups. May take the plan bucket
 * below zero by at most one action's cost (a run can't be stopped half-way);
 * the next action is then refused until there are credits again.
 */
export async function spend(uid, mc, meta = {}) {
  mc = Math.max(0, Math.round(mc));
  if (!mc) return;
  const b = await balance(uid);
  const fromPlan = Math.min(mc, Math.max(0, b.plan));
  const fromTopup = Math.min(mc - fromPlan, Math.max(0, b.topup));
  const rest = mc - fromPlan - fromTopup;
  await insert(uid, [
    { bucket: 'plan', delta_mc: -(fromPlan + rest), kind: 'spend', meta },
    { bucket: 'topup', delta_mc: -fromTopup, kind: 'spend', meta },
  ]);
}

/**
 * A new period of plan credits, once per `ref` (a month for Free, a paid
 * Stripe invoice for Plus and Pro). Free resets to its monthly amount; paid
 * plans keep up to `rollover` months of unused plan credits. Top-ups are
 * never touched.
 */
export async function renew(uid, planId, ref, meta = {}) {
  const plan = PLANS[planId] || PLANS.free;
  if (await hasRef(uid, ref)) return false;
  const b = await balance(uid);
  const grantMc = plan.credits * MC;
  const keep = Math.max(0, Math.min(b.plan, grantMc * plan.rollover));
  const expire = b.plan - keep; // may be negative (an overdrawn plan bucket is settled here)
  await insert(uid, [
    ...(expire ? [{ bucket: 'plan', delta_mc: -expire, kind: 'expire', meta: { ref } }] : []),
    { bucket: 'plan', delta_mc: grantMc, kind: 'grant', ref, meta: { plan: plan.id, ...meta } },
  ]);
  return true;
}

/** Free plan credits for this month, on first use (so they only renew for people who come back). */
export function ensureMonthly(uid) {
  const month = new Date().toISOString().slice(0, 7);
  return renew(uid, 'free', `month:${uid}:${month}:free`, { month });
}

/** This month's spending, by action and by app, in credits. */
export async function usageThisMonth(uid) {
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  const out = { total: 0, byAction: {}, byApp: {} };
  for (const r of await rows(uid, start.toISOString())) {
    if (r.kind !== 'spend') continue;
    const c = -Number(r.delta_mc) / MC;
    out.total += c;
    const a = r.meta?.action || 'other';
    out.byAction[a] = (out.byAction[a] || 0) + c;
    if (r.meta?.app) out.byApp[r.meta.app] = (out.byApp[r.meta.app] || 0) + c;
  }
  const round = (x) => Math.round(x * 10) / 10;
  out.total = round(out.total);
  for (const k of Object.keys(out.byAction)) out.byAction[k] = round(out.byAction[k]);
  for (const k of Object.keys(out.byApp)) out.byApp[k] = round(out.byApp[k]);
  return out;
}
