/**
 * Workers: Noctus doing a job of several steps through the systems the user
 * built — their apps' commands, agents, lists, dashboards and goals.
 *
 *   planAndRun(env, task, onEvent)   plan → do each step → check → maybe more
 *                                    steps → reply. Indy uses it live (the
 *                                    events stream to the panel); jobs use it
 *                                    in the background.
 *   startJob(inst, { title, task })  the same as a background job saved on the
 *                                    app (inst.jobs), so the user can watch it,
 *                                    leave, and come back to the result.
 *
 * Few model calls on purpose (one to plan, one to check per round, at most
 * three rounds), so a job fits the AI provider's per-minute budget. Every step
 * is one tool; each reads the app fresh, so the user's own edits in between
 * are never overwritten.
 *
 * Events: { type: 'thinking', text } · { type: 'plan', tasks: [{ title }] }
 *   · { type: 'task', i, status: 'running'|'done'|'failed', note? }
 *   · { type: 'view', instanceId, view } · { type: 'client', action }
 *   · { type: 'reply', text }
 */
import { v4 as uuidv4 } from 'uuid';
import { chat } from '../lib/llm.js';
import { getAppInstance, putAppInstance, getAppOutput, listAppInstances, listAppOutputs } from '../data/appStore.js';
import { runCommand, runAgent, automationsOf, cleanGoal, applyGoal, goalView } from './appRunner.js';
import { editData } from './dataEditor.js';
import { editDashboard } from './appEditor.js';
import { compileBrief } from './agentBrief.js';
import { autofillRows } from '../autofill/index.js';
import { withMeter, currentMeter, flush } from '../billing/meter.js';
import { creditAllowance } from '../billing/gate.js';
import { scheduleReview, reviewGoal } from './goalLoop.js';
import { callMcpTool } from './mcp.js';
import { quotes } from '../lib/market.js';

const MAX_TASKS = 10;      // per round
const MAX_ROUNDS = 3;      // plan, then up to two follow-ups
const AGENT_WAIT = { live: 75_000, job: 6 * 60_000 };

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function jsonOf(text) {
  try { return JSON.parse(String(text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { return null; }
}

// ── What the planner sees ─────────────────────────────────────────────────────

const TOOLS = `Tools (each task uses exactly one; "app" is the app's name, and can be left out to mean the app the user is in):
- {"tool":"run_command","app":"…","command":"/name args"}   run one of the app's commands (only commands listed for it). Data commands log a row; agent commands start that agent.
- {"tool":"run_agent","app":"…","agent":"<agent name>","request":"<the job, in full>"}   have one of the app's agents do real work (research, plan, write, analyse, draft). You'll see its result before the next round.
- {"tool":"add_rows","app":"…","list":"<list name>","rows":[{"<field>":"<value>"}]}   add rows the user gave you (log a workout, add 3 contacts). Use the list's real field names; leave out what you don't know (Noctus fills in what it can look up).
- {"tool":"edit_data","app":"…","request":"<the change, in full>"}   change rows already in the app ("push everything back a day", "mark these done", "turn the new plan into my sessions").
- {"tool":"edit_dashboard","app":"…","request":"<the change, in full>"}   change the dashboard's layout only (add/remove/move/resize widgets, add a field to track). Never for changing values.
- {"tool":"edit_agent","app":"…","agent":"<agent name>","request":"<the change, in full>"}   change what an agent does, when it runs (schedules, watches), what it reads or delivers.
- {"tool":"add_agent","app":"…","name":"<Name>","role":"<one line>","brief":"<what it does in plain words: when it runs, what it reads, what it delivers, what happens after>","command":"<one word, optional>"}   add an autonomous worker to the app. Give it a schedule or a watch in the brief when it should run by itself.
- {"tool":"set_goal","app":"…","title":"<the outcome>","date":"YYYY-MM-DD"|null,"measure":"<how they'll know, optional>"}
- {"tool":"review_goal","app":"…"}   have Noctus re-assess the goal now (state, bottleneck, today's mission), changing the plan if the evidence says so.
- {"tool":"start_job","app":"…","title":"<short>","task":"<the whole job, in full>"}   hand a long job to a background worker that keeps going after this conversation (it uses these same tools).
- {"tool":"research","query":"<a precise web search>"}   search the web now (people, firms, prices, facts); you'll see the results before the next round.
- {"tool":"read_list","app":"…","list":"<list name>","match":{"<field>":"<value>"}|null}   read a list's rows in full (to compare, rank, total or check them before acting).
- {"tool":"quote","symbols":["AAPL","BTC-USD"]}   live market prices (Yahoo Finance): price, day and week move, 52-week range.
Every task also has "expect": what done looks like, checkable ("14 dated sessions in Daily Training", "a memo with 5 sourced competitors").`;

const CLIENT_TOOLS = `Screen tools (only when the user asks to see or go somewhere, or to build a new app):
- {"tool":"open","app":"…","target":"settings"|"agents"|"files"|"outputs"}
- {"tool":"navigate","to":"explore"|"home"|"apps"|"billing"|"integrations"|"app","app":"<name, for to=app>"}
- {"tool":"build_app","prompt":"<what the new app is for, in full>"}`;

const PLAN_SYSTEM = (client) => `You are Noctus's worker: you get things done for the user inside the apps they built, using the tools below. You never just describe what could be done: you do it.

${TOOLS}
${client ? `\n${CLIENT_TOOLS}\n` : ''}
Return ONE JSON object and nothing else:
{"thinking": "<one or two short sentences: what they want and how you'll do it>",
 "tasks": [{"title": "<what this step does, 3-8 words, shown to the user>", "tool": "...", ...its fields}],
 "reply": "<only when no tasks are needed: the answer itself>"}
Rules:
- Split the message into every separate thing it asks for, and do all of them, in a sensible order. "Log my run, move tomorrow's session to 7pm and add a sleep chart" is three tasks.
- Up to ${MAX_TASKS} tasks. Prefer the app's own commands and agents. When a step needs another step's result (analyse, then act on it), do the first now: you'll see its result and can add the rest after.
- Questions about the app ("what's next?", "how am I doing?") are answered from the context in "reply" with no tasks, unless an agent should work it out.
- Never invent numbers, files, rows or results. Never send email or post anything yourself; agents draft, the user approves.
- To turn an agent's result (a plan, a list of leads) into rows, use edit_data ("turn the newest plan into Daily Training rows"): it reads the newest result. add_rows is only for rows you can write out in full.
- Do what was asked, not more: don't change agents, schedules or settings the user didn't ask about. If a step fails, report it; don't reconfigure the app to work around it.
- Order matters: research or planning that FILLS a list comes before any batch command that works through that list (outreach, applications, follow-ups); a batch on an empty list fails. Do the research now and the batch in the next round, once you've seen the rows.
- Never write placeholder or made-up rows ("TBD", "Diagnostic placeholder", a score nobody got). Quizzes, mock exams, tests and practice are prepared FOR the user (the agent writes them); their results come only from the user.
- Use the exact agent names and command names listed in the context.
- Every task has a short title the user will read ("Build the 18-day plan", "Log today's session").
- Only use apps, commands, agents and lists that exist in the context.`;

const CHECK_SYSTEM = (client) => `You are Noctus's worker, checking a job you're doing for the user. You get what they asked, the steps done so far and what each produced.

${TOOLS}
${client ? `\n${CLIENT_TOOLS}\n` : ''}
Return ONE JSON object and nothing else:
{"thinking": "<one short sentence on where things stand>",
 "done": true | false,
 "tasks": [ <only if not done: the next steps, same format as before, up to 4> ],
 "verdicts": [{"step": <step number>, "verdict": "verified" | "failed" | "blocked", "evidence": "<what in its result shows it, or what's missing; for blocked: what it needs from the user>"}],
 "reply": "<if done: what you did, for the user, in two to four short sentences. Name real results (titles, numbers that appear above). Say what's verified, and what's blocked on them. If something failed, say so plainly and what would fix it.>"}
A step whose result is empty, says it found nothing, or only restates the request is "failed", never verified.
Verify every step marked [done] in this round against its "expect": "verified" only when its result shows it; "failed" when the result doesn't do what was expected (wrong, empty, generic); "blocked" when it can't be done without something from the user (a connection, a file, a decision).
Finish (done: true) once everything asked for is done or can't be. A step that failed for a reason you can't fix (an agent error, a missing connection) is reported, not retried another way, and never "fixed" by changing agents or settings the user didn't ask about. Add steps only for what's still missing, or to act on a result (e.g. turn an analysis into the plan they asked for). Never repeat a step that worked.`;

function appBrief(inst, full) {
  const lists = Object.entries(inst.collections || {}).map(([k, c]) => {
    const rows = inst.data?.[k] || [];
    return full
      ? `  - ${c.label || k} [${k}] fields: ${c.fields.join(', ')}; ${rows.length} rows${rows.length ? `; latest: ${JSON.stringify(rows.slice(-2).map(({ __sample, ...r }) => r)).slice(0, 400)}` : ''}`
      : `  - ${c.label || k} (${c.fields.slice(0, 8).join(', ')})`;
  }).join('\n');
  const agents = (inst.agents || []).map(a => `  - ${a.name}: ${clip(a.role, 90)}${a.enabled === false ? ' (off)' : ''}${automationsOf(a).length ? ` · runs ${automationsOf(a).map(x => x.type === 'schedule' ? x.label : x.type === 'data' ? 'when data changes' : 'on upload').join(', ')}` : ''}`).join('\n');
  const cmds = (inst.commands || []).map(c => full ? `  - ${c.name} ${c.args || ''}: ${clip(c.description, 90)}` : c.name).join(full ? '\n' : ', ');
  const g = goalView(inst);
  return [
    `App "${inst.name}"${inst.tagline ? ` (${clip(inst.tagline, 100)})` : ''}`,
    g ? `  Goal: ${g.title}${g.date ? ` on ${g.date} (${g.daysLeft} days left)` : ''}${g.measure ? `; success: ${g.measure}` : ''}` : '',
    `  Commands: ${full ? `\n${cmds}` : cmds}`,
    `  Agents:\n${agents || '  (none)'}`,
    `  Lists:\n${lists || '  (none)'}`,
    full ? `  Dashboard widgets: ${(inst.dashboard || []).map(w => `${w.type}${w.title ? ` "${w.title}"` : ''}`).join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

async function contextFor(env) {
  const parts = [`Today is ${new Date().toLocaleDateString('en-CA', { timeZone: env.timezone || 'UTC' })}.`];
  const current = env.instanceId ? await loadApp(env, env.instanceId).catch(() => null) : null;
  if (current) {
    const outs = await listAppOutputs(current, 6).catch(() => []);
    parts.push(`The user is in this app:\n${appBrief(current, true)}\n  Recent results: ${outs.map(o => `${o.title} (${o.agentName || 'note'}, ${o.status})`).join('; ') || 'none yet'}`);
    if (env.where) parts.push(`They're looking at: ${env.where}${env.openOutput ? `, with the result "${env.openOutput.title}" open:\n${clip(env.openOutput.body, 2500)}` : ''}.`);
  } else parts.push('The user is not inside an app right now.');
  const others = env.apps.filter(a => a.instanceId !== env.instanceId).slice(0, 10);
  if (others.length) {
    const full = await Promise.all(others.map(a => loadApp(env, a.instanceId).catch(() => null)));
    parts.push(`Their other apps:\n${full.filter(Boolean).map(i => appBrief(i, false)).join('\n')}`);
  }
  return parts.join('\n\n');
}

// ── Doing one step ────────────────────────────────────────────────────────────

async function loadApp(env, instanceId) {
  const inst = await getAppInstance(instanceId);
  if (!inst || inst.uid !== env.uid) throw Object.assign(new Error('That app isn’t yours.'), { status: 404 });
  return env.ops.upgradeInstance(inst);
}

function resolveAppId(env, name) {
  if (!name) return env.instanceId || (env.apps.length === 1 ? env.apps[0].instanceId : null);
  const n = norm(name);
  // Two apps can share a name: the one the user is in always wins.
  const here = env.instanceId && env.apps.find(a => a.instanceId === env.instanceId);
  if (here && (norm(here.name) === n || norm(here.name).includes(n) || n.includes(norm(here.name)))) return here.instanceId;
  const hit = env.apps.find(a => norm(a.name) === n) || env.apps.find(a => norm(a.name).includes(n) || n.includes(norm(a.name)));
  return hit?.instanceId || null;
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['the', 'and', 'agent'].includes(w));
function findAgent(inst, ref) {
  const r = norm(ref);
  const exact = inst.agents.find(a => norm(a.key) === r || norm(a.name) === r)
    || inst.agents.find(a => r && (norm(a.name).includes(r) || r.includes(norm(a.name))));
  if (exact) return exact;
  // "Route Architect" for "Corridor & Route Architect": the agent sharing the most words with the reference.
  const want = words(ref);
  const scored = inst.agents.map(a => ({ a, n: words(`${a.name} ${a.key} ${a.role}`).filter(w => want.includes(w)).length })).sort((x, y) => y.n - x.n);
  return scored[0]?.n > 0 && scored[0].n > (scored[1]?.n || 0) ? scored[0].a : inst.agents.length === 1 ? inst.agents[0] : null;
}
const agentList = (inst) => inst.agents.map(a => a.name).join(', ') || 'none';

/** A command as the planner wrote it, matched to one the app has ("/scout corridors" → "/scout-corridors"). */
function fixCommand(inst, text) {
  const raw = String(text || '').trim();
  const [head, ...rest] = raw.split(/\s+/);
  const name = `/${head.replace(/^\//, '').toLowerCase()}`;
  if (inst.commands.some(c => c.name === name)) return raw.startsWith('/') ? raw : `/${raw}`;
  const joined = inst.commands.find(c => rest.length && c.name === `${name}-${rest[0].toLowerCase()}`);
  if (joined) return [joined.name, ...rest.slice(1)].join(' ');
  const close = inst.commands.find(c => norm(c.name) === norm(name)) || inst.commands.find(c => norm(c.name).startsWith(norm(name)) || norm(name).startsWith(norm(c.name)));
  return close ? [close.name, ...rest].join(' ') : null;
}

function findList(inst, ref) {
  const r = norm(ref);
  const e = Object.entries(inst.collections || {});
  return (e.find(([k, c]) => norm(k) === r || norm(c.label) === r) || e.find(([k, c]) => r && (norm(c.label).includes(r) || r.includes(norm(c.label)))) || [])[0] || null;
}

/** Wait for an agent's run to finish (it runs in the background). */
async function waitFor(output, uid, ms) {
  const until = Date.now() + ms;
  let o = output;
  while (o && o.status === 'running' && Date.now() < until) {
    await sleep(2500);
    o = await getAppOutput(output.outputId, uid).catch(() => o) || o;
  }
  return o;
}

const describeOutput = (o) => !o ? 'No result.'
  : o.status === 'running' ? `${o.agentName || 'The agent'} is still working on “${o.title}”; its result will show in the app.`
  : o.status === 'failed' ? `${o.agentName || 'The agent'} failed: ${clip(o.error || o.body, 200)}`
  : `${o.agentName || 'Result'}: “${o.title}”\n${clip(o.body, 1800)}`;

/**
 * Run one task. Returns { ok, note (for the user), result (for the next
 * round), instanceId?, outputId?, client? }.
 */
async function doTask(env, t) {
  const tool = t.tool;
  if (tool === 'build_app' || tool === 'navigate' || tool === 'open') {
    if (!env.client) return { ok: false, note: 'Only works while you’re in Noctus.' };
    const action = { ...t, type: t.tool, ...(t.app ? { instanceId: resolveAppId(env, t.app) } : {}) };
    if (tool === 'build_app' && !String(t.prompt || '').trim()) return { ok: false, note: 'What should the app do?' };
    return { ok: true, client: action, note: tool === 'build_app' ? 'Opening the builder' : 'Opening it', result: 'Done on screen.' };
  }
  if (tool === 'start_job' && !env.allowJobs) return { ok: false, note: 'A background job can’t start another one.' };
  if (tool === 'research') {
    const q = String(t.query || '').trim().slice(0, 300);
    if (!q) return { ok: false, note: 'Nothing to search for.' };
    const r = await callMcpTool(null, 'web_search', { query: q, count: 8 }).catch(e => ({ error: e.message, results: [] }));
    const hits = r?.results || [];
    if (!hits.length) return { ok: false, note: r?.error ? 'Web search isn’t available right now.' : 'No results.' };
    return { ok: true, note: `${hits.length} results for “${clip(q, 60)}”`, result: hits.map((h, i) => `${i + 1}. ${h.title} (${h.url})\n   ${clip(h.snippet, 260)}`).join('\n') };
  }
  if (tool === 'quote') {
    const syms = (Array.isArray(t.symbols) ? t.symbols : String(t.symbols || '').split(/[\s,]+/)).filter(Boolean).slice(0, 20);
    const q = await quotes(syms).catch(() => ({}));
    const got = Object.values(q);
    if (!got.length) return { ok: false, note: 'No prices found for those symbols.' };
    return { ok: true, note: got.map(x => `${x.symbol} ${x.price}${x.dayPct !== null ? ` (${x.dayPct > 0 ? '+' : ''}${x.dayPct}%)` : ''}`).join(' · ').slice(0, 160), result: JSON.stringify(got) };
  }

  const instanceId = resolveAppId(env, t.app);
  if (!instanceId) return { ok: false, note: t.app ? `There’s no app called “${t.app}”.` : 'Open an app first, or say which app.' };
  let inst = await loadApp(env, instanceId);

  switch (tool) {
    case 'run_command': {
      const cmd = fixCommand(inst, t.command);
      if (!cmd) return { ok: false, note: `${inst.name} has no ${String(t.command || '').split(/\s/)[0]} command.`, result: `No such command. ${inst.name}'s commands: ${inst.commands.map(c => c.name).join(', ')}.` };
      const r = await runCommand(inst, cmd, env.source);
      const o = r.output?.agentKey ? await waitFor(r.output, env.uid, env.agentWait) : r.output;
      return { ok: o?.status !== 'failed', instanceId, outputId: o?.outputId, note: o?.status === 'failed' ? clip(o.error || 'The agent failed.', 160) : r.note || (o?.agentKey ? clip(o.title, 80) : 'Done'), result: r.note || describeOutput(o) };
    }
    case 'run_agent': {
      const a = findAgent(inst, t.agent);
      if (!a) return { ok: false, note: `No agent called “${t.agent}” in ${inst.name}.`, result: `No agent by that name. ${inst.name}'s agents: ${agentList(inst)}. Use one of these names exactly.` };
      const out = await runAgent(inst, a.key, { request: String(t.request || `Run ${a.name}`).slice(0, 2000), source: env.source, outputType: a.name });
      const o = await waitFor(out, env.uid, env.agentWait);
      return { ok: o?.status !== 'failed', instanceId, outputId: o?.outputId, note: o?.status === 'running' ? `${a.name} is still working` : o?.status === 'failed' ? clip(o.error || `${a.name} failed.`, 160) : clip(o?.title || a.name, 80), result: describeOutput(o) };
    }
    case 'add_rows': {
      const key = findList(inst, t.list);
      if (!key) return { ok: false, note: `No list called “${t.list}” in ${inst.name}.` };
      const col = inst.collections[key];
      const rows = (Array.isArray(t.rows) ? t.rows : [t.rows]).filter(r => r && typeof r === 'object').slice(0, 50)
        .map(r => Object.fromEntries(col.fields.map(f => {
          const hit = Object.keys(r).find(k => norm(k) === norm(f));
          return [f, hit === undefined || r[hit] === null ? '' : typeof r[hit] === 'number' ? r[hit] : String(r[hit]).slice(0, 300)];
        })));
      if (!rows.length) return { ok: false, note: 'Nothing to add.' };
      if (inst.sampleData) { inst.data[key] = []; inst.sampleData = false; }
      // Same rule as an agent's rows: one that names an existing item (same first field) updates it.
      const id = col.fields[0], list = [...(inst.data[key] || [])];
      for (const r of rows) {
        const hit = list.findIndex(x => String(x[id] ?? '').trim().toLowerCase() === String(r[id] ?? '').trim().toLowerCase() && String(r[id] ?? '').trim());
        if (hit >= 0) list[hit] = { ...list[hit], ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '')) }; else list.push(r);
      }
      inst.data[key] = list.slice(-500);
      await autofillRows(col, inst.data[key]).catch(() => 0);
      inst = await putAppInstance(inst);
      return { ok: true, instanceId, note: `Added ${rows.length} to ${col.label}`, result: `Added ${rows.length} row(s) to ${col.label}: ${JSON.stringify(inst.data[key].slice(-rows.length)).slice(0, 600)}` };
    }
    case 'read_list': {
      const key = findList(inst, t.list);
      if (!key) return { ok: false, note: `No list called “${t.list}” in ${inst.name}.` };
      let rows = (inst.data?.[key] || []).filter(r => !r.__sample);
      if (t.match && typeof t.match === 'object') rows = rows.filter(r => Object.entries(t.match).every(([f, v]) => String(r[f] ?? '').toLowerCase() === String(v).toLowerCase()));
      return { ok: true, instanceId: null, note: `Read ${rows.length} from ${inst.collections[key].label}`, result: `${inst.collections[key].label} (${rows.length} rows):\n${JSON.stringify(rows.slice(-60)).slice(0, 6000)}` };
    }
    case 'edit_data': {
      // A worker adds to the user's record; it never wipes what they logged.
      const r = await editData(inst, `${String(t.request || '').slice(0, 1400)}\n(Keep every row the user already logged, done or in the past, exactly as it is: only add or change what this asks for.)`);
      return { ok: r.changed.length > 0, instanceId, note: clip(r.summary, 120), result: r.summary };
    }
    case 'edit_dashboard': {
      const r = await editDashboard(inst, String(t.request || ''));
      await putAppInstance(r.instance);
      return { ok: true, instanceId, note: clip(r.summary, 120), result: r.summary };
    }
    case 'edit_agent': {
      const a = findAgent(inst, t.agent);
      if (!a) return { ok: false, note: `Which agent? ${inst.name} has ${inst.agents.map(x => x.name).join(', ') || 'none'}.` };
      const c = await compileBrief(inst, a, { change: String(t.request || '') });
      env.ops.applyBrief(inst, a.key, c);
      await putAppInstance(inst);
      const needs = c.facts.filter(f => !f.value).map(f => f.label);
      return { ok: true, instanceId, note: clip(`${a.name}: ${c.summary}`, 120), result: `Updated ${a.name}: ${c.summary}${needs.length ? ` It still needs: ${needs.join(', ')}.` : ''}` };
    }
    case 'add_agent': {
      let a = env.ops.createAgent(inst, { name: t.name, role: t.role, instructions: t.brief || t.role, command: t.command });
      if (t.brief) a = env.ops.applyBrief(inst, a.key, await compileBrief(inst, a, { brief: String(t.brief) }));
      await putAppInstance(inst);
      const runs = automationsOf(a).map(x => x.type === 'schedule' ? x.label : x.type === 'data' ? 'when the data changes' : 'on upload');
      return { ok: true, instanceId, note: `Added ${a.name}${runs.length ? ` (runs ${runs.join(', ')})` : ''}`, result: `Added the agent ${a.name}${runs.length ? `, which runs ${runs.join(', ')}` : ', run on request'}.` };
    }
    case 'set_goal': {
      const g = cleanGoal({ title: t.title, date: t.date, measure: t.measure }, inst);
      if (!g) return { ok: false, note: 'The goal needs a name.' };
      applyGoal(inst, g);
      await putAppInstance(inst);
      return { ok: true, instanceId, note: `Goal: ${g.title}${g.date ? ` by ${g.date}` : ''}`, result: `Set the goal "${g.title}"${g.date ? ` for ${g.date}` : ''}.` };
    }
    case 'review_goal': {
      if (!inst.goal) return { ok: false, note: `${inst.name} has no goal yet.` };
      const loop = await reviewGoal(instanceId, { reason: 'asked', uid: env.uid });
      const s = loop?.state;
      return { ok: !!s, instanceId, note: s?.next?.title ? `Next: ${clip(s.next.title, 80)}` : 'Reviewed', result: s ? `Trajectory: ${s.trajectory?.summary}. Bottleneck: ${s.bottleneck?.title}. Next: ${s.next?.title}.${loop.changes?.[0]?.status === 'new' && Date.now() - Date.parse(loop.changes[0].at) < 60_000 ? ` Changed the plan: ${loop.changes[0].title}.` : ''}` : 'The review didn’t finish.' };
    }
    case 'start_job': {
      const job = await startJob(inst, { title: t.title, task: t.task, source: 'indy', ops: env.ops });
      return { ok: true, instanceId, note: `Started: ${clip(job.title, 80)}`, result: `Started a background job "${job.title}". It keeps working in ${inst.name}; its progress shows on the app.` };
    }
    default:
      return { ok: false, note: `Unknown step (${tool}).` };
  }
}

// ── The loop ──────────────────────────────────────────────────────────────────

// A title for a step the model left untitled, from what it does.
const titleOf = (t) => ({
  run_command: `Run ${String(t.command || '').split(/\s/)[0]}`, run_agent: `Ask ${t.agent || 'an agent'}`, add_rows: `Add to ${t.list || 'a list'}`,
  edit_data: 'Update your data', edit_dashboard: 'Change the dashboard', edit_agent: `Update ${t.agent || 'an agent'}`, add_agent: `Add ${t.name || 'a worker'}`,
  set_goal: 'Set the goal', review_goal: 'Review the goal', start_job: `Start: ${t.title || 'a background job'}`, open: 'Open it', navigate: 'Go there', build_app: 'Build the app',
}[t.tool] || t.tool.replace(/_/g, ' '));
const cleanTasks = (list) => (Array.isArray(list) ? list : []).filter(t => t && typeof t.tool === 'string').slice(0, MAX_TASKS)
  .map(t => ({ ...t, title: clip(t.title || titleOf(t), 70) }));

/**
 * env: { uid, instanceId?, apps: [{ instanceId, name }], ops, client: bool,
 *        source, allowJobs, timezone?, where?, openOutput?, history? }
 * Returns { reply, tasks, touched: Set<instanceId> }.
 */
export async function planAndRun(env, task, onEvent = () => {}) {
  env = { agentWait: AGENT_WAIT.live, source: 'indy', allowJobs: true, ...env };
  const context = await contextFor(env);
  const history = (env.history || []).map(m => `${m.role === 'user' ? 'User' : 'You'}: ${clip(m.content, 600)}`).join('\n');
  const ask = `${context}\n\n${history ? `Conversation so far:\n${history}\n\n` : ''}What the user wants now: ${String(task).slice(0, 3000)}`;

  const first = await chat({ system: PLAN_SYSTEM(env.client), messages: [{ role: 'user', content: ask }], maxTokens: 3500, reasoning: 'low' });
  const plan = jsonOf(first.text);
  if (!plan) {
    throw Object.assign(new Error(first.error === 'rate_limited' ? 'The AI is at its limit right now. Try again in a minute.' : 'I couldn’t work out how to do that. Try saying it another way.'), { status: first.error === 'rate_limited' ? 503 : 502, expose: true });
  }
  if (plan.thinking) onEvent({ type: 'thinking', text: clip(plan.thinking, 400) });

  const all = [];          // every task, with its outcome
  const touched = new Set();
  let next = cleanTasks(plan.tasks);
  let reply = next.length ? '' : String(plan.reply || 'Done.');

  for (let round = 0; next.length && round < MAX_ROUNDS; round++) {
    const base = all.length;
    all.push(...next.map(t => ({ ...t, status: 'pending' })));
    onEvent({ type: 'plan', tasks: all.map(t => ({ title: t.title, status: t.status, note: t.note })) });
    for (let k = 0; k < next.length; k++) {
      const i = base + k, t = all[i];
      if (env.cancelled?.()) { t.status = 'failed'; t.note = 'Stopped'; onEvent({ type: 'task', i, status: 'failed', note: 'Stopped' }); continue; }
      t.status = 'running';
      onEvent({ type: 'task', i, status: 'running' });
      let r;
      try { r = await doTask(env, t); }
      catch (e) { r = { ok: false, blocked: e.status === 428, needsProfile: e.needsProfile || null, note: e.status && e.status < 500 || e.expose ? clip(e.message, 160) : 'That step hit a problem.' }; console.warn('[worker] step failed:', t.tool, e.message); }
      // Needs something only the user can give (who they are, a file): blocked on them, not failed.
      t.status = r.ok ? 'done' : r.blocked ? 'blocked' : 'failed';
      t.note = r.note; t.result = r.result || r.note; t.outputId = r.outputId || null;
      onEvent({ type: 'task', i, status: t.status, note: r.note, outputId: r.outputId || null, instanceId: r.instanceId || null, ...(r.needsProfile ? { needsProfile: r.needsProfile } : {}) });
      if (r.client) onEvent({ type: 'client', action: r.client });
      if (r.instanceId) {
        touched.add(r.instanceId);
        if (env.client && r.instanceId === env.instanceId && env.ops.instanceView) {
          const fresh = await getAppInstance(r.instanceId).catch(() => null);
          if (fresh) onEvent({ type: 'view', instanceId: r.instanceId, view: await env.ops.instanceView(env.ops.upgradeInstance(fresh)) });
        }
      }
    }
    if (env.cancelled?.()) { reply = 'Stopped.'; break; }
    // Check: done, or what's still missing.
    const done = all.map((t, i) => `${i + 1}. [${t.status}] ${t.title} (${t.tool}${t.app ? ` in ${t.app}` : ''})${t.expect ? `\n   expected: ${clip(t.expect, 200)}` : ''}\n   → ${clip(t.result, 1500)}`).join('\n');
    const chk = await chat({ system: CHECK_SYSTEM(env.client), messages: [{ role: 'user', content: `${ask}\n\nSteps so far:\n${done}${round === MAX_ROUNDS - 1 ? '\n\nThis is the last round: finish now (done: true).' : ''}` }], maxTokens: 2500, reasoning: 'low' });
    const c = jsonOf(chk.text);
    if (c?.thinking) onEvent({ type: 'thinking', text: clip(c.thinking, 300) });
    // VERIFY: each step that ran is checked against what it was meant to achieve.
    for (const v of Array.isArray(c?.verdicts) ? c.verdicts : []) {
      const i = Number(v?.step) - 1, t = all[i];
      if (!t || i < base || !['verified', 'failed', 'blocked'].includes(v.verdict)) continue;
      if (t.status === 'failed' && v.verdict === 'verified') continue;   // a step that errored can't be verified
      t.status = v.verdict; t.evidence = clip(v.evidence, 240);
      onEvent({ type: 'task', i, status: t.status, evidence: t.evidence });
    }
    next = c && !c.done && round < MAX_ROUNDS - 1 ? cleanTasks(c.tasks).slice(0, 4) : [];
    reply = c?.reply ? String(c.reply) : '';
  }
  if (!reply) {
    const ok = all.filter(t => t.status === 'done' || t.status === 'verified'), bad = all.filter(t => t.status === 'failed' || t.status === 'blocked');
    reply = [ok.length ? `Done: ${ok.map(t => t.note || t.title).join('; ')}.` : '', bad.length ? `Didn’t work: ${bad.map(t => `${t.title} (${t.note})`).join('; ')}.` : ''].filter(Boolean).join(' ') || 'Done.';
  }
  onEvent({ type: 'reply', text: clip(reply, 1200) });
  // What changed a goal app gets the goal re-read (skipped if it was just reviewed).
  for (const id of touched) scheduleReview(id, env.uid, 'worker');
  return { reply, tasks: all, touched };
}

// ── Background jobs ───────────────────────────────────────────────────────────

const live = new Map();   // jobId → job (authoritative while it runs)
const KEEP = 15;

const jobView = ({ cancel, ...j }) => j;

/** An app's jobs, newest first: the ones running (live) over what's stored. */
export function jobsOf(inst) {
  const stored = Array.isArray(inst.jobs) ? inst.jobs : [];
  const running = [...live.values()].filter(j => j.instanceId === inst.instanceId).map(jobView);
  const ids = new Set(running.map(j => j.id));
  // A job stored as running that isn't live was cut off by a restart.
  return [...running, ...stored.filter(j => !ids.has(j.id)).map(j => ['running', 'waiting'].includes(j.status) ? { ...j, status: 'failed', reply: 'Stopped when Noctus restarted. Run it again.' } : j)]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, KEEP);
}

async function saveJob(job) {
  for (let i = 0; i < 2; i++) {
    const inst = await getAppInstance(job.instanceId).catch(() => null);
    if (!inst) return;
    inst.jobs = [jobView(job), ...(inst.jobs || []).filter(j => j.id !== job.id)].slice(0, KEEP);
    try { await putAppInstance(inst); return; } catch (e) { console.warn('[worker] save job failed:', e.message); await sleep(500); }
  }
}

/** Start a background job in `inst`. Returns the job at once; it runs on. */
export async function startJob(inst, { title, task, source = 'job', ops }) {
  const text = String(task || '').trim().slice(0, 3000);
  if (!text) throw Object.assign(new Error('What should the job do?'), { status: 400 });
  // The same job asked for twice (a double click, the daily pass): the one already going.
  const same = [...live.values()].find(j => j.instanceId === inst.instanceId && j.title === clip(title || text, 80));
  if (same) return jobView(same);
  if ([...live.values()].filter(j => j.uid === inst.uid && j.status === 'running').length >= 3) {
    throw Object.assign(new Error('Three jobs are already running. Let one finish first.'), { status: 429, expose: true });
  }
  const allowance = await creditAllowance(inst.uid);
  if (!allowance.ok) throw Object.assign(new Error(allowance.error), { status: 402, requiresPayment: true, requiresCredits: true });
  const job = {
    id: uuidv4().slice(0, 8), instanceId: inst.instanceId, uid: inst.uid, title: clip(title || text, 80), task: text, source,
    status: 'running', thinking: [], steps: [], reply: '', createdAt: new Date().toISOString(), finishedAt: null,
  };
  live.set(job.id, job);
  await saveJob(job);
  const apps = (await listAppInstances(inst.uid).catch(() => [inst])).map(i => ({ instanceId: i.instanceId, name: i.name }));
  const env = { uid: inst.uid, instanceId: inst.instanceId, apps, ops, client: false, source: 'job', allowJobs: false,
    agentWait: AGENT_WAIT.job, timezone: inst.timezone, cancelled: () => job.cancelled };
  const onEvent = (e) => {
    if (e.type === 'thinking') job.thinking = [...job.thinking, e.text].slice(-6);
    else if (e.type === 'plan') job.steps = e.tasks.map((t, i) => ({ ...(job.steps[i] || {}), title: t.title, status: job.steps[i]?.status || t.status }));
    else if (e.type === 'task' && job.steps[e.i]) Object.assign(job.steps[e.i], { status: e.status, ...(e.note ? { note: e.note } : {}), ...(e.evidence ? { evidence: e.evidence } : {}), ...(e.outputId ? { outputId: e.outputId } : {}) });
    else if (e.type === 'reply') job.reply = e.text;
  };
  // Charged to the user like anything else they run (Backend/billing/meter.js).
  // When the AI is at its limit before any step ran, the job waits and tries again
  // (every 10 minutes, four times) instead of failing with an error.
  const run = (attempt) => withMeter({ uid: inst.uid, action: 'run', app: inst.instanceId }, async () => {
    let retry = false;
    try {
      job.status = 'running'; job.reply = '';
      await planAndRun(env, text, onEvent);
      const ok = job.steps.filter(s => ['done', 'verified'].includes(s.status)).length, bad = job.steps.filter(s => ['failed', 'blocked'].includes(s.status)).length;
      job.status = job.cancelled ? 'cancelled' : !bad ? 'done' : ok ? 'partial' : 'failed';
    } catch (e) {
      if (e.status === 503 && !job.steps.length && attempt < 4 && !job.cancelled) {
        retry = true;
        job.status = 'waiting';
        job.reply = `Waiting for the AI to be free. Trying again at ${new Date(Date.now() + 10 * 60_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: inst.timezone || undefined })}.`;
      } else {
        job.status = 'failed';
        job.reply = e.status === 503 ? 'The AI was unavailable for too long. Run it again later.' : e.expose || (e.status && e.status < 500) ? e.message : 'The job hit a problem. Try again.';
      }
      console.warn(`[worker] job ${retry ? 'waiting' : 'failed'}:`, e.message);
    } finally {
      if (!retry) { job.finishedAt = new Date().toISOString(); live.delete(job.id); }
      await flush(currentMeter()).catch(() => {});
      await saveJob(job);
      if (retry) setTimeout(() => run(attempt + 1).catch(err => console.error('[worker] job crashed:', err)), 10 * 60_000);
    }
  });
  run(1).catch(e => console.error('[worker] job crashed:', e));
  return jobView(job);
}

export function cancelJob(instanceId, jobId) {
  const job = live.get(jobId);
  if (!job || job.instanceId !== instanceId) return false;
  job.cancelled = true;
  return true;
}
