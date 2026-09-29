/**
 * Auto-fill in the request path, and the capture link.
 *
 *   autofillTap                      middleware in front of /api/apps:
 *     - a table/form save (PUT /:id/data/:collection) is filled in before
 *       it's stored, so the rows come back complete;
 *     - after Indy or the ask box change data, what they added is filled in.
 *   POST /api/apps/:id/autofill      re-run it now (refresh live prices…)
 *   GET  /api/apps/:id/capture       the app's private capture link
 *   POST /api/capture/:token         send rows in from anywhere: an Apple
 *                                    Shortcut, Health Auto Export, Zapier…
 *
 * Capture tokens are signed (HMAC over the app id), so a link can't be
 * guessed or forged and needs no lookup table. Rotate them all by changing
 * CAPTURE_SECRET.
 */
import { Router } from 'express';
import crypto from 'node:crypto';
import { verifyToken } from '../middleware/auth.js';
import { getAppInstance, putAppInstance } from '../data/appStore.js';
import { autofillRows, autofillApp } from '../autofill/index.js';

export const autofillRoutes = Router();   // mounted at /api/apps
export const captureRoutes = Router();    // mounted at /api/capture

// ── Filling on save ───────────────────────────────────────────────────────────

export async function autofillTap(req, res, next) {
  const p = req.path.split('/').filter(Boolean);
  // A save of one list: fill the incoming rows before the route stores them.
  if (req.method === 'PUT' && p[1] === 'data' && p[2] && Array.isArray(req.body?.rows)) {
    try {
      const inst = await getAppInstance(p[0]);
      const col = inst?.collections?.[decodeURIComponent(p[2])];
      if (col) await autofillRows(col, req.body.rows);
    } catch (e) { console.warn('[autofill] save:', e.message); }
    return next();
  }
  // AI changes to data: fill afterwards (the answer has already gone out).
  const aiEdit = req.method === 'POST' && (p[0] === 'indy' ? req.body?.instanceId : (p[1] === 'ask' ? p[0] : null));
  if (aiEdit) {
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      setImmediate(async () => {
        try {
          const inst = await getAppInstance(aiEdit);
          if (inst && await autofillApp(inst)) await putAppInstance(inst);
        } catch (e) { console.warn('[autofill] after AI edit:', e.message); }
      });
    });
  }
  next();
}

async function ownApp(req) {
  const inst = await getAppInstance(req.params.id);
  if (!inst || inst.uid !== req.user.uid) throw Object.assign(new Error('Not found'), { status: 404 });
  return inst;
}
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong.' }));

autofillRoutes.post('/:id/autofill', verifyToken, wrap(async (req, res) => {
  const inst = await ownApp(req);
  const changed = await autofillApp(inst);
  if (changed) await putAppInstance(inst);
  res.json({ changed });
}));

// ── Capture link ──────────────────────────────────────────────────────────────

const SECRET = () => process.env.CAPTURE_SECRET || crypto.createHash('sha256').update(`noctus-capture:${process.env.SUPABASE_SERVICE_KEY || 'dev'}`).digest('hex');
const sign = (id) => crypto.createHmac('sha256', SECRET()).update(id).digest('base64url').slice(0, 22);
export const captureToken = (instanceId) => `${instanceId}.${sign(instanceId)}`;
function appFromToken(token) {
  const [id, sig] = String(token || '').split('.');
  if (!id || !sig) return null;
  const good = sign(id);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good)) ? id : null;
}
const apiBase = () => process.env.PUBLIC_API_URL || process.env.BACKEND_URL || 'http://localhost:4000';

autofillRoutes.get('/:id/capture', verifyToken, wrap(async (req, res) => {
  const inst = await ownApp(req);
  const url = `${apiBase()}/api/capture/${captureToken(inst.instanceId)}`;
  res.json({
    url,
    lists: Object.entries(inst.collections || {}).map(([key, c]) => ({ key, label: c.label, fields: c.fields })),
    example: { list: Object.keys(inst.collections || {})[0] || null, row: Object.fromEntries((Object.values(inst.collections || {})[0]?.fields || []).slice(0, 3).map(f => [f, '…'])) },
  });
}));

// Health Auto Export sends { data: { metrics: [{ name, units, data: [{ date, qty }] }] } }.
const HEALTH_FIELD = {
  step_count: /^(steps|step_?count)$/i, sleep_analysis: /^(sleep|sleep_?hours|hours_?slept)$/i,
  resting_heart_rate: /^(resting_?hr|resting_?heart_?rate|rhr)$/i, heart_rate: /^(hr|heart_?rate|avg_?hr)$/i,
  active_energy: /^(active_?kcal|active_?energy|calories|kcal)$/i, walking_running_distance: /^(distance|distance_?km|km)$/i,
  body_mass: /^(weight|weight_?kg|body_?mass)$/i, apple_exercise_time: /^(exercise_?min|exercise|active_?min)$/i,
};
function healthRows(body, col) {
  const metrics = body?.data?.metrics;
  if (!Array.isArray(metrics)) return null;
  const dateF = col.fields.find(f => /^(date|day)$/i.test(f));
  if (!dateF) return [];
  const byDay = {};
  for (const m of metrics) {
    const key = String(m.name || '').toLowerCase();
    const f = col.fields.find(x => HEALTH_FIELD[key]?.test(x));
    if (!f) continue;
    for (const d of m.data || []) {
      const day = String(d.date || '').slice(0, 10);
      if (!day) continue;
      const v = Number(d.qty ?? d.asleep ?? d.totalSleep ?? d.Avg ?? d.avg);
      if (!Number.isFinite(v)) continue;
      byDay[day] ||= { [dateF]: day };
      byDay[day][f] = Math.round((byDay[day][f] || 0) + (key === 'sleep_analysis' && v > 24 ? v / 60 : v)); // minutes → hours for sleep
    }
  }
  return Object.values(byDay);
}

captureRoutes.post('/:token', async (req, res) => {
  try {
    const id = appFromToken(req.params.token);
    const inst = id && await getAppInstance(id);
    if (!inst) return res.status(404).json({ error: 'Unknown capture link.' });
    const body = req.body || {};
    // Which list: named, or the one whose fields best match what was sent.
    const cols = Object.entries(inst.collections || {});
    const sample = body.row || (Array.isArray(body.rows) ? body.rows[0] : null) || (body.data?.metrics ? { date: 1, steps: 1, sleep: 1 } : body);
    const pick = cols.find(([k, c]) => k === body.list || c.label?.toLowerCase() === String(body.list || '').toLowerCase())
      || cols.map(([k, c]) => [k, c, c.fields.filter(f => Object.keys(sample || {}).some(s => s.toLowerCase() === f.toLowerCase() || HEALTH_FIELD[s]?.test(f))).length]).sort((a, b) => b[2] - a[2]).find(x => x[2] > 0);
    if (!pick) return res.status(400).json({ error: 'None of this app’s lists matches what was sent. Add "list": "<name>" and field names that match.' });
    const [key, col] = pick;
    let incoming = healthRows(body, col) || (Array.isArray(body.rows) ? body.rows : [body.row || body]);
    incoming = incoming.slice(0, 200).map(r => Object.fromEntries(col.fields.map(f => {
      const k = Object.keys(r || {}).find(x => x.toLowerCase() === f.toLowerCase());
      const v = k ? r[k] : '';
      return [f, typeof v === 'number' ? v : String(v ?? '').slice(0, 300)];
    }))).filter(r => Object.values(r).some(v => v !== ''));
    if (!incoming.length) return res.status(400).json({ error: 'Nothing to add.' });
    const rows = inst.data[key] ||= [];
    // Rows for a date that's already there (a daily health sync) update it instead of duplicating.
    const dateF = col.fields.find(f => /^(date|day)$/i.test(f));
    let added = 0, updated = 0;
    for (const r of incoming) {
      const same = dateF && body.data?.metrics ? rows.find(x => x[dateF] === r[dateF]) : null;
      if (same) { for (const [f, v] of Object.entries(r)) if (v !== '') same[f] = v; updated++; }
      else { rows.push(r); added++; }
    }
    if (inst.sampleData) { for (const k of Object.keys(inst.data)) inst.data[k] = inst.data[k].filter(r => !r.__sample); inst.sampleData = false; }
    await autofillRows(col, rows);
    await putAppInstance(inst);
    res.json({ ok: true, list: col.label || key, added, updated });
  } catch (e) {
    console.error('[capture] failed:', e.message);
    res.status(500).json({ error: 'Couldn’t save that. Try again.' });
  }
});
