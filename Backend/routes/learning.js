/**
 * /api/learning — the learning loop's API.
 *
 *   POST  /events          widget interactions from the browser (any signed-in user, own apps only)
 *   GET   /insights        what has been learned, per kind of app (admins)
 *   POST  /run             run the learner now (admins)
 *   PATCH /rules/:id       approve / reject / reword a proposed rule (admins)
 *   POST  /rules/:id/draft ask the model to turn a friction pattern into a concrete rule (admins)
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { getAppInstance } from '../data/appStore.js';
import { completeChat } from '../lib/llm.js';
import { LEARNING as L } from '../learning/config.js';
import { record } from '../learning/events.js';
import { learn } from '../learning/learn.js';
import { loadScores, loadAppScores, listRules, updateRule } from '../learning/store.js';
import { refreshCache } from '../learning/brief.js';
import { labelOf } from '../learning/labels.js';
import { KIND_LIST } from '../learning/kinds.js';

export const learningRoutes = Router();

const DEV_UID = 'dev-user-123';
const isAdmin = (uid) => L.admins().includes(uid) || (process.env.NODE_ENV !== 'production' && uid === DEV_UID);
function admin(req, res, next) {
  if (!isAdmin(req.user?.uid)) return res.status(403).json({ error: 'Only Noctus admins can see learning insights.' });
  next();
}
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => res.status(err.status || 500).json({ error: err.message }));

// What the browser may report. Everything else is recorded on the server.
const CLIENT_TYPES = new Set(['widget.used']);
const ACTIONS = new Set(['click', 'submit', 'run', 'edit', 'open', 'move']);

learningRoutes.post('/events', verifyToken, wrap(async (req, res) => {
  const list = (Array.isArray(req.body?.events) ? req.body.events : []).slice(0, 100);
  const byApp = new Map();
  for (const e of list) {
    if (!e || !CLIENT_TYPES.has(e.type) || typeof e.instanceId !== 'string') continue;
    if (!byApp.has(e.instanceId)) byApp.set(e.instanceId, []);
    byApp.get(e.instanceId).push({
      type: e.type,
      target: /^widget:[a-z]+$/.test(e.target) ? e.target : null,
      data: { widgetId: String(e.widgetId || '').slice(0, 24) || null, action: ACTIONS.has(e.action) ? e.action : 'click' },
    });
  }
  for (const [id, events] of byApp) {
    const inst = await getAppInstance(id).catch(() => null);
    if (inst?.uid === req.user.uid) record(inst, req.user.uid, events.filter(e => e.target));
  }
  res.status(204).end();
}));

learningRoutes.get('/insights', verifyToken, admin, wrap(async (req, res) => {
  const [scores, appScores, rules] = await Promise.all([loadScores(), loadAppScores(), listRules()]);
  const kinds = {};
  for (const a of appScores) {
    const k = kinds[a.kind] ||= { kind: a.kind, apps: 0, sum: 0, parts: { retention: 0, consistency: 0, engagement: 0 } };
    k.apps++; k.sum += a.score;
    for (const p of Object.keys(k.parts)) k.parts[p] += a.parts?.[p] || 0;
  }
  const summary = Object.values(kinds).map(k => ({
    kind: k.kind, apps: k.apps, average: k.apps ? Math.round((k.sum / k.apps) * 1000) / 1000 : null,
    parts: Object.fromEntries(Object.entries(k.parts).map(([p, v]) => [p, k.apps ? Math.round((v / k.apps) * 1000) / 1000 : null])),
  })).sort((a, b) => b.apps - a.apps);
  const features = scores.filter(s => s.scope === 'global').map(s => ({ ...s, label: labelOf(s.feature) }));
  res.json({
    config: { minApps: L.minApps, minLift: L.minLift, exploreRate: L.exploreRate, weights: L.weights, rule: L.rule, friction: L.friction },
    kinds: summary, kindList: KIND_LIST, features, rules,
    personalScopes: new Set(scores.filter(s => s.scope !== 'global').map(s => s.scope)).size,
    updatedAt: scores[0]?.updated_at || null,
  });
}));

learningRoutes.post('/run', verifyToken, admin, wrap(async (req, res) => {
  res.json(await learn());
}));

learningRoutes.patch('/rules/:id', verifyToken, admin, wrap(async (req, res) => {
  const rule = await updateRule(req.params.id, { status: req.body?.status, text: req.body?.text, by: req.user.uid });
  if (!rule) return res.status(404).json({ error: 'No such rule.' });
  await refreshCache();
  res.json({ rule });
}));

learningRoutes.post('/rules/:id/draft', verifyToken, admin, wrap(async (req, res) => {
  const rule = (await listRules()).find(r => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'No such rule.' });
  const ev = rule.evidence || {};
  const reply = await completeChat({
    system: 'You improve the instructions an AI app generator follows. Given a pattern in how people change what it generated, write ONE concrete rule (one or two sentences) the generator should follow so people no longer need to make that change. Plain, direct English. Reply with the rule only.',
    messages: [{ role: 'user', content: `Kind of app: ${rule.kind}\nWhat: ${labelOf(rule.feature)}\nPattern: ${rule.text}\nEvidence: ${JSON.stringify({ apps: ev.n, frictionRate: ev.frictionRate, resizedTo: ev.resizedTo, removed: ev.removed })}\n${(ev.rewrites || []).length ? `What people added when they rewrote it:\n${ev.rewrites.map(r => `- ${r}`).join('\n')}` : ''}` }],
    maxTokens: 600,
  }).catch(() => '');
  const text = String(reply || '').trim().replace(/^["']|["']$/g, '');
  if (!text) return res.status(502).json({ error: 'The model didn’t return a rule. Try again.' });
  res.json({ rule: await updateRule(rule.id, { text }) });
}));
