/**
 * The goal loop, background workers, and Indy's live runs. Mounted at
 * /api/apps ahead of appRoutes (server.js).
 *
 *   loopTap                               after the user logs or edits data, review the goal (debounced)
 *   GET    /:id/loop                      the loop (state, plan changes, asks), whether a review is running, the jobs
 *   POST   /:id/loop/review               review now
 *   POST   /:id/loop/changes/:cid         { keep: true|false } keep or undo a plan change
 *   POST   /:id/loop/asks/:aid            { value } answer a measurement request, or { dismiss: true }
 *   PATCH  /:id/loop                      { autopilot }
 *   GET    /:id/jobs                      background jobs, newest first
 *   POST   /:id/jobs                      { task, title? } start one
 *   POST   /:id/jobs/:jid/cancel
 *   POST   /indy/run                      { message, instanceId?, history?, context? } → NDJSON events
 *                                         (engine/worker.js), one per line, as Indy works
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { getAppInstance, putAppInstance, listAppInstances, getAppOutput } from '../data/appStore.js';
import { loopOf, reviewGoal, scheduleReview, isReviewing, decideChange, answerAsk, dismissAsk, startGoalLoop } from '../engine/goalLoop.js';
import { planAndRun, startJob, jobsOf, cancelJob } from '../engine/worker.js';
import { creditAllowance } from '../billing/gate.js';
import { runAgent } from '../engine/appRunner.js';
import { rememberFrom } from '../engine/userMemory.js';
import { instanceView, upgradeInstance, createAgent, applyBrief } from './apps.js';

export const loopRoutes = Router();
const ops = { instanceView, upgradeInstance, createAgent, applyBrief };

function send(res, err) {
  const status = err.status || 500;
  if (status >= 500 && !err.expose) console.error('[loop] error:', err);
  res.status(status).json({ error: status >= 500 && !err.expose ? 'Something went wrong.' : err.message, requiresPayment: err.requiresPayment || undefined, requiresCredits: err.requiresCredits || undefined });
}
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => send(res, err));

async function own(req) {
  const inst = await getAppInstance(req.params.id);
  if (!inst || inst.uid !== req.user.uid) throw Object.assign(new Error('Not found'), { status: 404 });
  return upgradeInstance(inst);
}

/** The loop for the page: plan changes without their before/after rows. */
const loopView = (inst) => {
  const l = loopOf(inst);
  const m = inst.mission;
  return {
    ...l, changes: l.changes.map(({ parts, ...c }) => c), reviewing: isReviewing(inst.instanceId),
    // What the app is for, as compiled (engine/goalCompiler.js): shown above the path.
    mission: m ? { outcome: m.outcome, objective: m.objective, deadline: m.deadline, constraints: m.constraints, risks: m.risks, resources: m.resources } : null,
  };
};

/**
 * Day one: the moment an app is built, a worker starts on everything in its
 * mission that doesn't need the user (research, plans, drafts, the first
 * rows), so the app opens already working on the goal.
 */
function kickoffTask(inst) {
  const m = inst.mission;
  const jobs = (m?.jobs || []).filter(j => ['research', 'plan', 'build'].includes(j.stage) && !/daily|weekly/i.test(j.when)).slice(0, 5);
  return [
    `Kick off "${inst.goal?.title || inst.name}" for the user, who just built this app. Do now, through the app's agents and commands, the first work that doesn't need them:`,
    ...(jobs.length ? jobs.map(j => `- ${j.job}${j.produces ? ` → ${j.produces}` : ''}`) : ['- the first research and the first plan the goal needs']),
    'Every result goes into the app\'s lists as rows (people, places, items, dated plan rows), not only prose. Skip anything that needs their decision, a file, a connection or money; leave those for them.',
  ].join('\n');
}

async function kickoff(instanceId) {
  try {
    const inst = await getAppInstance(instanceId);
    if (!inst || !inst.agents?.length || inst.loop?.kickoffAt) return;
    inst.loop = { ...loopOf(inst), kickoffAt: new Date().toISOString() };
    await putAppInstance(inst);
    // An app built as pipelines starts at the head of each one; the chain does the rest
    // (a worker planning its own steps would run the same agents twice).
    const chained = new Set(inst.agents.flatMap(a => (a.then || []).map(t => t.agent)));
    const heads = inst.agents.filter(a => a.then?.length && !chained.has(a.key) && a.enabled !== false);
    if (heads.length) {
      for (const a of heads) await runAgent(upgradeInstance(inst), a.key, { request: `Day one: ${a.automations?.[0]?.task || a.trigger?.schedule?.task || `do your first run for "${inst.goal?.title || inst.name}"`}`, source: 'kickoff', outputType: a.name }).catch(e => console.warn('[loop] kickoff run skipped:', e.message));
      return;
    }
    await startJob(upgradeInstance(inst), { title: 'Getting started', task: kickoffTask(inst), source: 'kickoff', ops });
  } catch (e) { console.warn('[loop] kickoff not started:', e.message); }
}

// Logging or editing data in a goal app gets the goal re-read; a new app gets its kickoff.
export function loopTap(req, res, next) {
  const p = req.path.split('/').filter(Boolean);
  if (req.method === 'POST' && p[0] === 'build' && p.length === 1 && process.env.KICKOFF !== 'off') {
    const json = res.json.bind(res);
    res.json = (body) => {
      const id = body?.instance?.instanceId;
      if (id && res.statusCode < 400) setImmediate(() => kickoff(id));
      return json(body);
    };
  }
  const logs = (req.method === 'PUT' && p[1] === 'data') || (req.method === 'POST' && p[1] === 'commands');
  if (logs && p[0]) {
    res.on('finish', () => {
      if (res.statusCode < 400 && req.user?.uid) scheduleReview(p[0], req.user.uid, 'data');
    });
  }
  next();
}

loopRoutes.get('/:id/loop', verifyToken, wrap(async (req, res) => {
  let inst = await own(req);
  // When the user last looked (at most one write an hour): the daily pass skips apps nobody opens.
  if (Date.now() - Date.parse(inst.loop?.seenAt || 0) > 3600e3) {
    inst.loop = { ...loopOf(inst), seenAt: new Date().toISOString() };
    inst = await putAppInstance(inst);
  }
  // A goal never reviewed (or not today) gets one now, in the background.
  if (inst.goal?.title && !isReviewing(inst.instanceId) && Date.now() - Date.parse(inst.loop?.reviewedAt || 0) > 20 * 3600e3) {
    scheduleReview(inst.instanceId, req.user.uid, inst.loop?.reviewedAt ? 'daily' : 'first');
  }
  res.json({ loop: loopView(inst), jobs: jobsOf(inst) });
}));

loopRoutes.post('/:id/loop/review', verifyToken, wrap(async (req, res) => {
  const inst = await own(req);
  if (!inst.goal?.title) throw Object.assign(new Error('Set a goal first: it’s what Noctus reviews against.'), { status: 400 });
  const ok = await creditAllowance(req.user.uid);
  if (!ok.ok) throw Object.assign(new Error(ok.error), { status: 402, requiresPayment: true, requiresCredits: true });
  await reviewGoal(inst.instanceId, { reason: 'asked', uid: req.user.uid });
  const fresh = upgradeInstance(await getAppInstance(inst.instanceId));
  res.json({ loop: loopView(fresh), jobs: jobsOf(fresh), view: await instanceView(fresh) });
}));

loopRoutes.post('/:id/loop/changes/:cid', verifyToken, wrap(async (req, res) => {
  const { inst, restored } = await decideChange(await own(req), req.params.cid, req.body?.keep !== false);
  const saved = await putAppInstance(inst);
  res.json({ loop: loopView(saved), restored, view: await instanceView(saved) });
}));

loopRoutes.post('/:id/loop/asks/:aid', verifyToken, wrap(async (req, res) => {
  const inst = await own(req);
  const saved = await putAppInstance(req.body?.dismiss ? dismissAsk(inst, req.params.aid) : answerAsk(inst, req.params.aid, req.body?.value));
  if (!req.body?.dismiss) scheduleReview(saved.instanceId, req.user.uid, 'measurement');
  res.json({ loop: loopView(saved), view: await instanceView(saved) });
}));

loopRoutes.patch('/:id/loop', verifyToken, wrap(async (req, res) => {
  const inst = await own(req);
  inst.loop = { ...loopOf(inst), ...(typeof req.body?.autopilot === 'boolean' ? { autopilot: req.body.autopilot } : {}) };
  res.json({ loop: loopView(await putAppInstance(inst)) });
}));

// ── Background jobs ───────────────────────────────────────────────────────────

loopRoutes.get('/:id/jobs', verifyToken, wrap(async (req, res) => {
  res.json({ jobs: jobsOf(await own(req)) });
}));

loopRoutes.post('/:id/jobs', verifyToken, wrap(async (req, res) => {
  const inst = await own(req);
  const job = await startJob(inst, { title: req.body?.title, task: req.body?.task, source: 'user', ops });
  res.status(201).json({ job });
}));

loopRoutes.post('/:id/jobs/:jid/cancel', verifyToken, wrap(async (req, res) => {
  await own(req);
  res.json({ stopping: cancelJob(req.params.id, req.params.jid) });
}));

// ── Indy, live ────────────────────────────────────────────────────────────────

loopRoutes.post('/indy/run', verifyToken, async (req, res) => {
  const message = String(req.body?.message || '').trim().slice(0, 3000);
  if (!message) return res.status(400).json({ error: 'Say something to Indy.' });
  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const emit = (e) => { try { res.write(`${JSON.stringify(e)}\n`); } catch { /* the panel closed; the work carries on */ } };
  try {
    const mine = await listAppInstances(req.user.uid);
    const ctx = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
    const current = mine.find(i => i.instanceId === req.body?.instanceId) || null;
    const openOutput = current && ctx.outputId ? await getAppOutput(String(ctx.outputId), req.user.uid).catch(() => null) : null;
    const history = (Array.isArray(req.body?.history) ? req.body.history : []).slice(-10)
      .filter(m => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'));
    await planAndRun({
      uid: req.user.uid, instanceId: current?.instanceId || null, apps: mine.map(i => ({ instanceId: i.instanceId, name: i.name })),
      ops, client: true, source: 'indy', timezone: current?.timezone || req.body?.timezone || null,
      where: [ctx.where, ctx.agent && `the agent ${ctx.agent}`].filter(Boolean).join(', ') || null,
      openOutput: openOutput?.instanceId === current?.instanceId ? openOutput : null, history,
    }, message, emit);
    // What they said about themselves is remembered for every app (engine/userMemory.js).
    rememberFrom(req.user.uid, message, 'you').catch(() => {});
  } catch (e) {
    console.warn('[indy] run failed:', e.message);
    emit({ type: 'error', status: e.status || 500, message: e.expose || (e.status && e.status < 500) ? e.message : 'Indy hit a problem with that. Try again.' });
  }
  emit({ type: 'end' });
  res.end();
});

/** Started once from server.js: the daily goal reviews and autopilot jobs. */
export const startLoops = () => startGoalLoop({ startJob, ops });
