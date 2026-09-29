/**
 * Where the learning loop keeps its tables (see
 * db/migrations/2026-09-25_learning.sql): Supabase when it's configured,
 * else a JSON file next to the dev database. The dev-bypass user's events
 * go to the file too, like its apps do, so local testing never lands in
 * production tables.
 *
 * Events are queued and written in batches: recording must never slow down
 * or break the request that caused it.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { supabase } from '../lib/supabase.js';

const DEV_UID = 'dev-user-123';
// LEARNING_FILE lets a test or simulation use its own file.
const FILE = process.env.LEARNING_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'learning-dev.json');
const sb = () => supabase();

// ── File store ────────────────────────────────────────────────────────────────

let _fs = null;
function fsData() {
  if (_fs) return _fs;
  try { _fs = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null; } catch { _fs = null; }
  _fs ||= {};
  for (const k of ['events', 'appScores', 'scores', 'rules']) _fs[k] ||= [];
  return _fs;
}
let _saveTimer = null;
function fsSave() {
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => { try { writeFileSync(FILE, JSON.stringify(_fs)); } catch (e) { console.warn('[learning] save failed:', e.message); } }, 300);
}

// ── Events ────────────────────────────────────────────────────────────────────

const queue = [];
let flushing = null;

/** Queue events ({ uid, instance_id, kind, type, target, data }); written within a second. */
export function addEvents(list) {
  const now = new Date().toISOString();
  for (const e of list) if (e?.uid && e?.type) queue.push({ created_at: now, ...e, data: e.data || {} });
  if (queue.length >= 50) flush();
  else setTimeout(flush, 1000).unref?.();
}

export async function flush() {
  if (flushing || !queue.length) return flushing;
  const batch = queue.splice(0, queue.length);
  const toSb = sb() ? batch.filter(e => e.uid !== DEV_UID) : [];
  const toFs = batch.filter(e => !toSb.includes(e));
  flushing = (async () => {
    if (toFs.length) {
      const d = fsData();
      d.events.push(...toFs.map((e, i) => ({ id: `${Date.now()}-${i}`, ...e })));
      // The file store keeps the most recent 50k events; production keeps all.
      if (d.events.length > 50000) d.events.splice(0, d.events.length - 50000);
      fsSave();
    }
    if (toSb.length) {
      const { error } = await sb().from('learning_events').insert(toSb);
      if (error) console.warn('[learning] events insert failed:', error.message);
    }
  })().catch(e => console.warn('[learning] flush failed:', e.message)).finally(() => { flushing = null; });
  return flushing;
}

/**
 * Events since an ISO date, oldest first. With Supabase configured, only its
 * events count: results are written back to Supabase, and local dev-user
 * activity must never shape what production apps are generated with.
 */
export async function listEvents(sinceIso) {
  await flush();
  const out = sb() ? [] : fsData().events.filter(e => e.created_at >= sinceIso);
  if (sb()) {
    // Page through: a big install has far more than one response's worth.
    for (let from = 0; ; from += 5000) {
      const { data, error } = await sb().from('learning_events').select('uid,instance_id,kind,type,target,data,created_at')
        .gte('created_at', sinceIso).order('created_at', { ascending: true }).range(from, from + 4999);
      if (error) { console.warn('[learning] events read failed:', error.message); break; }
      out.push(...data);
      if (data.length < 5000) break;
    }
  }
  return out.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

// ── Scores and rules (the learner's output) ───────────────────────────────────

/** Replace every app score and feature score with a fresh run's results. */
export async function saveResults({ appScores, scores }) {
  if (!sb()) {
    const d = fsData();
    d.appScores = appScores;
    d.scores = scores;
    fsSave();
    return;
  }
  const chunks = (l) => Array.from({ length: Math.ceil(l.length / 500) }, (_, i) => l.slice(i * 500, i * 500 + 500));
  for (const c of chunks(appScores)) {
    const { error } = await sb().from('learning_app_scores').upsert(c, { onConflict: 'instance_id' });
    if (error) throw new Error(`[learning] app scores: ${error.message}`);
  }
  // Feature scores are recomputed from scratch each run: clear, then insert.
  const { error: delErr } = await sb().from('learning_scores').delete().neq('scope', '');
  if (delErr) throw new Error(`[learning] clearing scores: ${delErr.message}`);
  for (const c of chunks(scores)) {
    const { error } = await sb().from('learning_scores').insert(c);
    if (error) throw new Error(`[learning] scores: ${error.message}`);
  }
}

export async function loadScores() {
  if (!sb()) return fsData().scores;
  const out = [];
  for (let from = 0; ; from += 5000) {
    const { data, error } = await sb().from('learning_scores').select('*').range(from, from + 4999);
    if (error) { console.warn('[learning] scores read failed:', error.message); break; }
    out.push(...data);
    if (data.length < 5000) break;
  }
  return out;
}

export async function loadAppScores() {
  if (!sb()) return fsData().appScores;
  const { data, error } = await sb().from('learning_app_scores').select('*').limit(10000);
  if (error) { console.warn('[learning] app scores read failed:', error.message); return []; }
  return data;
}

export async function listRules() {
  if (!sb()) return [...fsData().rules];
  const { data, error } = await sb().from('learning_rules').select('*').order('created_at', { ascending: false }).limit(1000);
  if (error) { console.warn('[learning] rules read failed:', error.message); return []; }
  return data;
}

/** Add proposed rules that aren't already known (any status). Returns how many were new. */
export async function proposeRules(rules) {
  const known = new Set((await listRules()).map(r => r.id));
  const fresh = rules.filter(r => !known.has(r.id));
  if (!fresh.length) return 0;
  if (!sb()) { fsData().rules.push(...fresh); fsSave(); return fresh.length; }
  const { error } = await sb().from('learning_rules').insert(fresh);
  if (error) throw new Error(`[learning] rules: ${error.message}`);
  return fresh.length;
}

/** Update a rule: its status (approve / reject) and, optionally, its wording. */
export async function updateRule(id, patch) {
  const allowed = {};
  if (['proposed', 'approved', 'rejected'].includes(patch.status)) Object.assign(allowed, { status: patch.status, decided_at: new Date().toISOString(), decided_by: patch.by || null });
  if (typeof patch.text === 'string' && patch.text.trim()) allowed.text = patch.text.trim().slice(0, 500);
  if (!sb()) {
    const r = fsData().rules.find(x => x.id === id);
    if (!r) return null;
    Object.assign(r, allowed);
    fsSave();
    return r;
  }
  const { data, error } = await sb().from('learning_rules').update(allowed).eq('id', id).select().maybeSingle();
  if (error) throw new Error(`[learning] rule update: ${error.message}`);
  return data;
}
