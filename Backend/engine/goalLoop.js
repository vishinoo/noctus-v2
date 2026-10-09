/**
 * The goal loop: Noctus manages the system it built around a goal.
 *
 *   goal → current state → trajectory → bottleneck → today's mission →
 *   the user acts and logs → Noctus re-reads it → changes the plan → …
 *
 * A review reads the goal, every list's recent rows and the latest results,
 * and writes inst.loop.state:
 *   assessment  the 2-5 things that decide the goal, scored 0-10 from evidence
 *   trajectory  on track / at risk / off track, with the numbers behind it
 *   bottleneck  what's holding them back right now, and why Noctus thinks so
 *   next        today's mission: one job, why, its steps, a command to start
 *               it, or a job Noctus can do itself ("delegate")
 *   evidence    the rows and results the review stands on
 * and, when the evidence calls for it:
 *   a plan change  applied to the data straight away and shown as "Noctus
 *                  changed your plan" with Keep / Undo (inst.loop.changes)
 *   asks           a measurement Noctus needs ("Test your vertical today")
 *                  answered in place, which adds the row (inst.loop.asks)
 *
 * Reviews run when the user logs something (loopTap, debounced), when they
 * ask, and once a day by themselves (startGoalLoop). With autopilot on (the
 * default), a daily review that finds a job Noctus can do itself starts it as
 * a background worker (engine/worker.js).
 */
import { v4 as uuidv4 } from 'uuid';
import { chat } from '../lib/llm.js';
import { getAppInstance, putAppInstance, listAppOutputs, listAllAppInstances } from '../data/appStore.js';
import { goalView, automationsOf } from './appRunner.js';
import { editData } from './dataEditor.js';
import { ensureMission, measure } from './missionMetrics.js';
import { withMeter, currentMeter, flush } from '../billing/meter.js';
import { creditAllowance } from '../billing/gate.js';

const DAY = 864e5;
const DEBOUNCE = 6000;          // after a log, wait for the rest of the burst
const MIN_GAP = 90_000;         // between automatic reviews of one app
const DAILY = 20 * 3600e3;      // a review older than this is redone by the daily pass
const KEEP_CHANGES = 12;

const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const todayIn = (inst) => new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' });
const num10 = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n * 10) / 10)) : null; };

export const loopOf = (inst) => ({ autopilot: true, asks: [], changes: [], ...(inst.loop || {}) });

// ── Reading the app ───────────────────────────────────────────────────────────

const dateField = (col) => col.fields.find(f => (col.types?.[f] === 'date') || /^(date|day|when|logged|logged_at|created)$/i.test(f));

/** The lists as the reviewer sees them: fields, newest rows, and how stale each is. */
function listsFor(inst) {
  const today = todayIn(inst);
  return Object.entries(inst.collections || {}).map(([key, col]) => {
    const rows = (inst.data?.[key] || []).filter(r => !r.__sample);
    const df = dateField(col);
    const dates = df ? rows.map(r => String(r[df] || '').slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
    const last = dates.at(-1) || null;
    const base = { key, label: col.label || key, fields: col.fields, types: col.types || {}, options: col.options || {}, rows: rows.length };
    if (!df) return { ...base, recent: rows.slice(-25) };
    // A dated list is two things: what happened (logged, up to today) and what's planned.
    const sorted = [...rows].sort((a, b) => String(a[df] || '').localeCompare(String(b[df] || '')));
    const sf = col.fields.find(f => /^(status|state|done)$/i.test(f));
    const isDone = (r) => !sf || /done|complete|finished|logged|yes|true/i.test(String(r[sf]));
    const past = sorted.filter(r => String(r[df] || '').slice(0, 10) <= today);
    const logged = past.filter(isDone);
    const lastLog = logged.map(r => String(r[df]).slice(0, 10)).at(-1) || null;
    return {
      ...base, dateField: df,
      logged: logged.slice(-15), loggedCount: logged.length,
      missed: sf ? past.filter(r => !isDone(r)).slice(-10) : [],
      upcoming: sorted.filter(r => String(r[df] || '').slice(0, 10) > today).slice(0, 10),
      upcomingCount: sorted.filter(r => String(r[df] || '').slice(0, 10) > today).length,
      lastEntry: lastLog, daysSinceLast: lastLog ? Math.round((Date.parse(today) - Date.parse(lastLog)) / DAY) : null,
    };
  });
}

/** What runs by itself, from the agents' automations and the jobs running: true by construction. */
function autoOf(inst) {
  const out = [];
  for (const a of inst.agents || []) {
    if (a.enabled === false) continue;
    for (const x of automationsOf(a)) {
      if (x.on === false) continue;
      out.push(`${a.name} ${x.type === 'schedule' ? `runs ${x.label}` : x.type === 'data' ? 'runs when your data changes' : 'reads each upload'}${x.task ? `: ${clip(x.task, 80)}` : ''}`);
    }
  }
  return out.slice(0, 5);
}

const SYSTEM = `You run the goal loop of a personal system someone built in Noctus to reach a goal. Your job is not to describe their data: it's to manage the system so they reach the goal, and make their next decision easy and consequential.

You get: the mission (objective, metrics with targets and their CURRENT values measured from the data, milestones on the path with what "done" means, constraints, risks); the goal and days left; every list (fields and rows; a dated list comes split into "logged" = what they actually did, "missed" = past rows not marked done, and "upcoming" = the plan ahead, with days since the last log); the latest results from the app's agents; your previous assessment; plan changes you made before and whether the user kept or undid them; open measurement requests.

Return ONE JSON object and nothing else:
{"assessment": [{"label": "<a capability or driver that decides the goal, e.g. Conditioning, Demo conversion>", "score": 0-10 | null, "note": "<the evidence, with numbers>"}],
 "trajectory": {"status": "on_track" | "at_risk" | "off_track" | "unknown", "summary": "<one line with the numbers: improving 14% over 10 days…>"},
 "bottleneck": {"title": "<the one thing holding them back now>", "why": "<the evidence>"},
 "next": {"title": "<today's mission: one job>", "why": "<why this, today, from the evidence>", "steps": ["<concrete step with amounts/times>"], "duration": "<e.g. 30 min>" | null,
          "command": "/<one of the app's commands> <args>" | null, "delegate": "<a job Noctus can do itself right now through the app's agents (analyse, research, draft, plan), in full>" | null},
 "evidence": [{"text": "<a fact from the rows or results>", "source": "<list or result name>"}],
 "change": null | {"title": "<what you changed, e.g. Moved Thursday's hard session to Friday>", "why": "<the evidence, e.g. you slept 5h20 and reported high fatigue>", "request": "<the change to the app's rows, in full, for the data editor>"},
 "asks": [{"list": "<list key>", "field": "<field>", "prompt": "<what to measure, how: Test your vertical: 3 attempts, best score>", "why": "<why you need it now>"}],
 "milestones": [{"id": "<milestone id>", "status": "done" | "active" | "next" | "blocked" | "at_risk", "progress": 0-100, "note": "<what's done and what's left, from the data>"}]}

BREVITY (it's read at a glance on a dashboard, so every word must earn its place):
- trajectory.summary ≤ 12 words with the key number; bottleneck.title ≤ 6 words, bottleneck.why ≤ 15 words.
- next.title ≤ 8 words, an action ("Email 3 analysts at RBC"); next.why ≤ 12 words; at most 3 steps, each ≤ 10 words.
- milestone notes ≤ 10 words; assessment notes ≤ 10 words; evidence ≤ 3 items, each ≤ 14 words.
- Plain words, no jargon, no restating the goal. Steps say what to do, never a slash command (the Start button runs the command); "paste the posting link" beats "use /add-listing".

Rules:
- 2 to 5 assessment items: the few drivers that decide THIS goal (for a tournament: conditioning, explosiveness, skill, recovery; for MRR: leads, conversion, ARPU). Score how strong they are on that driver right now, 0-10, from evidence — not how much of the plan is done. null when there's no data, and say what's missing.
- Read the free text (notes, comments, how it felt): "felt terrible", "slept 5h20", "knee hurts", "skipped, too busy" are evidence, as much as numbers are.
- An "upcoming" plan exists when there are upcoming rows: never say the plan is missing then. Judge whether the plan still fits what the logs show.
- Never invent numbers or events. Every number you state must be in the rows or results.
- "delegate" is almost always set: the part of moving the active milestone forward that Noctus can do itself today through the app's agents (find the trails, draft the outreach, build the budget, research the competitors, turn the plan into rows), written as a full instruction with where the results go. Null only when nothing in it can be done without the user.
- "next" is ONE thing THE USER does today (today's session from the plan, as it stands after your change; a call to make; a page to write), sized to what's realistic for them, with concrete steps. Never "adjust the plan" or "review the data": that's your job, done through "change". Use a command when one starts it; set "delegate" when part of it is work Noctus can do for them (research, drafting, analysis).
- "change": when the logs say the upcoming plan no longer fits, change it — poor sleep or high fatigue or pain → lighten the next 1-2 sessions and push the next hard one back; missed sessions → reschedule what matters, drop what doesn't; a pattern (long sessions get skipped) → reshape them. Name the rows and amounts in the request ("reduce 2026-10-06 duration from 50 to 40 min and intensity 3→2; move the next intensity-3 session one day later"). Never touch logged rows. Don't re-make a change they undid. When the plan still fits, null.
- "asks": never for something Noctus computes from rows or live data (rates, totals, averages, P&L, portfolio value, anything in the metrics' measuredAs): only raw measurements a person takes (a test result, body weight, a mock-exam score, a count only they know). At most 2, only for a measurement that decides the assessment or whether the plan is working and that hasn't been logged in 4+ days (or never). Use a real list key and field. Usually empty when data is fresh.
- The metrics' current values are measured from the data: use them as they are, never recompute or contradict them. The trajectory compares them with their targets and the time left.
- Every milestone gets a status: "done" only when its "done when" is visible in the data or results; exactly one "active" (the one being worked on now); "next" for the ones after it (waiting on an earlier milestone is "next", not blocked); "blocked" only when the active work can't move without something from the user (say what); "at_risk" when its date is close and progress is short.
- The bottleneck is the metric or milestone furthest behind, or the thing stopping it. "next" moves the active milestone or the bottleneck forward today.
- If there's almost no data yet, say so in the trajectory (status unknown), make "next" the first concrete step, and ask for a baseline measurement.`;

function promptFor(inst, outputs, prev, metrics) {
  const g = goalView(inst);
  const m = inst.mission;
  return JSON.stringify({
    today: todayIn(inst), app: inst.name,
    mission: m ? {
      objective: m.objective, constraints: m.constraints, risks: m.risks,
      metrics: metrics.map(x => ({ key: x.key, label: x.label, target: x.target, unit: x.unit, direction: x.direction, current: x.current, measuredAs: x.basis })),
      milestones: m.milestones.map(x => ({ id: x.id, title: x.title, by: x.by, doneWhen: x.done_when, lastStatus: prev.state?.milestones?.find(y => y.id === x.id)?.status || null })),
    } : null,
    goal: g ? { title: g.title, date: g.date, daysLeft: g.daysLeft ?? null, week: g.week, weeks: g.weeks, success: g.measure || null } : null,
    lists: listsFor(inst),
    commands: (inst.commands || []).map(c => `${c.name} ${c.args || ''}: ${clip(c.description, 80)}`),
    agents: (inst.agents || []).filter(a => a.enabled !== false).map(a => `${a.name}: ${clip(a.role, 80)}`),
    latestResults: outputs.filter(o => o.status === 'done').slice(0, 5).map(o => ({ title: o.title, from: o.agentName, at: o.createdAt?.slice(0, 10), text: clip(o.body, 900) })),
    previous: prev.state ? { at: prev.reviewedAt?.slice(0, 10), trajectory: prev.state.trajectory, bottleneck: prev.state.bottleneck?.title, next: prev.state.next?.title } : null,
    yourPastChanges: (prev.changes || []).slice(0, 6).map(c => ({ at: c.at.slice(0, 10), title: c.title, user: c.status === 'undone' ? 'undid it' : c.status === 'kept' ? 'kept it' : 'not decided' })),
    openAsks: (prev.asks || []).filter(a => a.status === 'open').map(a => a.prompt),
  });
}

function cleanState(s, inst) {
  const commands = new Set((inst.commands || []).map(c => c.name));
  const next = s.next && typeof s.next === 'object' ? s.next : {};
  const cmd = String(next.command || '').trim();
  return {
    assessment: (Array.isArray(s.assessment) ? s.assessment : []).slice(0, 5).filter(a => a?.label)
      .map(a => ({ label: clip(a.label, 32), score: num10(a.score), note: clip(a.note, 90) })),
    trajectory: { status: ['on_track', 'at_risk', 'off_track', 'unknown'].includes(s.trajectory?.status) ? s.trajectory.status : 'unknown', summary: clip(s.trajectory?.summary, 110) },
    bottleneck: s.bottleneck?.title ? { title: clip(s.bottleneck.title, 60), why: clip(s.bottleneck.why, 130) } : null,
    next: next.title ? {
      title: clip(next.title, 70), why: clip(next.why, 120), duration: next.duration ? clip(next.duration, 30) : null,
      steps: (Array.isArray(next.steps) ? next.steps : []).slice(0, 3).map(x => clip(x, 80)).filter(Boolean),
      command: cmd && commands.has(cmd.split(/\s/)[0].toLowerCase()) ? cmd.slice(0, 200) : null,
      delegate: next.delegate ? clip(next.delegate, 600) : null,
    } : null,
    evidence: (Array.isArray(s.evidence) ? s.evidence : []).slice(0, 3).filter(e => e?.text).map(e => ({ text: clip(e.text, 130), source: clip(e.source, 30) })),
    // The path: the mission's milestones with where each stands.
    milestones: (inst.mission?.milestones || []).map(m => {
      const v = (Array.isArray(s.milestones) ? s.milestones : []).find(x => x?.id === m.id) || {};
      const status = ['done', 'active', 'next', 'blocked', 'at_risk'].includes(v.status) ? v.status : 'next';
      return { ...m, status, progress: status === 'done' ? 100 : Math.max(0, Math.min(100, Math.round(Number(v.progress) || 0))), note: clip(v.note, 80) };
    }),
  };
}

// ── A review ──────────────────────────────────────────────────────────────────

const running = new Map();      // instanceId → Promise (one review per app at a time)
const timers = new Map();       // instanceId → debounce timer

export const isReviewing = (instanceId) => running.has(instanceId) || timers.has(instanceId);

/**
 * Review the goal of `instanceId` now. Returns the new loop, or the old one
 * if the review couldn't finish. Concurrent calls share one review.
 */
export function reviewGoal(instanceId, { reason = 'asked', uid } = {}) {
  if (running.has(instanceId)) return running.get(instanceId);
  const p = doReview(instanceId, { reason, uid }).finally(() => running.delete(instanceId));
  running.set(instanceId, p);
  return p;
}

async function doReview(instanceId, { reason, uid }) {
  let inst = await getAppInstance(instanceId);
  if (!inst || (uid && inst.uid !== uid) || !inst.goal?.title) return inst ? loopOf(inst) : null;
  const prev = loopOf(inst);
  // The mission it's reviewed against (compiled once; again if the goal changed), and its metrics, measured.
  const missionChanged = await ensureMission(inst).catch(e => { console.warn('[goal-loop] mission:', e.message); return false; });
  const metrics = await measure(inst);
  const outputs = await listAppOutputs(inst, 8).catch(() => []);
  let r = null, raw = null;
  // One more try when the reply was cut off or didn't parse (or the AI was briefly at its limit).
  for (let attempt = 0; attempt < 2 && !raw; attempt++) {
    if (attempt) await new Promise(res => setTimeout(res, 8000));
    r = await chat({ system: SYSTEM, messages: [{ role: 'user', content: promptFor(inst, outputs, prev, metrics) }], maxTokens: attempt ? 7000 : 5000, reasoning: 'low' });
    try { raw = JSON.parse(String(r.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { raw = null; }
  }
  if (!raw) {
    console.warn('[goal-loop] review failed:', r.error || 'unreadable reply');
    if (reason === 'asked') throw Object.assign(new Error(r.error === 'rate_limited' ? 'The AI is at its limit right now. Try again in a minute.' : 'The review didn’t finish. Try again.'), { status: 503, expose: true });
    return prev;
  }
  const state = { ...cleanState(raw, inst), metrics };
  // The path moves in order: only the first unfinished milestone is active (or blocked / at risk); the rest are next.
  const first = state.milestones.findIndex(x => x.status !== 'done');
  state.milestones.forEach((x, i) => {
    if (x.status === 'done' || first < 0) return;
    if (i === first) { if (x.status === 'next') x.status = 'active'; }
    else if (x.status !== 'at_risk') x.status = 'next';
  });
  // Nothing logged yet: a score would be made up, so they show as unknown.
  if (!Object.values(inst.data || {}).some(rows => (rows || []).some(r => !r.__sample))) state.assessment.forEach(a => { a.score = null; });

  // A plan change: applied now, kept unless the user undoes it.
  let change = null;
  if (raw.change?.request && raw.change?.title) {
    inst = (await getAppInstance(instanceId)) || inst;   // the review took a while: work on what's there now
    const before = structuredClone(inst.data || {});
    try {
      const res = await editData(inst, String(raw.change.request).slice(0, 1500), { latest: true });
      if (res.changed.length) {
        inst = res.instance;
        const parts = {};
        for (const k of Object.keys(inst.collections || {})) if (!same(before[k], inst.data?.[k])) parts[k] = { before: before[k] ?? [], after: structuredClone(inst.data[k]) };
        if (Object.keys(parts).length) {
          change = { id: uuidv4().slice(0, 8), at: new Date().toISOString(), title: clip(raw.change.title, 120), why: clip(raw.change.why, 400), summary: clip(res.summary, 300), lists: Object.keys(parts).map(k => inst.collections[k]?.label || k), parts, status: 'new' };
        }
      }
    } catch (e) { console.warn('[goal-loop] plan change failed:', e.message); }
  }

  // Asks: only real lists and fields, nothing already open for the same field, and
  // never a number Noctus measures itself (a metric's field).
  const open = prev.asks.filter(a => a.status === 'open');
  const measured = new Set((inst.mission?.metrics || []).filter(m => m.bind?.list).map(m => `${m.bind.list}.${m.bind.field || m.bind.symbol || ''}`));
  const asks = (Array.isArray(raw.asks) ? raw.asks : []).slice(0, 2).filter(a => inst.collections?.[a?.list]?.fields.includes(a.field)
    && !open.some(o => o.list === a.list && o.field === a.field) && !measured.has(`${a.list}.${a.field}`))
    .map(a => ({ id: uuidv4().slice(0, 8), list: a.list, field: a.field, prompt: clip(a.prompt, 160), why: clip(a.why, 240), status: 'open', at: new Date().toISOString() }));

  // Save onto the freshest copy, so nothing the user did meanwhile is lost.
  const fresh = (await getAppInstance(instanceId)) || inst;
  if (change) fresh.data = inst.data;
  if (missionChanged) fresh.mission = inst.mission;
  const loop = loopOf(fresh);
  fresh.loop = {
    ...loop,
    state: { ...state, metrics: await measure(fresh), auto: autoOf(fresh) },
    reviewedAt: new Date().toISOString(), reason,
    changes: change ? [change, ...loop.changes].slice(0, KEEP_CHANGES) : loop.changes,
    asks: [...asks, ...loop.asks.filter(a => a.status === 'open' || Date.now() - Date.parse(a.at) < 7 * DAY)].slice(0, 8),
  };
  await putAppInstance(fresh);
  return fresh.loop;
}

/** Run a review as `uid`, charged to them, if they have credits. Never throws. */
async function reviewInBackground(instanceId, uid, reason) {
  try {
    const ok = await creditAllowance(uid);
    if (!ok.ok) return null;
    return await withMeter({ uid, action: 'run', app: instanceId }, async () => {
      try { return await reviewGoal(instanceId, { reason, uid }); }
      finally { await flush(currentMeter()).catch(() => {}); }
    });
  } catch (e) { console.warn('[goal-loop] background review failed:', e.message); return null; }
}

/** After the user logs something: review once the burst is over. */
export function scheduleReview(instanceId, uid, reason = 'data') {
  clearTimeout(timers.get(instanceId));
  timers.set(instanceId, setTimeout(async () => {
    timers.delete(instanceId);
    const inst = await getAppInstance(instanceId).catch(() => null);
    if (!inst?.goal?.title) return;
    const last = Date.parse(inst.loop?.reviewedAt || 0);
    if (Date.now() - last < MIN_GAP) return;
    await reviewInBackground(instanceId, uid, reason);
  }, DEBOUNCE));
}

// ── The user's side: keep / undo a change, answer an ask, autopilot ───────────

export async function decideChange(inst, changeId, keep) {
  const loop = loopOf(inst);
  const c = loop.changes.find(x => x.id === changeId);
  if (!c) throw Object.assign(new Error('That change isn’t here any more.'), { status: 404 });
  if (c.status !== 'new') return { inst, restored: [] };
  const restored = [];
  if (!keep) {
    for (const [k, { before, after }] of Object.entries(c.parts || {})) {
      // Only what's still exactly as Noctus left it: the user's own edits since are kept.
      if (same(inst.data?.[k], after)) { inst.data[k] = structuredClone(before); restored.push(inst.collections?.[k]?.label || k); }
    }
    if (!restored.length && Object.keys(c.parts || {}).length) {
      throw Object.assign(new Error('That change can’t be undone: you’ve edited the same lists since.'), { status: 409 });
    }
  }
  c.status = keep ? 'kept' : 'undone';
  inst.loop = loop;
  return { inst, restored };
}

/** Answer a measurement request: adds the row (dated today when the list has dates). */
export function answerAsk(inst, askId, value) {
  const loop = loopOf(inst);
  const a = loop.asks.find(x => x.id === askId && x.status === 'open');
  if (!a) throw Object.assign(new Error('That request was already answered.'), { status: 404 });
  const col = inst.collections?.[a.list];
  if (!col) throw Object.assign(new Error('That list isn’t in this app any more.'), { status: 410 });
  const v = String(value ?? '').trim();
  if (!v) throw Object.assign(new Error('Enter the measurement.'), { status: 400 });
  const n = Number(v.replace(/[^0-9.\-]/g, ''));
  const row = Object.fromEntries(col.fields.map(f => [f, '']));
  row[a.field] = col.types?.[a.field] === 'number' && Number.isFinite(n) ? n : v.slice(0, 200);
  const df = dateField(col);
  if (df && df !== a.field) row[df] = todayIn(inst);
  if (inst.sampleData) { inst.data[a.list] = []; inst.sampleData = false; }
  inst.data[a.list] = [...(inst.data?.[a.list] || []), row].slice(-500);
  a.status = 'answered'; a.value = v; a.answeredAt = new Date().toISOString();
  inst.loop = loop;
  return inst;
}

export function dismissAsk(inst, askId) {
  const loop = loopOf(inst);
  const a = loop.asks.find(x => x.id === askId);
  if (a) a.status = 'dismissed';
  inst.loop = loop;
  return inst;
}

// ── Every day, by itself ──────────────────────────────────────────────────────

let started = false;

/**
 * Hourly: every goal app not reviewed in the last ~day is reviewed, and with
 * autopilot on, a job Noctus can do itself is started (once a day per app).
 * `startJob` is passed in (engine/worker.js) along with the route helpers it needs.
 */
export function startGoalLoop({ startJob, ops }) {
  if (started || process.env.GOAL_LOOP_CRON === 'off') return;
  started = true;
  const pass = async () => {
    const all = await listAllAppInstances().catch(() => []);
    for (const inst of all) {
      if (!inst?.goal?.title || !inst.uid) continue;
      const g = goalView(inst);
      if (g?.daysLeft !== undefined && g.daysLeft < -1) continue;                 // the goal is over
      if (Date.now() - Date.parse(inst.loop?.reviewedAt || 0) < DAILY) continue;
      // Only apps someone is using: one untouched for a week isn't reviewed (or charged for) every day.
      if (Date.now() - Date.parse(inst.loop?.seenAt || inst.createdAt || 0) > 7 * DAY) continue;
      const loop = await reviewInBackground(inst.instanceId, inst.uid, 'daily');
      const job = loop?.state?.next?.delegate;
      if (job && loop.autopilot !== false && Date.now() - Date.parse(loop.autoJobAt || 0) > DAILY) {
        const fresh = await getAppInstance(inst.instanceId).catch(() => null);
        if (!fresh) continue;
        try {
          await startJob(ops.upgradeInstance(fresh), { title: loop.state.next.title, task: job, source: 'autopilot', ops });
          const after = await getAppInstance(inst.instanceId);
          after.loop = { ...loopOf(after), autoJobAt: new Date().toISOString() };
          await putAppInstance(after);
        } catch (e) { console.warn('[goal-loop] autopilot job not started:', e.message); }
      }
    }
  };
  setTimeout(() => pass().catch(e => console.warn('[goal-loop] pass failed:', e.message)), 60_000);
  setInterval(() => pass().catch(e => console.warn('[goal-loop] pass failed:', e.message)), 3600e3);
}
