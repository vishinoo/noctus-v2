/**
 * Stage 1 test: does Noctus build and run a system that actually helps?
 *
 *   node scripts/stage1-eval.mjs [--only 1,4] [--out <dir>] [--api http://localhost:4100]
 *
 * For each of ten hard, real-world goals it does what a user would:
 *   1. builds the app from the goal (POST /api/apps/build)
 *   2. lives with it for a week: realistic logs, some good days, some bad,
 *      written into the app's own lists
 *   3. runs the goal loop (state, metrics, path, today's mission, plan change)
 *   4. hands Noctus the job the loop says it can do itself (a background worker)
 * then an independent judge scores the system on what matters (would this
 * materially raise the odds of reaching the goal?) and names the system-level
 * fixes. Results: <out>/stage1-<date>.json and .md.
 *
 * Runs against a local dev server as the dev user (Bearer dev-token); the
 * apps it builds stay in the dev account so they can be opened and looked at.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { chat } from '../lib/llm.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const API = opt('--api', 'http://localhost:4100');
const OUT = opt('--out', path.resolve('scripts/eval-results'));
const ONLY = opt('--only', '').split(',').filter(Boolean).map(Number);
const H = { Authorization: 'Bearer dev-token', 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const today = new Date().toLocaleDateString('en-CA');
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

export const GOALS = [
  'I have my FIN 312 (corporate finance) final exam on December 12. I\'m weak on WACC and capital budgeting and I work 15 hours a week. I need at least an A-.',
  'I\'m organising a 150-person startup conference in Edmonton on March 20 next year. I need speakers, sponsors to cover $25k, a venue and ticket sales.',
  'I want to research whether an AI receptionist for dental clinics in Canada is a real business: market size, competitors, pricing, and whether clinics would pay.',
  'I need to land a summer 2027 investment banking or private equity internship. I\'m a third-year commerce student at UofA with no finance connections yet.',
  'Plan a 10-day trip to Japan for two in April next year, budget $6,000 CAD all in, we like food and hiking and hate crowds.',
  'I\'m launching a small online candle business. I want my first $3,000 in sales within 90 days of launch, selling on Shopify and Instagram.',
  'I want to lose 8 kg and run a sub-25 minute 5K by March 1. I\'m 82 kg now, run 5K in 31 minutes, and can train 4 days a week.',
  'I want to grow my $20k portfolio 15% by the end of next year swing trading tech stocks. I hold NVDA, MSFT and AMD and want to keep a proper trading journal.',
  'Plan and run a 6-week marketing campaign to get 500 waitlist signups for my productivity app launching February 1.',
  'Coordinate my 5-person capstone project: a mobile app due April 10 with milestones every two weeks, and two teammates keep missing deadlines.',
];

async function api(method, p, body) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${API}/api/apps${p}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (r.status >= 500 && i < 3) { await sleep(5000 * (i + 1)); continue; }   // restarting, or the AI busy
      if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status });
      return j;
    } catch (e) {
      if (e.status || i === 3) throw e;
      await sleep(5000 * (i + 1));   // server down for a moment
    }
  }
}

function json(text) { try { return JSON.parse(String(text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { return null; } }

// ── 2. A week of real use ─────────────────────────────────────────────────────

const LIVE = `You simulate someone who has used their new Noctus app for the last 7 days, honestly: they did some of the work, skipped some, had a bad day or two, and logged real-sounding details (numbers, names, notes about how it went). Given the app's lists, write the rows they would have logged. Return ONE JSON object:
{"rows": {"<list key>": [ { "<field>": <value> } ]}}
Rules: the lists where the person records what they did, decided, booked, spent or measured this week (for lists Noctus filled by researching, write back the rows they acted on, same first field, with the new status: contacted, booked, applied, declined); 3-12 rows per such list; dates from 7 days ago up to today (${today}), never later; numbers as numbers; only the fields and option values that exist. Make it realistic, not ideal: include at least one setback in a note. JSON only.`;

async function liveAWeek(view) {
  const inst = view.instance;
  const lists = Object.entries(inst.collections).map(([k, c]) => `- ${k} "${c.label}": ${c.fields.map(f => `${f}${c.types?.[f] ? `:${c.types[f]}` : ''}${c.options?.[f] ? ` [${c.options[f].join('/')}]` : ''}`).join(', ')}${(inst.data[k] || []).length ? `\n  rows Noctus already added: ${JSON.stringify((inst.data[k] || []).slice(0, 8)).slice(0, 900)}` : ''}`).join('\n');
  let out = {};
  // The AI may be at its per-minute limit right after the build: wait and try again.
  for (let i = 0; i < 4 && !Object.keys(out).length; i++) {
    if (i) await sleep(20000 * i);
    const r = await chat({ system: LIVE, messages: [{ role: 'user', content: `App: ${inst.name} — ${inst.tagline}\nGoal: ${JSON.stringify(inst.goal)}\nLists:\n${lists}` }], maxTokens: 5000, reasoning: 'low' });
    out = json(r.text)?.rows || {};
  }
  let added = 0;
  for (const [k, rows] of Object.entries(out)) {
    const col = inst.collections[k];
    if (!col || !Array.isArray(rows) || !rows.length) continue;
    const clean = rows.slice(0, 12).map(x => Object.fromEntries(col.fields.map(f => [f, x?.[f] ?? ''])));
    // A row naming one that's already there (same first field) updates it: "contacted", "booked".
    const id = col.fields[0], merged = [...(inst.data[k] || [])];
    for (const r of clean) {
      const hit = merged.findIndex(x => String(x[id] ?? '').toLowerCase() === String(r[id] ?? '').toLowerCase());
      if (hit >= 0) merged[hit] = { ...merged[hit], ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '')) }; else merged.push(r);
    }
    await api('PUT', `/${inst.instanceId}/data/${k}`, { rows: merged });
    added += clean.length;
  }
  return added;
}

// ── 4. A job Noctus does itself ───────────────────────────────────────────────

async function runJob(id, task, title) {
  const { job } = await api('POST', `/${id}/jobs`, { task, title });
  const until = Date.now() + 8 * 60_000;
  while (Date.now() < until) {
    await sleep(8000);
    const { jobs } = await api('GET', `/${id}/jobs`);
    const j = jobs.find(x => x.id === job.id);
    if (j && j.status !== 'running') return j;
  }
  return { ...job, status: 'timeout' };
}

// ── 5. The judge ──────────────────────────────────────────────────────────────

const JUDGE = `You are a demanding product reviewer judging whether an AI system materially raises someone's odds of reaching their goal. Noctus took their goal, built an app (agents, lists, dashboard), they used it for a week, Noctus reviewed the goal and ran one job on its own. Judge what was actually produced, not what it claims. Return ONE JSON object:
{"scores": {"fidelity": 1-10, "system": 1-10, "ui": 1-10, "loop": 1-10, "autonomy": 1-10},
 "overall": 1-10, "useful": true | false,
 "verdict": "<two sentences: would this person be better off, and why>",
 "issues": ["<the most damaging problems, concrete, worst first (max 5)>"],
 "systemFixes": ["<changes to Noctus itself (the builder, the loop, the workers, the widgets) that would fix this kind of failure for every goal, not just this one (max 4)>"]}
Scoring:
- fidelity: the mission and app address THEIR goal, constraints and situation (not a generic template).
- system: the agents are the right ones, each does real work end to end (not advice), automations happen by themselves where they should; no bloat.
- ui: the dashboard makes the path, progress and what to do obvious; the right visuals for this domain.
- loop: the review is specific and evidence-based (uses their logs, numbers, notes), the bottleneck is the real one, today's mission is concrete and right, plan changes are justified.
- autonomy: what Noctus did by itself (the day-one kickoff right after building, and the job it ran after the review) produced real, verified, useful results that landed in the app.
- useful: true only if a smart person in their situation would keep using it because it helps them get there.
Be strict: 5 is mediocre, 7 good, 9 exceptional.`;

async function judge(goal, view, loop, job, added, kickoff) {
  const i = view.instance;
  const facts = {
    goal, app: { name: i.name, tagline: i.tagline },
    mission: i.mission ? { objective: i.mission.objective, metrics: i.mission.metrics?.map(m => `${m.label} → ${m.target} ${m.unit}`), milestones: i.mission.milestones?.map(m => `${m.title} (${m.by || 'no date'})`), constraints: i.mission.constraints } : null,
    agents: i.agents.map(a => ({ name: a.name, role: a.role, runs: (a.automations || []).map(x => x.label || x.type), brief: String(a.brief || '').slice(0, 400) })),
    commands: i.commands.map(c => `${c.name} ${c.args || ''}: ${c.description}`),
    lists: Object.values(i.collections).map(c => `${c.label} (${c.fields.join(', ')})`),
    dashboard: i.dashboard.map(w => `${w.type}${w.title ? ` "${w.title}"` : ''}`),
    weekOfUse: `${added} rows logged`,
    review: loop?.state ? {
      metrics: loop.state.metrics?.map(m => `${m.label}: ${m.current ?? '—'} / ${m.target} (${m.basis})`),
      path: loop.state.milestones?.map(m => `${m.title} [${m.status} ${m.progress}%] ${m.note || ''}`),
      trajectory: loop.state.trajectory, bottleneck: loop.state.bottleneck, today: loop.state.next, evidence: loop.state.evidence,
      planChange: loop.changes?.[0] || null, asks: loop.asks?.filter(a => a.status === 'open').map(a => a.prompt),
    } : 'review failed',
    dayOneKickoff: kickoff,
    job: job ? { task: job.task, status: job.status, steps: job.steps?.map(s => `${s.title} [${s.status}] ${s.evidence || s.note || ''}`), reply: job.reply } : 'no job run',
  };
  const r = await chat({ system: JUDGE, messages: [{ role: 'user', content: JSON.stringify(facts).slice(0, 24000) }], maxTokens: 3000, reasoning: 'medium' });
  return { ...(json(r.text) || { overall: null, error: 'judge failed' }), facts };
}

// ── run ───────────────────────────────────────────────────────────────────────

async function one(n, goal) {
  const t0 = Date.now();
  const res = { n, goal };
  try {
    log(`#${n} building…`);
    const view = await api('POST', '/build', { prompt: goal, timezone: 'America/Edmonton' });
    res.instanceId = view.instance.instanceId; res.app = view.instance.name;
    log(`#${n} built "${res.app}" (${view.instance.agents.length} agents, ${view.instance.dashboard.length} widgets). Waiting for the kickoff…`);
    // Day one: the kickoff worker the build started (routes/loop.js).
    let kick = null;
    for (const until = Date.now() + 9 * 60_000; Date.now() < until;) {
      await sleep(8000);
      const { jobs } = await api('GET', `/${res.instanceId}/jobs`);
      kick = jobs.find(j => j.source === 'kickoff') || kick;
      if (kick && kick.status !== 'running') break;
    }
    res.kickoff = kick ? { status: kick.status, steps: kick.steps?.map(s => `${s.title} [${s.status}] ${s.evidence || s.note || ''}`), reply: kick.reply } : 'none';
    log(`#${n} kickoff ${kick?.status || 'not found'}. Living a week…`);
    const built = view;
    view.instance = (await api('GET', `/${res.instanceId}`)).instance;   // with what the kickoff added
    res.added = await liveAWeek(built).catch(e => { log(`#${n} week failed: ${e.message}`); return 0; });
    log(`#${n} logged ${res.added} rows. Reviewing…`);
    const rev = await api('POST', `/${res.instanceId}/loop/review`).catch(e => ({ error: e.message }));
    const loop = rev.loop || null;
    if (!loop) res.reviewError = rev.error;
    const after = rev.view || await api('GET', `/${res.instanceId}`);
    const next = loop?.state?.next;
    const task = next?.delegate || (next ? `Do the part of "${next.title}" that Noctus can do itself, through this app's agents, and put the results in the app.` : 'Do the first research or planning job of this app\'s mission and put the results in the app.');
    log(`#${n} running a job: ${task.slice(0, 90)}…`);
    const job = await runJob(res.instanceId, task, next?.title || 'First job').catch(e => ({ status: 'error', reply: e.message }));
    log(`#${n} job ${job.status}. Judging…`);
    const j = await judge(goal, after, loop, job, res.added, res.kickoff);
    Object.assign(res, j, { job: { status: job.status, steps: job.steps?.length || 0 } });
  } catch (e) {
    res.error = e.message;
  }
  res.minutes = Math.round((Date.now() - t0) / 6000) / 10;
  log(`#${n} done: overall ${res.overall ?? '—'} ${res.useful ? '(useful)' : ''} ${res.error || ''}`);
  return res;
}

const picked = GOALS.map((g, i) => [i + 1, g]).filter(([n]) => !ONLY.length || ONLY.includes(n));
fs.mkdirSync(OUT, { recursive: true });
const file = path.join(OUT, `stage1-${today}-${Date.now().toString(36)}`);
const results = [];
for (const [n, g] of picked) {
  results.push(await one(n, g));
  fs.writeFileSync(`${file}.json`, JSON.stringify(results, null, 2));
}

const ok = results.filter(r => typeof r.overall === 'number');
const avg = (k) => (ok.length ? Math.round((ok.reduce((a, r) => a + (k === 'overall' ? r.overall : r.scores?.[k] || 0), 0) / ok.length) * 10) / 10 : '—');
const md = [
  `# Stage 1 test — ${today}`, '',
  `Useful: **${results.filter(r => r.useful).length} of ${results.length}** · overall ${avg('overall')} · fidelity ${avg('fidelity')} · system ${avg('system')} · UI ${avg('ui')} · loop ${avg('loop')} · autonomy ${avg('autonomy')}`, '',
  '| # | Goal | App | Overall | Useful | Verdict |', '|---|---|---|---|---|---|',
  ...results.map(r => `| ${r.n} | ${r.goal.slice(0, 60)}… | ${r.app || '—'} | ${r.overall ?? '—'} | ${r.useful ? 'yes' : 'no'} | ${(r.verdict || r.error || '').replace(/\|/g, '/')} |`),
  '', '## Issues and system fixes', '',
  ...results.flatMap(r => [`### ${r.n}. ${r.app || r.goal.slice(0, 40)}`, ...(r.issues || []).map(x => `- ${x}`), ...(r.systemFixes || []).map(x => `- **Fix:** ${x}`), '']),
].join('\n');
fs.writeFileSync(`${file}.md`, md);
console.log(`\n${md.split('\n').slice(0, 4).join('\n')}\n\nReport: ${file}.md`);
process.exit(0);
