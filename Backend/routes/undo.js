/**
 * Undo for changes the AI makes to an app: Indy, the app's ask box, AI
 * dashboard edits, and commands Indy runs.
 *
 *   undoTap                     middleware in front of /api/apps: for those
 *                               requests, keeps what the app looked like
 *                               before and after, per part (dashboard,
 *                               agents, each data list…).
 *   GET  /api/apps/:id/undo     the latest undoable change, or null
 *   POST /api/apps/:id/undo     undo it
 *
 * An undo puts back only the parts that change touched, and only where
 * they're still exactly as the AI left them: anything the user changed since
 * is kept. Up to 10 changes per app are kept for 24 hours, in memory (a
 * server restart clears them).
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { getAppInstance, putAppInstance } from '../data/appStore.js';

export const undoRoutes = Router();

const MAX = 10;
const TTL = 24 * 60 * 60 * 1000;
const stacks = new Map(); // instanceId → [{ id, at, uid, label, parts: { key: { before, after } } }]

// The parts of an app an AI change can touch. Files aren't here: their text
// lives in knowledge storage, and bringing back a listing without it would lie.
const PARTS = ['name', 'tagline', 'icon', 'tint', 'readme', 'goal', 'dashboard', 'agents', 'commands', 'collections', 'uploads', 'integrations', 'categories'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const get = (inst, key) => (key.startsWith('data.') ? inst.data?.[key.slice(5)] : inst[key]);
function set(inst, key, value) {
  if (key.startsWith('data.')) {
    inst.data ||= {};
    if (value === undefined) delete inst.data[key.slice(5)]; else inst.data[key.slice(5)] = value;
  } else if (value === undefined) delete inst[key]; else inst[key] = value;
}
const keysOf = (a, b) => [...PARTS, ...new Set([...Object.keys(a?.data || {}), ...Object.keys(b?.data || {})].map(c => `data.${c}`))];

// Which requests are the AI changing an app, and how to describe them.
function aiChange(req) {
  if (req.method !== 'POST') return null;
  const p = req.path.split('/').filter(Boolean);
  const quote = (s) => { const t = String(s || '').trim().replace(/\s+/g, ' '); return t.length > 60 ? `${t.slice(0, 57)}…` : t; };
  if (p[0] === 'indy' && req.body?.instanceId) return { id: req.body.instanceId, label: `Indy: “${quote(req.body.message)}”` };
  if (p[1] === 'dashboard' && p[2] === 'edit') return { id: p[0], label: `Dashboard edit: “${quote(req.body?.request || req.body?.text)}”` };
  if (p[1] === 'ask') return { id: p[0], label: `“${quote(req.body?.text || req.body?.message)}”` };
  if (p[1] === 'commands' && req.body?.source === 'indy') return { id: p[0], label: `Indy ran ${quote(req.body?.text)}` };
  if (p[1] === 'agents' && p[3] === 'brief') return { id: p[0], label: 'Agent rewritten from its brief' };
  return null;
}

function stackFor(id) {
  const now = Date.now();
  const s = (stacks.get(id) || []).filter(e => now - e.at < TTL);
  stacks.set(id, s);
  return s;
}

export function undoTap(req, res, next) {
  const change = aiChange(req);
  if (!change?.id) return next();
  const before = getAppInstance(change.id).then(i => (i ? structuredClone(i) : null)).catch(() => null);
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.user?.uid) return;
    setImmediate(async () => {
      try {
        const [was, now] = [await before, await getAppInstance(change.id).catch(() => null)];
        if (!was || !now || was.uid !== req.user.uid) return;
        const parts = {};
        for (const k of keysOf(was, now)) if (!same(get(was, k), get(now, k))) parts[k] = { before: structuredClone(get(was, k)), after: structuredClone(get(now, k)) };
        if (!Object.keys(parts).length) return; // the AI answered but changed nothing
        const s = stackFor(change.id);
        s.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: Date.now(), uid: req.user.uid, label: change.label, parts });
        if (s.length > MAX) s.splice(0, s.length - MAX);
      } catch (e) { console.warn('[undo] snapshot failed:', e.message); }
    });
  });
  next();
}

const PART_LABEL = { dashboard: 'dashboard', agents: 'agents', commands: 'commands', collections: 'data fields', uploads: 'upload types', integrations: 'integrations', categories: 'categories', goal: 'goal', name: 'name', tagline: 'tagline', readme: 'description', icon: 'icon', tint: 'colour' };
const describe = (keys) => [...new Set(keys.map(k => (k.startsWith('data.') ? `${k.slice(5)} list` : PART_LABEL[k] || k)))];

undoRoutes.get('/:id/undo', verifyToken, async (req, res) => {
  const top = stackFor(req.params.id).filter(e => e.uid === req.user.uid).at(-1);
  res.json({ change: top ? { id: top.id, at: new Date(top.at).toISOString(), label: top.label, parts: describe(Object.keys(top.parts)) } : null });
});

undoRoutes.post('/:id/undo', verifyToken, async (req, res) => {
  try {
    const s = stackFor(req.params.id);
    const i = s.findLastIndex(e => e.uid === req.user.uid && (!req.body?.changeId || e.id === req.body.changeId));
    if (i < 0) return res.status(404).json({ error: 'Nothing to undo. Only recent changes made by Indy or the ask box can be undone.' });
    const inst = await getAppInstance(req.params.id);
    if (!inst || inst.uid !== req.user.uid) return res.status(404).json({ error: 'Not found' });
    const entry = s[i];
    const restored = [], kept = [];
    for (const [k, { before, after }] of Object.entries(entry.parts)) {
      // Only undo what's still exactly as the AI left it.
      if (same(get(inst, k), after)) { set(inst, k, structuredClone(before)); restored.push(k); } else kept.push(k);
    }
    s.splice(i, 1);
    if (!restored.length) return res.status(409).json({ error: 'That change can’t be undone: you’ve edited the same parts since.' });
    await putAppInstance(inst);
    res.json({ undone: entry.label, restored: describe(restored), kept: describe(kept), remaining: s.filter(e => e.uid === req.user.uid).length });
  } catch (e) {
    console.error('[undo] failed:', e);
    res.status(500).json({ error: 'Undo didn’t work. Please try again.' });
  }
});
