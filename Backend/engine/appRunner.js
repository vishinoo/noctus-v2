/**
 * The app runtime — what makes a Noctus 2 app more than a chat window.
 *
 *   runCommand   "/quiz FIN 312" → apply the command's effect on the app's
 *                data (if any), then run its agent through the workflow engine
 *                and keep the result as an output.
 *   runAgent     one agent run, from a command, a schedule, an upload or Indy.
 *                Returns immediately with a 'running' output; the engine
 *                finishes in the background and the output is updated in
 *                place (the UI polls it).
 *   onUpload     text is extracted into the app's shared knowledge, and any
 *                agent triggered by that upload kind runs on it.
 *
 * App agents are not user_agents rows. Each run hands the executor a
 * synthetic instance: id "app:<instance>:<agent>", the agent's own workflow,
 * the app's shared memory id (so every agent sees every upload), and an
 * `appRun` marker that skips the legacy per-instance bookkeeping.
 */
import { v4 as uuidv4 } from 'uuid';
import { google } from 'googleapis';
import { runAgentWorkflow } from './executor.js';
import { getAppInstance, putAppInstance, putAppOutput, listAppOutputs, bumpAppStat, listKnowledge } from '../data/appStore.js';
import { getUser } from '../data/store.js';
import { sendEmailAs, postToSlack, readCalendar } from './appActions.js';
import { connectedData } from './connectedData.js';
import { quotes, tickerField, technicalLines, MARKET_BOARD } from '../lib/market.js';
import { autofillRows } from '../autofill/index.js';
import { categoryFocus } from './categories.js';
import { getAllCredentials } from '../data/credentials.js';
import { runEmailNode, runSlackNode } from './integrations.js';
import { buildAgentWorkflow, syncAgentWorkflow, mainAiNode, formatInstructions, ALL_FORMATS } from '../data/apps/workflows.js';
import { chat } from '../lib/llm.js';
import { planCommand } from '../data/apps/dashboard.js';
import { editData } from './dataEditor.js';
import { needsUpgrade, upgradeInstructions, INSTRUCTIONS_VERSION, agentLists } from './agentBrief.js';
import { creditAllowance } from '../billing/gate.js';
import { ingestRows } from './ingest.js';
import { aboutUser, needsAboutYou } from './userMemory.js';
import { deriveTrades } from './tradeMath.js';

// Legacy: the pre-credits free-run allowance, still reported by GET /apps/usage.
export const FREE_RUNS_PER_MONTH = parseInt(process.env.APP_FREE_RUNS_PER_MONTH) || 50;

export const appMemoryId = (instanceId) => `app:${instanceId}`;
const agentRunId = (instanceId, agentKey) => `app:${instanceId}:${agentKey}`;

// ── Creating an instance from an app definition ──────────────────────────────

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

/**
 * A fresh, user-owned copy of an app. Built-ins bring their sample data
 * (flagged, and clearable); published apps bring structure only — never the
 * author's data.
 */
export function instanceFromApp(app, uid, overrides = {}) {
  const now = new Date().toISOString();
  const agents = (app.agents || []).map(a => ({
    enabled: true,
    ...clone(a),
    workflow: a.workflow?.nodes?.length ? clone(a.workflow) : buildAgentWorkflow(a, app),
  }));
  const hasSample = !!(app.builtin && app.sample && Object.keys(app.sample).length);
  const data = {};
  // Sample rows are marked so they never set off an automation (they aren't the user's).
  for (const key of Object.keys(app.collections || {})) data[key] = hasSample ? clone(app.sample[key] || []).map(r => ({ ...r, __sample: true })) : [];
  return ensureDataCommands({
    instanceId: uuidv4(),
    uid,
    appId: app.id,
    basedOn: { id: app.id, name: app.name, by: app.by },
    name: app.name,
    icon: app.icon, tint: app.tint, category: app.category, layout: app.layout || 'generic',
    tagline: app.tagline, readme: app.readme || '',
    integrations: clone(app.integrations || []),
    uploads: clone(app.uploads || []),
    commands: clone(app.commands || []),
    collections: clone(app.collections || {}),
    agents,
    ...(Array.isArray(app.dashboard) && app.dashboard.length ? { dashboard: clone(app.dashboard) } : {}),
    data,
    sampleData: hasSample,
    files: [],
    published: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

const slugOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const singularWords = (s) => String(s || '').trim().toLowerCase().replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');

/**
 * Every list the app keeps can be added to with one command (so "/" always
 * offers a form for it, with a dropdown or picker per field). Apps built or
 * published before this, and templates, get the ones they're missing.
 * Lists of tickers are skipped: they have the search box. Mutates `inst`.
 */
export function ensureDataCommands(inst) {
  inst.commands = inst.commands || [];
  for (const [key, col] of Object.entries(inst.collections || {})) {
    if (!col?.fields?.length || col.fields.some(f => /^(ticker|symbol)$/i.test(f))) continue;
    if (inst.commands.some(c => c.effect?.type === 'add' && c.effect.collection === key)) continue;
    if (inst.commands.length >= 14) break;
    const word = singularWords(col.label || key);
    let name = `/add-${slugOf(word).slice(0, 20) || key}`;
    while (inst.commands.some(c => c.name === name)) name += '2';
    const fields = col.fields.slice(0, 10);
    inst.commands.push({
      name, args: fields.map(f => `<${f}>`).join(' | '), description: `Add a ${word}`, example: name, output: 'Note', generated: true,
      effect: { type: 'add', collection: key, fields: Object.fromEntries(fields.map((f, n) => [f, `$${n + 1}`])) },
    });
  }
  return inst;
}

// ── Commands ──────────────────────────────────────────────────────────────────

/**
 * Split a command's arguments into the tokens effects can reference.
 *   $args       everything after the command
 *   $code       a leading code: "FIN 312", "#412", "SHOP", or the first word
 *   $codeUpper  the same, upper-cased (tickers)
 *   $rest       everything after the code
 *   $word       the first word of $rest;  $afterWord  what follows it
 *   $1 … $6     the parts of the arguments split on " | " (built apps' data
 *               commands: "/add Tempo run | 8 | Tue"). With no "|", $1 is
 *               everything.
 */
export function argTokens(args = '') {
  const s = String(args).trim();
  const course = s.match(/^([A-Za-z]{2,6}\s?\d{2,4}[A-Za-z]?)\b\s*(.*)$/);
  let code, rest;
  if (course) { code = course[1]; rest = course[2]; }
  else { const m = s.match(/^(\S+)\s*(.*)$/); code = m ? m[1] : ''; rest = m ? m[2] : ''; }
  const w = rest.match(/^(\S+)\s*(.*)$/);
  const parts = s.split('|').map(x => x.trim());
  const numbered = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => [String(n), parts[n - 1] ?? '']));
  return { args: s, code, codeUpper: code.toUpperCase(), rest, word: w ? w[1] : '', afterWord: w ? w[2] : '', ...numbered };
}

function fill(template, tok) {
  if (typeof template !== 'string') return template;
  return template.replace(/\$(codeUpper|afterWord|args|code|rest|word|10|[1-9])/g, (_, k) => tok[k] ?? '').trim();
}

export function parseCommand(inst, text) {
  const t = String(text || '').trim();
  if (!t.startsWith('/')) return null;
  const [name, ...rest] = t.split(/\s+/);
  const cmd = (inst.commands || []).find(c => c.name.toLowerCase() === name.toLowerCase());
  return cmd ? { cmd, args: rest.join(' ') } : { cmd: null, name, args: rest.join(' ') };
}

/** Apply a command's effect to the app's data. Returns a one-line note, or null. */
export function applyEffect(inst, cmd, args) {
  const e = cmd.effect;
  if (!e) return null;
  const tok = argTokens(args);
  const data = inst.data || (inst.data = {});
  const list = data[e.collection] || (data[e.collection] = []);
  const label = inst.collections?.[e.collection]?.label || e.collection;

  if (e.type === 'add') {
    const row = Object.fromEntries(Object.entries(e.fields || {}).map(([k, v]) => [k, fill(v, tok)]));
    const firstField = Object.keys(row)[0];
    if (!row[firstField]) return { error: `Say what to add, e.g. ${cmd.example}` };
    if (e.unique && list.some(r => String(r[e.unique]).toLowerCase() === String(row[e.unique]).toLowerCase())) {
      return { note: `${row[e.unique]} is already in ${label}.` };
    }
    list.push(row);
    return { note: `Added ${row[firstField]} to ${label}.` };
  }
  if (e.type === 'update' || e.type === 'remove') {
    const [[field, want]] = Object.entries(e.match || {});
    const value = String(fill(want, tok)).toLowerCase();
    const idx = list.findIndex(r => String(r[field] ?? '').toLowerCase() === value);
    if (idx < 0) return { note: `Couldn’t find ${fill(want, tok)} in ${label}.` };
    if (e.type === 'remove') { const [gone] = list.splice(idx, 1); return { note: `Removed ${gone[field]} from ${label}.` }; }
    for (const [k, v] of Object.entries(e.set || {})) list[idx][k] = fill(v, tok) || list[idx][k];
    return { note: `Updated ${list[idx][field]}.` };
  }
  return null;
}

// ── Allowance ─────────────────────────────────────────────────────────────────

/**
 * Whether this user may start a run: they need credits (Backend/billing).
 * `freeRun: true` tells the executor the app layer has done the check.
 */
export async function checkAllowance(uid) {
  return creditAllowance(uid);
}

// ── Running an agent ──────────────────────────────────────────────────────────

/**
 * A compact view of the app's data for the prompt — bounded so it never floods
 * it. `first` are the lists the agent works on (its #[List] references, what
 * it updates): they go first and fill the budget before the others, so a
 * busy app never crowds out the rows the agent is actually about. Whole rows
 * only; what doesn't fit is counted in "_more".
 */
function dataForPrompt(inst, first = []) {
  const all = Object.keys(inst.data || {});
  const keys = [...first.filter(k => all.includes(k)), ...all.filter(k => !first.includes(k))];
  const out = {}, more = {};
  let used = 20;
  for (const key of keys) {
    const rows = inst.data[key];
    if (!Array.isArray(rows)) { out[key] = rows; continue; }
    const keep = [];
    for (const r of rows.slice(0, first.includes(key) ? 200 : 40)) {
      const n = JSON.stringify(r).length + 1;
      if (used + n > 6000) break;
      keep.push(r); used += n;
    }
    out[key] = keep; used += key.length + 5;
    if (keep.length < rows.length) more[key] = rows.length - keep.length;
  }
  if (Object.keys(more).length) out._more = more;
  return JSON.stringify(out);
}

function titleFrom(text, fallback) {
  // A reply that is mostly a quiz or flashcards names itself inside the block.
  const blockTitle = String(text || '').match(/```\s*noctus-\w+\s*\n\s*\{[^]*?"title"\s*:\s*"([^"]{3,100})"/);
  const t = String(text || '').replace(/```[\s\S]*?```/g, '').replace(/^\s*(\*\*|__)\s*(#{1,3}\s+.*?)\s*\1\s*$/gm, '$2');
  if (!/^\s*#{1,3}\s+/m.test(t) && blockTitle) return blockTitle[1].trim();
  const h = t.match(/^\s*#{1,3}\s+(.+?)\s*$/m);
  // Models don't always open with a heading; a short first line is the title.
  const first = t.split('\n').map(l => l.trim()).find(Boolean) || '';
  const line = !h && first.length <= 100 && !/^[|>\-*\d]/.test(first) ? first : null;
  return (h ? h[1] : line || fallback).replace(/[*_`#]/g, '').trim().slice(0, 120);
}

/** The text an agent run produced: the last AI step's output. */
function resultText(result) {
  const steps = result?.steps || [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const o = steps[i].output;
    if (steps[i].status === 'success' && o?.text) return o.text;
  }
  return '';
}

/**
 * When an agent works on its own. Any number of these, each switchable:
 *   { id, type: 'schedule', cron, label, task, on }   on a timetable
 *   { id, type: 'data', when: { collection, field, op, value | otherField }, task, on }
 *                                                     the moment a row meets a condition
 *   { id, type: 'upload', uploads: [category keys], task, on }
 *                                                     when a file lands in those categories ([] = any)
 * Agents saved before automations existed keep working: their trigger and
 * schedule are read as automations here.
 */
export function automationsOf(agent) {
  if (Array.isArray(agent.automations)) return agent.automations;
  const t = agent.trigger || {};
  const out = [];
  if (t.type === 'upload') out.push({ id: 'up', type: 'upload', uploads: t.uploads || [], task: '', on: true });
  if (t.type === 'data' && t.when) out.push({ id: 'data', type: 'data', when: t.when, task: '', on: true });
  if (t.schedule?.cron) out.push({ id: 'sched', type: 'schedule', cron: t.schedule.cron, label: t.schedule.label || t.schedule.cron, task: t.schedule.task || '', on: !!t.schedule.on });
  return out;
}

/**
 * The output forms an agent may use. By default all of them: the agent picks
 * the best one for each request (workflows.js formatInstructions). An agent
 * limited by hand (formatMode 'custom') uses only the ones chosen.
 */
export function formatsOf(inst, agent) {
  if (agent.formatMode === 'custom' && Array.isArray(agent.formats)) return agent.formats;
  return ALL_FORMATS;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The files an agent may read: the categories it's set to read (or all), and
 * when the request names a record ("/quiz FIN 312"), that record's files plus
 * files that belong to no record. Pinned memory files are handled separately.
 */
export function filesFor(inst, agent, request = '') {
  const reads = Array.isArray(agent.reads) && agent.reads.length ? new Set(agent.reads) : null;
  const pinned = new Set(agent.memory || []);
  let files = (inst.files || []).filter(f => f.memoryKey && !pinned.has(f.id) && (!reads || reads.has(f.uploadKey)));
  const said = norm(request);
  const named = [...new Set(files.map(f => f.ref).filter(Boolean))].filter(r => norm(r).length > 1 && said.includes(norm(r)));
  if (named.length) files = files.filter(f => !f.ref || named.includes(f.ref));
  return files;
}

/** An agent's pinned memory files (at most two), read in full on every run. */
export function memoryFilesOf(inst, agent) {
  // Pinned files (up to 2) and the files its brief names (/[…], up to 4).
  const ids = [...new Set([...(agent.memory || []).slice(0, 2), ...(agent.refs || []).slice(0, 4)])];
  return ids.map(id => (inst.files || []).find(f => f.id === id && f.memoryKey)).filter(Boolean);
}

function scopedKnowledge(inst, agent, knowledge, request) {
  const ids = new Set(filesFor(inst, agent, request).map(f => f.id));
  return knowledge.filter(m => !String(m.key).startsWith('__file__:') || ids.has(String(m.key).split(':')[1]));
}

/** Collections this agent may add rows to, as the model should see them. */
function writableCollections(inst, agent) {
  return (agent.writes || []).filter(k => inst.collections?.[k]).map(k => ({ key: k, ...inst.collections[k] }));
}

const DATA_FENCE = 'noctus-data';
function writesInstruction(cols) {
  if (!cols.length) return '';
  return `

Updating the app's data:
When your work produces records for the app's dashboard, add them after your write-up in ONE fenced block marked ${DATA_FENCE}, containing a JSON object:
\`\`\`${DATA_FENCE}
{ ${cols.map(c => `"${c.key}": [ { ${c.fields.map(f => `"${f}": ...`).join(', ')} } ]`).join(', ')} }
\`\`\`
Only include rows you are confident about, taken from the request, the files or your research. Use plain values (numbers as numbers). The block is read by the app and removed from what the user sees, so don't mention it.
When your result is a NEW version of something the app already holds (a new or changed plan, schedule or list that supersedes the old one), put every row of the new version in the block and add "replace": ["<collection key>"] so the old rows are removed and the dashboard shows exactly your new version. Otherwise rows are added or updated by their first field.`;
}

function runnableAgent(inst, agent, freeRun, sharedMemory = [], request = '') {
  // Graphs nobody edited by hand are rebuilt from the spec each run, so
  // improvements to how agents are built reach apps already installed.
  let workflow = agent.customWorkflow && agent.workflow?.nodes?.length ? agent.workflow : buildAgentWorkflow(agent, inst);
  let extra = writesInstruction(writableCollections(inst, agent)) + formatInstructions(formatsOf(inst, agent));
  if (memoryFilesOf(inst, agent).length) extra += '\n\n"agentMemory" in the context holds reference files pinned to you. Treat them as your standing brief and follow them.';
  if ((agent.facts || []).some(f => f.value)) extra += '\n\n"remembers" in the context holds facts you must always get right (addresses, names, times). Use them exactly.';
  if (agentLists(inst, agent).length) extra += '\n\n"yourLists" names the app\'s lists you work on (a brief that says #[Stocks] means that list) and where their rows are in "appData". Those rows are the list as it is right now, including anything the user just added: work from them, never from an older copy or a guess. A list with 0 rows is empty so far; say so in one line and still do the rest of the job.';
  // An agent that fills a schedule list (dates and times) writes its whole plan there, replacing the old one,
  // so the dashboard always shows the plan it just made.
  const schedules = writableCollections(inst, agent).filter(c => c.fields.some(f => /date|day/i.test(f)) && c.fields.some(f => /time|start|hour/i.test(f)));
  if (schedules.length) extra += `\n\nYour calendar events ARE the plan: the app turns them into the rows of ${schedules.map(c => `"${c.key}"`).join(' / ')} (replacing the old plan) by itself, so don't repeat the sessions in the data block. Title each event with what it covers (e.g. "Ch 4 · practice questions") and put the material, method and "done" in its notes. The rows already there are the OLD plan: rebuild from what's actually left to do and from now, don't copy them.`;
  // What happens once the user sends: applied by the app from the email's "updates", so it happens only if it's really sent.
  if (agent.after) extra += `\n\nAfter you act: ${agent.after}. The app does this from each email's "updates" at the moment it is sent, so put those changes there (one entry per row) and do NOT make them in the data block now. In the data block, record only what you prepared (e.g. the order with status Draft).`;
  if (extra) {
    workflow = JSON.parse(JSON.stringify(workflow));
    const ai = mainAiNode(workflow);
    // Structured blocks (a quiz, a week of events) are long: give them room so they aren't cut off.
    if (ai) ai.config = { ...(ai.config || {}), script: `${ai.config?.script || ''}${extra}`, ...(formatsOf(inst, agent).length ? { maxTokens: Math.max(Number(ai.config?.maxTokens) || 0, 7000) } : {}) };
  }
  return {
    instanceId: agentRunId(inst.instanceId, agent.key),
    uid: inst.uid,
    title: `${inst.name} · ${agent.name}`,
    agentId: `app:${inst.appId}:${agent.key}`,
    workflow,
    sharedMemory: scopedKnowledge(inst, agent, sharedMemory, request),
    appRun: { freeRun: !!freeRun },
  };
}

/**
 * Pull the data block out of an agent's reply. Returns { body, rows } where
 * rows is { collection: [row…] } for the collections the agent may write.
 */
export function extractDataBlock(text, inst, agent) {
  const re = new RegExp('```\\s*' + DATA_FENCE + '\\s*\\n([\\s\\S]*?)```', 'i');
  const m = String(text || '').match(re);
  if (!m) {
    // A reply cut off inside the block: drop the unfinished block.
    const cut = String(text || '').search(new RegExp('```\\s*' + DATA_FENCE, 'i'));
    return { body: cut >= 0 ? String(text).slice(0, cut).trim() : text, rows: null };
  }
  const body = String(text).replace(re, '').replace(/\n{3,}/g, '\n\n').trim();
  let parsed = null;
  try { parsed = JSON.parse(m[1]); } catch { return { body, rows: null }; }
  const rows = {};
  for (const c of writableCollections(inst, agent)) {
    const list = Array.isArray(parsed?.[c.key]) ? parsed[c.key] : [];
    const clean = list.slice(0, 50).filter(r => r && typeof r === 'object').map(r => Object.fromEntries(c.fields.map(f => {
      const v = r[f];
      return [f, typeof v === 'number' ? v : v === undefined || v === null ? '' : String(v).slice(0, 300)];
    }))).filter(r => String(r[c.fields[0]] ?? '').trim());
    if (clean.length) rows[c.key] = clean;
  }
  // "replace": the new version of a plan or list supersedes the old rows.
  const replace = (Array.isArray(parsed?.replace) ? parsed.replace : []).filter(k => rows[k]);
  if (replace.length) rows.__replace = replace;
  return { body, rows: Object.keys(rows).length ? rows : null };
}

/** Merge rows an agent produced into the live instance: same first field → update, else add. */
async function applyAgentRows(instanceId, rows) {
  const inst = await getAppInstance(instanceId);
  if (!inst) return null;
  // Never wipe anything here: the user may be working with the example rows
  // (and a watch that fired on them needs them). Only an upload replaces them.
  const notes = [];
  const replace = new Set(rows.__replace || []);
  for (const [key, list] of Object.entries(rows)) {
    const col = inst.collections?.[key];
    if (!col || !Array.isArray(list)) continue;
    const id = col.fields[0];
    // A new version of the plan replaces the old one outright.
    if (replace.has(key)) {
      const before = (inst.data[key] || []).length;
      inst.data[key] = list.slice(0, 500);
      notes.push(`${col.label}: replaced with the new version (${list.length} rows${before ? `, was ${before}` : ''})`);
      continue;
    }
    const existing = inst.data[key] || (inst.data[key] = []);
    let added = 0, updated = 0;
    for (const r of list) {
      const hit = existing.find(x => String(x[id] ?? '').toLowerCase() === String(r[id]).toLowerCase());
      if (hit) { for (const [f, v] of Object.entries(r)) if (v !== '') hit[f] = v; updated++; }
      else { existing.push(r); added++; }
    }
    inst.data[key] = existing.slice(-500);
    notes.push(`${col.label}: ${[added && `${added} added`, updated && `${updated} updated`].filter(Boolean).join(', ')}`);
  }
  // Trade numbers (R:R, size, % of NAV) are recomputed in code, never trusted to a model (engine/tradeMath.js).
  for (const key of Object.keys(rows)) if (inst.collections?.[key]) deriveTrades(inst, key, inst.data[key]);
  const saved = await putAppInstance(inst);
  await checkWatches(saved);
  return notes.join(' · ');
}

/**
 * Start an agent run. Resolves once the output row exists (status 'running');
 * the run itself continues in the background. `source` is one of
 * command | schedule | upload | indy | run.
 */
/**
 * The rows a batch command runs for ("/launch <campaign>": every contact in
 * that campaign who hasn't been emailed yet). `each` is the command's
 * { collection, match?: { field: "$args" | value }, unless?: { field: [values] },
 * when?: { field, op, value | otherField }, due?: { field, days } } — `due` keeps
 * rows whose date field is at least `days` ago (a follow-up 3 days after the
 * last email). Returns { collection, label, rows, total }.
 */
export const EACH_MAX = 100;
/** "Maya Eshwaran" and "Maya Eashwaran": the same person, a letter or two apart in each word. */
function sameName(a, b) {
  const wa = String(a || '').toLowerCase().split(/\s+/).filter(Boolean), wb = String(b || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!wa.length || wa.length !== wb.length) return false;
  const dist = (x, y) => {
    const d = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array(y.length).fill(0)]);
    for (let j = 1; j <= y.length; j++) d[0][j] = j;
    for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    return d[x.length][y.length];
  };
  return wa.every((w, i) => dist(w, wb[i]) <= (w.length > 5 ? 2 : 1));
}

export function eachRows(inst, each, args = '') {
  const col = inst.collections?.[each?.collection];
  if (!col) return null;
  const norm = (v) => String(v ?? '').trim().toLowerCase();
  const parts = String(args || '').split('|').map(s => s.trim());
  const fill = (v) => typeof v === 'string' ? v.replace(/\$args/g, String(args || '').trim()).replace(/\$(\d)/g, (m, n) => parts[n - 1] || '') : v;
  const rows = (inst.data?.[each.collection] || []).filter(row => {
    for (const [f, v] of Object.entries(each.match || {})) {
      const want = norm(fill(v));
      if (want && norm(row[f]) !== want) return false;   // no argument given: no filter
    }
    for (const [f, skip] of Object.entries(each.unless || {})) {
      // A list's first status is where new rows start ("To Contact"): skipping it would skip everything.
      const start = norm(col.options?.[f]?.[0]);
      if ((Array.isArray(skip) ? skip : [skip]).map(norm).filter(v => v !== start).includes(norm(row[f]))) return false;
    }
    if (each.due?.field) {
      const at = Date.parse(String(row[each.due.field] || '').slice(0, 10));
      if (Number.isNaN(at) || dayNum(todayIn(inst)) - Math.floor(at / 86400000) < (Number(each.due.days) || 0)) return false;
    }
    return each.when ? rowMatches(row, each.when) : true;
  });
  // Named one row instead ("/draft Maya Eshwaran", "/draft Stripe"): do it for that one,
  // even if it's marked done, since naming it is asking for it.
  const named = norm(parts[0]);
  if (!rows.length && named) {
    const all = inst.data?.[each.collection] || [];
    const first = col.fields[0];
    const exact = all.filter(r => Object.values(r).some(v => norm(v) === named));
    const loose = exact.length ? exact
      : all.filter(r => norm(r[first]) && (norm(r[first]).includes(named) || named.includes(norm(r[first])) || sameName(r[first], named)));
    return { collection: each.collection, label: col.label, rows: loose.slice(0, EACH_MAX), total: loose.length };
  }
  return { collection: each.collection, label: col.label, rows: rows.slice(0, EACH_MAX), total: rows.length };
}

// Rows per model call in a batch: small enough that every result gets real
// attention (and fits a free-tier token budget), big enough to move quickly.
const EACH_CHUNK = 5;

/**
 * Run an agent once per batch of rows and gather the results into one
 * output, which fills in as it goes (emails appear as they're written).
 */
async function runForEach(inst, agent, allowance, knowledge, reqText, payload, each, output) {
  const texts = [];
  let last = null;
  for (let i = 0; i < each.rows.length; i += EACH_CHUNK) {
    const part = each.rows.slice(i, i + EACH_CHUNK);
    const p = {
      ...payload,
      request: `${payload.request}\n\nThis is a batch: do the job for EACH of the ${part.length} rows of ${each.label} in "batchRows" (${i + 1}-${i + part.length} of ${each.rows.length}). One complete result per row, in the same order, each personalised from that row's own details (its fields, notes, anything in the app or on the web about them). Never a generic or templated one, never skip a row, and no intro or summary around them.`,
      batchRows: JSON.stringify(part),
    };
    last = await runAgentWorkflow(runnableAgent(inst, agent, allowance.freeRun, knowledge, reqText), p).catch(err => ({ success: false, error: err.message, steps: [] }));
    const t = resultText(last);
    if (t) texts.push(t);
    await putAppOutput({ ...output, body: texts.join('\n\n'), progress: { done: Math.min(i + EACH_CHUNK, each.rows.length), total: each.rows.length, label: each.label } }).catch(() => {});
  }
  const model = [...(last?.steps || [])].reverse().find(s => s.output?.model)?.output.model;
  const note = each.total > each.rows.length ? `\n\n_${each.rows.length} of ${each.total} done in this run (the most one run does). Run it again for the rest._` : '';
  return texts.length
    ? { success: true, steps: [...(last?.steps || []).filter(s => s.status !== 'success' || !s.output?.text), { label: `${each.rows.length} ${each.label}`, status: 'success', output: { text: texts.join('\n\n') + note, model } }] }
    : { success: false, error: last?.error || 'The agent didn’t produce anything.', steps: last?.steps || [] };
}

export async function runAgent(inst, agentKey, { request, command = null, args = '', source = 'run', outputType, file = null, focus = null, meta = null, each = null } = {}) {
  const agent = (inst.agents || []).find(a => a.key === agentKey);
  if (!agent) throw Object.assign(new Error('That agent isn’t in this app.'), { status: 404 });
  if (agent.enabled === false) {
    throw Object.assign(new Error(`${agent.name} is turned off. Turn it on in Settings to run it.`), { status: 409 });
  }
  const allowance = await checkAllowance(inst.uid);
  if (!allowance.ok) throw Object.assign(new Error(allowance.error), { status: 402, requiresPayment: true });
  // Writing as them (outreach, applications) needs to know who they are: ask first, never a generic email.
  const missing = await needsAboutYou(inst.uid, agent).catch(() => []);
  if (missing.length) {
    throw Object.assign(new Error(`${agent.name} writes as you, so it needs to know about you first: ${missing.map(m => m.ask.toLowerCase()).join(', ')}.`), { status: 428, expose: true, needsProfile: missing });
  }

  const now = new Date().toISOString();
  const output = {
    outputId: uuidv4(),
    instanceId: inst.instanceId,
    uid: inst.uid,
    agentKey: agent.key,
    agentName: agent.name,
    type: outputType || 'Output',
    title: command ? `${command}${args ? ' ' + args : ''}` : request?.slice(0, 80) || agent.name,
    body: '',
    command, args, source,
    status: 'running',
    createdAt: now,
    ...(meta || {}),
  };
  await putAppOutput(output);

  // Background — the caller has what it needs (the output id) already.
  (async () => {
    // Formula-style instructions (from before the builder wrote expert method) are
    // rewritten once, at expert level, before the run, and kept for next time.
    if (needsUpgrade(agent)) {
      const better = await upgradeInstructions(inst, agent).catch(() => null);
      const fresh = better && await getAppInstance(inst.instanceId).catch(() => null);
      const a = fresh?.agents.find(x => x.key === agent.key);
      if (a) {
        Object.assign(a, { instructions: better, expertV: INSTRUCTIONS_VERSION });
        a.workflow = syncAgentWorkflow(a, fresh).workflow;
        await putAppInstance(fresh).catch(() => {});
        Object.assign(agent, { instructions: better, expertV: INSTRUCTIONS_VERSION, workflow: a.workflow });
      }
    }
    const payload = {
      request: request || (command ? `${command} ${args}`.trim() : `Run ${agent.name}`),
      command, args,
      app: inst.name,
      today: new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: inst.timezone || 'UTC' }),
      todayIso: new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' }),
      // The time right now where the user is: plans start from here, never in the past.
      now: new Date().toLocaleString('en-US', { timeZone: inst.timezone || 'UTC', weekday: 'long', hour: 'numeric', minute: '2-digit' }),
      nowTime24: new Date().toLocaleTimeString('en-GB', { timeZone: inst.timezone || 'UTC', hour: '2-digit', minute: '2-digit' }),
      uploadCategories: (inst.uploads || []).map(u => `${u.key}: ${u.label}`).join('; '),
      // What the app can do next, for proposed next steps the user approves with one click.
      appCommands: (inst.commands || []).filter(c => !c.hidden).map(c => `${c.name}${c.args ? ' ' + c.args : ''}: ${c.description}${c.each ? ' (does it for every matching row)' : ''}`).join('\n'),
      appData: dataForPrompt(inst, agentLists(inst, agent)),
      // The lists this agent works on, by the names its brief uses, with their size right now.
      ...(agentLists(inst, agent).length ? { yourLists: agentLists(inst, agent).map(k => `${inst.collections[k].label} = appData.${k} (${(inst.data?.[k] || []).length} rows now)`).join('; ') } : {}),
      ...(file ? { file: file.name, fileKind: file.uploadLabel, ...(file.ref ? { fileBelongsTo: file.ref } : {}) } : {}),
      ...(goalView(inst) ? { goal: goalLine(goalView(inst)) } : {}),
      // Who they are, across every app (engine/userMemory.js): write as them, from their real background.
      ...(await aboutUser(inst.uid).then(t => (t ? { aboutUser: `The person you work for. These are the ONLY facts you know about them:\n${t}\nNever claim any skill, project, experience, company or achievement of theirs that isn't listed here, not even a plausible one. Where a message would be stronger with more about them, keep it short and true, and ask them (an upload block for their resume) for the rest.` } : {})).catch(() => ({}))),
      // Facts this agent always gets right (its memory: a supplier's email, a cut-off time).
      ...((agent.facts || []).some(f => f.value) ? { remembers: agent.facts.filter(f => f.value).map(f => `${f.label}: ${f.value}`).join('\n') } : {}),
      ...(focus ? { focus: `Work only on ${focus.label}${focus.description ? ` (${focus.description})` : ''}${focus.subcategories.length ? `, including ${focus.subcategories.join(', ')}` : ''}. Its data: ${JSON.stringify(focus.rows).slice(0, 5000)}` } : {}),
    };
    // Finance apps: live quotes for every ticker in the app's data.
    const symbols = Object.entries(inst.collections || {}).flatMap(([k, c]) => { const tf = tickerField(c); return tf ? (inst.data?.[k] || []).map(r => r[tf]) : []; });
    if (symbols.length) {
      const q = await quotes(symbols).catch(() => ({}));
      if (Object.keys(q).length) payload.liveQuotes = Object.values(q).map(x => `${x.symbol} ${x.name}: ${x.price} ${x.currency}, day ${x.dayPct}%, 5-day ${x.weekPct}%, 52w ${x.low52}-${x.high52}`).join('\n');
      // The technical picture of each, computed from a year of daily candles (lib/market.js):
      // agents reason over real numbers instead of describing charts they can't see.
      const tech = await technicalLines(symbols, { max: 25 }).catch(() => []);
      if (tech.length) payload.technicals = `Computed from daily data just now (use these numbers, never invent levels):\n${tech.join('\n')}`;
    }
    // Agents that read the market as a whole (macro, regime, risk, a trading desk) get the tape.
    if (symbols.length && /macro|regime|market|strateg|risk|portfolio|trad|quant|hedge|desk/i.test(`${agent.name} ${agent.role}`)) {
      const board = await technicalLines(MARKET_BOARD, { max: 25 }).catch(() => []);
      if (board.length) payload.marketBoard = `The market right now (indexes, rates via TLT/IEF, credit via HYG, volatility, dollar via UUP, commodities, sector ETFs):\n${board.join('\n')}`;
    }
    // What's already on their calendar (classes, work, meetings), when Google is connected:
    // plans go around it instead of on top of it.
    const tz = inst.timezone || 'UTC';
    const cal = await readCalendar(inst.uid, { days: 14, timeZone: tz }).catch(() => null);
    if (cal?.length) {
      const when = (iso, allDay) => allDay ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
        : new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz });
      payload.yourCalendar = `Already booked in the next 14 days (plan around these, never on top of them):\n${cal.slice(0, 60).map(e => `${when(e.start, e.allDay)}${e.allDay ? ' (all day)' : `–${new Date(e.end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })}`} ${e.title}`).join('\n')}`;
    }
    // The business's live numbers from its connected accounts (Shopify, Stripe, QuickBooks).
    const business = await connectedData(inst).catch(() => '');
    if (business) payload.connectedData = `Live from the connected accounts (real figures: work from these, cite them):\n${business}`;
    const reqText = `${payload.request} ${args || ''}`;
    payload.files = filesFor(inst, agent, reqText).slice(0, 30).map(f => `${f.name} (${f.uploadLabel}${f.ref ? ` · ${f.ref}` : ''})`).join('; ') || 'none uploaded';
    let result;
    try {
      const knowledge = await listKnowledge(inst, appMemoryId(inst.instanceId)).catch(() => []);
      // Pinned memory rides in the payload in full, ahead of everything else.
      const pinned = memoryFilesOf(inst, agent);
      if (pinned.length) {
        payload.agentMemory = pinned.map(f => {
          const text = knowledge.find(m => m.key === f.memoryKey)?.value || '';
          return `=== ${f.name} ===\n${String(text).slice(0, 14000)}`;
        }).join('\n\n');
      }
      // A batch command runs once per group of rows ("/launch" → every contact in the campaign).
      result = each?.rows?.length
        ? await runForEach(inst, agent, allowance, knowledge, reqText, payload, each, output)
        : await runAgentWorkflow(runnableAgent(inst, agent, allowance.freeRun, knowledge, reqText), payload);
    } catch (err) {
      result = { success: false, error: err.message, steps: [] };
    }
    await finishOutput(output, result, agent, inst);
  })().catch(err => console.error('[appRunner] background run failed:', err));

  return output;
}

/**
 * Page and slide ranges an agent couldn't have read ("pages 71‑110", "slides
 * 11‑20") when the app has no readable files: they'd be made up, so they
 * become "whole chapter" / "all slides" instead of misleading the user.
 */
export function scrubInventedRanges(text, inst) {
  if ((inst.files || []).some(f => f.hasText)) return text;
  const dash = '[-‐‑–—]';
  return String(text || '')
    .replace(new RegExp(`\\b(?:PDF\\s+)?(?:pages?|pp\\.?)\\s*\\d+\\s*${dash}\\s*\\d+`, 'gi'), 'whole chapter')
    .replace(new RegExp(`\\bslides?\\s*\\d+\\s*${dash}\\s*\\d+`, 'gi'), 'all slides');
}

async function finishOutput(output, result, agent, inst) {
  const { body: withMemory, rows: blockRows } = extractDataBlock(scrubInventedRanges(resultText(result), inst), inst, agent);
  let rows = eventsIntoSchedule(withMemory, inst, agent, blockRows);
  const { body: text, learned } = extractRemember(withMemory);
  if (learned) await rememberFacts(inst.instanceId, agent.key, learned).catch(err => console.warn('[appRunner] remember failed:', err.message));
  const done = { ...output, finishedAt: new Date().toISOString(), steps: (result.steps || []).map(s => ({ label: s.label, status: s.status, reason: s.reason, error: s.error })) };
  if (result.awaitingApproval) {
    done.status = 'waiting';
    done.approvalId = result.approvalId;
    done.body = 'This run is waiting for your approval before it continues.';
  } else if (text) {
    done.status = 'done';
    done.body = text;
    done.title = titleFrom(text, output.title);
    done.model = [...(result.steps || [])].reverse().find(s => s.output?.model)?.output.model || null;
  } else {
    done.status = 'failed';
    done.error = result.error || result.steps?.find(s => s.status === 'error')?.error || 'The agent didn’t produce anything.';
    done.body = '';
  }
  if (done.status === 'done') {
    done.summary = summaryFrom(text);
    // Records in a result without a data block still land in the lists (engine/ingest.js).
    if (!rows) rows = await ingestRows(inst, agent, text).catch(() => null);
    if (rows) done.dataNote = await applyAgentRows(inst.instanceId, rows).catch(err => { console.warn('[appRunner] data update failed:', err.message); return null; });
  }
  await putAppOutput(done);
  if (done.status === 'done' && agent.autoSend) await autoAct(inst, done).catch(err => console.warn('[appRunner] auto-send skipped:', err.message));
  if (done.status === 'done') {
    await bumpAppStat(inst.appId, 'runs', 1, inst.uid).catch(() => {});
    const d = deliveryOf(agent);
    if (d && (d.when === 'always' || output.source === 'schedule')) {
      await deliver(inst, done, d.to).catch(err => console.warn(`[appRunner] ${d.to} delivery skipped:`, err.message));
    }
    // Pipelines: the next agent picks up from this one by itself (scan → tickets → risk).
    await runChain(inst, agent, done).catch(err => console.warn('[appRunner] chain skipped:', err.message));
  }
  return done;
}

const CHAIN_MAX = 4;   // steps after the first: a pipeline, never a loop

/**
 * An agent's "then": [{ agent, when: 'always' | 'rows', request }] starts the
 * next agents once this one finishes, with its result as their starting point.
 * "rows" only when this run actually put rows in the app (no tickets without
 * signals). An agent already in this chain never runs again in it.
 */
async function runChain(inst, agent, done) {
  const links = Array.isArray(agent.then) ? agent.then : [];
  const depth = Number(done.chainDepth) || 0;
  if (!links.length || depth >= CHAIN_MAX) return;
  const seen = new Set([...(done.chainSeen || []), agent.key]);
  const fresh = await getAppInstance(inst.instanceId);
  if (!fresh) return;
  for (const link of links) {
    const next = (fresh.agents || []).find(a => a.key === link.agent && a.enabled !== false);
    if (!next || seen.has(next.key)) continue;
    if (link.when === 'rows' && !done.dataNote) continue;
    const request = `${link.request || `Pick up from ${agent.name}'s result and do your part`}.\n\n${agent.name} just finished "${done.title}"${done.dataNote ? ` (${done.dataNote})` : ''}:\n${String(done.summary || done.body || '').slice(0, 1500)}`;
    runAgent(fresh, next.key, { request, source: 'chain', outputType: next.name, meta: { chainDepth: depth + 1, chainSeen: [...seen], chainFrom: done.outputId } })
      .catch(async err => {
        console.warn(`[appRunner] chain to ${next.name} skipped:`, err.message);
        // A pipeline that stopped because it needs the user (who they are, credits) says so where they look.
        if (err.status === 428 || err.status === 402) {
          await putAppOutput({ outputId: uuidv4(), instanceId: fresh.instanceId, uid: fresh.uid, agentKey: next.key, agentName: next.name, type: next.name,
            title: `${next.name} is waiting on you`, body: '', error: err.message, status: 'failed', source: 'chain', createdAt: new Date().toISOString(), finishedAt: new Date().toISOString() }).catch(() => {});
        }
      });
  }
}

/**
 * A plan's calendar events become the rows of the schedule list the agent
 * keeps (dates and times), replacing the old plan, so the dashboard shows the
 * plan the agent just made without it writing the sessions twice. Fields are
 * matched by name: date, start/time, end, minutes, a title-ish text field, a
 * notes-ish one, and a field that names a record in another list (the chapter
 * or course an event mentions). Plain breaks are left out.
 */
export function eventsIntoSchedule(body, inst, agent, rows) {
  const cols = writableCollections(inst, agent).filter(c => c.fields.some(f => /date|day/i.test(f)) && c.fields.some(f => /time|start|hour/i.test(f)));
  if (!cols.length) return rows;
  // A reply cut off inside its calendar block still has complete sessions in it: use those.
  const whole = actionBlocks(body, 'events').flatMap(b => Array.isArray(b?.events) ? b.events : []);
  const open = !whole.length && String(body || '').match(/```\s*noctus-events\s*\n([\s\S]*)$/);
  const partial = open ? [...open[1].matchAll(/\{[^{}]*"date"[^{}]*\}/g)].map(m => { try { return JSON.parse(m[0]); } catch { return null; } }).filter(Boolean) : [];
  const events = (whole.length ? whole : partial.length >= 3 ? partial : [])
    .filter(e => e?.date && !/^\s*(micro[\s\-‐‑–—]?)?break\b|^\s*(meal|lunch|dinner|rest)\b|^\s*end of\b/i.test(String(e.title || '')));
  if (!events.length) return rows;
  const out = { ...(rows || {}) };
  for (const c of cols) {
    if (out[c.key]?.length) continue;   // the agent wrote this list itself
    const f = (re, not = []) => c.fields.find(x => re.test(x) && !not.includes(x));
    const dateF = f(/date|day/), startF = f(/start/) || f(/time|hour/, [dateF]), endF = f(/end/), minF = f(/minutes|duration|length|mins/);
    const idF = /(^|_)(id|num|no)$/i.test(c.fields[0]) ? c.fields[0] : null;
    const refF = c.fields.find(x => x !== idF && (c.refs?.[x] || (/_id$|course|chapter|class|subject|project/i.test(x) && x !== c.fields[0])));
    const refCol = refF && (inst.collections?.[c.refs?.[refF]] ? c.refs[refF] : Object.keys(inst.collections || {}).find(k => k !== c.key && (refF.startsWith(k.replace(/s$/, '')) || k.startsWith(refF.replace(/_id$/, '')))));
    const refVals = refCol ? (inst.data?.[refCol] || []).map(r => String(r[inst.collections[refCol].fields[0]] ?? '')).filter(Boolean) : [];
    const used = [idF, dateF, startF, endF, minF, refF];
    const titleF = f(/title|name|task|focus|session|activity|topic|what/, used) || c.fields.find(x => !used.includes(x) && (c.types?.[x] || 'text') === 'text');
    const notesF = f(/notes?|method|details?|description|how|plan/, [...used, titleF]);
    const hhmm = (t, add = 0) => { const m = String(t || '').match(/(\d{1,2}):(\d{2})/); if (!m) return ''; const x = (+m[1] * 60 + +m[2] + add) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
    out[c.key] = events.slice(0, 200).map((e, n) => {
      const r = Object.fromEntries(c.fields.map(x => [x, '']));
      if (idF) r[idF] = `S${n + 1}`;
      if (dateF) r[dateF] = e.date;
      if (startF) r[startF] = hhmm(e.time);
      if (endF && e.time && Number(e.minutes)) r[endF] = hhmm(e.time, Number(e.minutes));
      if (minF) r[minF] = Number(e.minutes) || '';
      if (titleF) r[titleF] = String(e.title || '').slice(0, 200);
      if (notesF) r[notesF] = String(e.notes || '').slice(0, 300);
      if (refF && refVals.length) {
        const text = `${e.title} ${e.notes || ''}`;
        const hit = refVals.find(v => new RegExp(`(^|[^A-Za-z0-9])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9]|$)`, 'i').test(text) || new RegExp(`\\b(ch(apter)?\\.?\\s*)${v.replace(/^\D+/, '')}\\b`, 'i').test(text));
        if (hit) r[refF] = hit;
      }
      return r;
    });
    out.__replace = [...new Set([...(out.__replace || []), c.key])];
  }
  return Object.keys(out).filter(k => k !== '__replace').length ? out : rows;
}

/** Pull ```noctus-remember {"Label": "value"}``` blocks out of a reply: { body, learned }. */
export function extractRemember(text) {
  const re = /```\s*noctus-remember\s*\n([\s\S]*?)```/gi;
  const learned = {};
  for (const m of String(text || '').matchAll(re)) {
    try { const o = JSON.parse(m[1]); if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) if (String(k).trim() && v !== null && v !== undefined) learned[String(k).trim().slice(0, 60)] = String(v).slice(0, 500); } catch { /* skip a bad block */ }
  }
  return { body: String(text || '').replace(re, '').replace(/\n{3,}/g, '\n\n').trim(), learned: Object.keys(learned).length ? learned : null };
}

/** Save facts an agent learned into its memory (by label; up to 12). */
async function rememberFacts(instanceId, agentKey, learned) {
  const inst = await getAppInstance(instanceId);
  const a = inst?.agents.find(x => x.key === agentKey);
  if (!a) return;
  const flatL = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  const facts = (a.facts || []).map(f => ({ ...f }));
  for (const [label, value] of Object.entries(learned)) {
    const hit = facts.find(f => flatL(f.label) === flatL(label));
    if (hit) hit.value = value; else facts.push({ label, value, learned: true });
  }
  a.facts = facts.slice(0, 12);
  a.workflow = a.customWorkflow ? a.workflow : buildAgentWorkflow(a, inst);
  await putAppInstance(inst);
}

// ── Keeping the app in step when an agent acts ────────────────────────────────

const looseEq = (a, b) => String(a ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') === String(b ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Apply the changes an action carries ("updates" on an email: the order moves
 * to Sent, the stock goes up, the task is Done) to the app's data, then run
 * the watches. Each update: { collection, match: { field: value }, set?, add? }.
 * Only real lists and fields are touched. Returns plain-words notes.
 */
export async function applyUpdates(instanceId, updates) {
  const list = (Array.isArray(updates) ? updates : []).slice(0, 12);
  if (!list.length) return [];
  const inst = await getAppInstance(instanceId);
  if (!inst) return [];
  const notes = [];
  for (const u of list) {
    const col = inst.collections?.[u?.collection];
    if (!col || !u.match || typeof u.match !== 'object') continue;
    const match = Object.entries(u.match).filter(([f]) => col.fields.includes(f));
    if (!match.length) continue;
    const mv = match[0][1];
    const data = inst.data[u.collection] || (inst.data[u.collection] = []);
    let rows = data.filter(r => match.every(([f, v]) => looseEq(r[f], v)));
    // Nothing to update yet (the order was never recorded): a "set" creates the row.
    if (!rows.length && u.set && Object.keys(u.set).length) {
      const row = Object.fromEntries(col.fields.map(f => [f, '']));
      for (const [f, v] of match) row[f] = v;
      data.push(row); rows = [row];
      notes.push(`${col.label}: added ${mv}`);
    }
    if (!rows.length) continue;
    const changes = [];
    for (const r of rows) {
      for (const [f, v] of Object.entries(u.set || {})) if (col.fields.includes(f)) { r[f] = typeof v === 'number' ? v : String(v).slice(0, 200); changes.push(`${f.replace(/_/g, ' ')} → ${v}`); }
      for (const [f, v] of Object.entries(u.add || {})) {
        const n = Number(v), cur = Number(String(r[f] ?? 0).replace(/[^0-9.\-]/g, '')) || 0;
        if (col.fields.includes(f) && Number.isFinite(n)) { r[f] = Math.round((cur + n) * 100) / 100; changes.push(`${f.replace(/_/g, ' ')} ${n >= 0 ? '+' : ''}${n}`); }
      }
    }
    if (changes.length) notes.push(`${col.label}: ${mv} · ${[...new Set(changes)].join(', ')}`);
  }
  if (!notes.length) return [];
  const saved = await putAppInstance(inst);
  await checkWatches(saved).catch(() => {});
  return notes;
}

/** The action blocks of one kind in an output's body, in order. */
export function actionBlocks(body, kind) {
  return [...String(body || '').matchAll(new RegExp('```\\s*noctus-' + kind + '\\s*\\n([\\s\\S]*?)```', 'g'))]
    .map(m => { try { return JSON.parse(m[1]); } catch { return null; } });
}

/** One line under the title in the outputs list: the first plain paragraph. */
function summaryFrom(text) {
  const line = String(text || '').split('\n').map(l => l.trim())
    .find(l => l && !/^(#|\||>|```|[-*_]{3,}$)/.test(l) && !/^\*\*.*\*\*$/.test(l)) || '';
  return line.replace(/[*_`]/g, '').replace(/^[-*\d.]+\s+/, '').slice(0, 140);
}

/** Where an agent's finished results go. Built-ins say deliver: 'email' (scheduled runs). */
export function deliveryOf(agent) {
  const d = agent.deliver;
  if (!d) return null;
  if (typeof d === 'string') return { to: d, when: 'schedule' };
  return ['email', 'slack'].includes(d.to) ? { to: d.to, when: d.when === 'always' ? 'always' : 'schedule' } : null;
}

async function deliver(inst, output, to) {
  if (to === 'slack') {
    const credentials = await getAllCredentials(inst.uid);
    if (!credentials.slack?.botToken) throw new Error('Connect Slack in Integrations to post outputs there.');
    return runSlackNode({ label: 'Deliver output', config: { text: `*${output.title}*\n\n${output.body}`.slice(0, 3900) } }, { triggerPayload: {} }, credentials);
  }
  return deliverByEmail(inst, output);
}

/** Send a finished output to the user's own inbox (used for scheduled briefings). */
export async function deliverByEmail(inst, output, to = null) {
  const credentials = await getAllCredentials(inst.uid);
  if (!credentials.email) throw new Error('Connect Gmail in Integrations to send outputs by email.');
  // Your own address: given, or the account the email connection belongs to.
  const me = to || credentials.email.user || credentials.email.address || (await getUser(inst.uid).catch(() => null))?.email;
  if (!me) throw new Error('No address to send to.');
  const r = await sendEmailAs(inst.uid, { to: me, subject: output.title, body: output.body });
  return { to: r.to.join(', ') };
}

// ── Commands, end to end ──────────────────────────────────────────────────────

/**
 * Run "/command args" on an instance. Effects apply immediately and are saved;
 * if the command also names an agent, that agent runs on the request.
 * Returns { output, note, instance }.
 */
export async function runCommand(inst, text, source = 'command', scope = null) {
  const parsed = parseCommand(inst, text);
  if (!parsed) throw Object.assign(new Error('Commands start with /. Type / to see this app’s commands.'), { status: 400 });
  if (!parsed.cmd) throw Object.assign(new Error(`${parsed.name} isn’t one of ${inst.name}’s commands.`), { status: 400 });
  const { cmd, args } = parsed;

  let note = null;
  if (cmd.effect) {
    const r = applyEffect(inst, cmd, args);
    if (r?.error) throw Object.assign(new Error(r.error), { status: 400 });
    note = r?.note || null;
    // What can be looked up or worked out is filled in straight away (a ticker's
    // company and price at the trade's time, P&L, pace…): Backend/autofill.
    const col = inst.collections?.[cmd.effect.collection];
    if (cmd.effect.type !== 'remove') await autofillRows(col, inst.data[cmd.effect.collection]).catch(() => 0);
    inst = await putAppInstance(inst);
    await checkWatches(inst);
  }

  if (!cmd.agent) {
    // An effect-only command still leaves a record, so the outputs list is the
    // app's history of what happened.
    const out = await putAppOutput({
      outputId: uuidv4(), instanceId: inst.instanceId, uid: inst.uid, agentKey: null,
      type: cmd.output || 'Note', title: note || cmd.name, body: note || '', command: cmd.name, args,
      source, status: 'done', createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    });
    return { output: out, note, instance: inst };
  }
  // Run from a category: the agent works on that category's rows and files.
  const focus = scope ? categoryFocus(inst, scope) : null;
  // A batch command does its job once per row it applies to.
  const each = cmd.each ? eachRows(inst, cmd.each, args) : null;
  if (each && !each.rows.length) {
    throw Object.assign(new Error(`Nothing in ${each.label} to do this for${String(args).trim() ? ` (for “${String(args).trim()}”)` : ''}: add some rows, or they’re all done already.`), { status: 400, expose: true });
  }
  const output = await runAgent(inst, cmd.agent, {
    request: `${cmd.description}. ${cmd.name} ${args}`.trim() + (focus && !String(args).toLowerCase().includes(String(focus.key).toLowerCase()) ? ` (for ${focus.label})` : ''),
    command: cmd.name, args, source, outputType: cmd.output, focus, each,
  });
  return { output, note, instance: inst };
}

// ── The app's goal ────────────────────────────────────────────────────────────

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const todayIn = (inst) => new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' });
const dayNum = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86400000);

/**
 * What the app is for, when it has a deadline: "a basketball tournament" on a
 * date. Returns where things stand — days and weeks left, which week of the
 * run-up this is, how far through it they are — or null.
 */
export function goalView(inst) {
  const g = inst.goal;
  if (!g?.title) return null;
  const today = todayIn(inst);
  const start = ISO.test(g.start || '') ? g.start : today;
  if (!ISO.test(g.date || '')) return { title: g.title, measure: g.measure || '', start, date: null };
  const total = Math.max(1, dayNum(g.date) - dayNum(start));
  const done = Math.min(total, Math.max(0, dayNum(today) - dayNum(start)));
  const daysLeft = dayNum(g.date) - dayNum(today);
  return {
    title: g.title, measure: g.measure || '', start, date: g.date, daysLeft,
    weeksLeft: Math.max(0, Math.round(daysLeft / 7 * 10) / 10),
    week: Math.floor(done / 7) + 1, weeks: Math.max(1, Math.ceil(total / 7)), pct: Math.round((done / total) * 100),
  };
}

const goalLine = (g) => `The user's goal: ${g.title}${g.date ? ` on ${g.date} (${g.daysLeft >= 0 ? `${g.daysLeft} days away, week ${g.week} of ${g.weeks}` : 'already passed'})` : ''}${g.measure ? `. Success means: ${g.measure}` : ''}. Everything you produce should move them toward it: plan backward from the date, and say what matters most right now.`;

/** Validate a goal the user or the model gave: { title, date?, measure? } with a real future-ish date. */
export function cleanGoal(g, inst) {
  if (!g || typeof g !== 'object' || !String(g.title || '').trim()) return null;
  const date = ISO.test(String(g.date || '')) && !Number.isNaN(Date.parse(g.date)) ? g.date : null;
  return {
    title: String(g.title).trim().slice(0, 80), ...(date ? { date } : {}),
    ...(String(g.measure || '').trim() ? { measure: String(g.measure).trim().slice(0, 120) } : {}),
    start: ISO.test(String(g.start || '')) ? g.start : todayIn(inst),
  };
}

/** Set (or clear) the goal, keeping a goal widget on the dashboard while there is one. */
export function applyGoal(inst, goal) {
  if (!goal) {
    delete inst.goal;
    if (Array.isArray(inst.dashboard)) inst.dashboard = inst.dashboard.filter(w => w.type !== 'goal');
    return inst;
  }
  inst.goal = goal;
  if (Array.isArray(inst.dashboard) && inst.dashboard.length && !inst.dashboard.some(w => w.type === 'goal')) {
    const at = inst.dashboard[0]?.type === 'banner' ? 1 : 0;
    const cmd = planCommand(inst);
    inst.dashboard.splice(at, 0, { id: `goal-${Date.now().toString(36).slice(-4)}`, type: 'goal', cols: 4, ...(cmd ? { command: cmd } : {}) });
  }
  return inst;
}

// ── Asking in plain words ─────────────────────────────────────────────────────

const ASK_SYSTEM = `You are the front desk of a small AI app. The user typed a message to the app in plain words. Decide what the app should do, and return ONE JSON object:
{"goal": {"title": "<the outcome, e.g. Basketball tournament>", "date": "YYYY-MM-DD" | null, "measure": "<how they'll know they got there, optional>"} | null,
 "command": "/<one of the app's commands> <its arguments>" | null,
 "agent": "<agent key>" | null,
 "request": "<what that agent should do, in full>",
 "edit": "<a change to the app's existing data, in full>" | null,
 "reply": "<one short line to show the user>"}
Rules:
- They state something they're working toward with a time ("tournament in 12 weeks", "launch by March", "exam on the 14th") → set "goal", working the date out from today. Then, if an agent can plan toward it, set "agent" to that agent and "request" to building the full plan from today to that date.
- They log or add something that a data command records ("did 45 min of shooting today") → "command" with the arguments in that command's format (parts separated by " | ").
- They want what's already in the app changed ("make it start at 3", "move chapter 7 first", "update my sessions with the new plan", "push everything back a day") → "edit" with the change in full. Don't send that to an agent to write a fresh result.
- They ask for new work → the command or agent that does it best. Prefer an agent command when one fits exactly.
- They ask the app to make, build, write, find, research, plan, analyse or prepare something ("build the registration page", "write the sponsor emails", "find 20 testers", "is this a real opportunity?") → an agent does it now: its command, or "agent" with the full request. Never a data command that only records it as a task; data commands are for logging what they did or have. No agent fits exactly → the closest one (usually the planner or overseer), so every request gets worked on.
- "What should I do today?", "what's next", "where are we" → the overseer or planning agent, with the request: today's exact actions in order from the app's data (who to contact, what to send, what's due, what slipped), each one line, re-planned if reality has moved.
- Only use commands and agent keys that exist. JSON only.`;

/**
 * A message typed to the app without a slash: "I have a tournament in 12
 * weeks", "log 45 minutes of shooting", "what should I cook tonight". The
 * model routes it: set the goal, run a data command, or hand it to the agent
 * that does that job. Returns { output?, note, instance }.
 */
export async function askApp(inst, text) {
  const msg = String(text || '').trim().slice(0, 1000);
  const agents = (inst.agents || []).filter(a => a.enabled !== false);
  const ctx = {
    app: inst.name, tagline: inst.tagline, today: todayIn(inst), goal: goalView(inst),
    commands: (inst.commands || []).filter(c => !c.hidden).map(c => ({ name: c.name, args: c.args, does: c.description, agent: c.agent || null, dataFields: c.effect?.type === 'add' ? c.effect.fields : undefined })),
    agents: agents.map(a => ({ key: a.key, name: a.name, role: a.role })),
    data: Object.fromEntries(Object.entries(inst.collections || {}).map(([k, c]) => [k, { fields: c.fields, rows: (inst.data?.[k] || []).length }])),
  };
  const r = await chat({ system: ASK_SYSTEM, messages: [{ role: 'user', content: `App: ${JSON.stringify(ctx)}\n\nMessage: ${msg}` }], maxTokens: 3000, reasoning: 'low' });
  let plan = null;
  try { plan = JSON.parse(String(r.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { plan = null; }
  if (!plan) {
    if (!agents.length) throw Object.assign(new Error('Type / to see what this app can do.'), { status: 400 });
    plan = { agent: agents[0].key, request: msg };
  }

  const notes = [];
  const goal = cleanGoal(plan.goal, inst);
  if (goal) {
    applyGoal(inst, goal);
    inst = await putAppInstance(inst);
    const g = goalView(inst);
    notes.push(`Goal set: ${goal.title}${g?.date ? `, ${g.daysLeft} days away` : ''}.`);
  }
  if (String(plan.edit || '').trim()) {
    const r = await editData(inst, plan.edit);
    return { output: null, note: [...notes, r.summary].join(' '), instance: r.instance };
  }
  const parsed = plan.command && String(plan.command).startsWith('/') ? parseCommand(inst, plan.command) : null;
  // An agent's plain command ("/plan") carries only its own description: the agent
  // gets the user's own words too, so "build the registration page" is what it builds.
  if (parsed?.cmd?.agent && !parsed.cmd.effect && !parsed.cmd.each && agents.some(a => a.key === parsed.cmd.agent)) {
    const output = await runAgent(inst, parsed.cmd.agent, {
      request: `${msg}\n\n(Asked in plain words; the closest command is ${parsed.cmd.name}: ${parsed.cmd.description}. Do what they asked.)`.slice(0, 1500),
      command: parsed.cmd.name, args: parsed.args, source: 'ask', outputType: parsed.cmd.output,
    });
    return { output, note: notes.join(' ') || null, instance: inst };
  }
  if (parsed?.cmd) {
    const res = await runCommand(inst, plan.command, 'ask');
    return { ...res, note: [...notes, res.note].filter(Boolean).join(' ') || null };
  }
  const agent = agents.find(a => a.key === plan.agent);
  if (agent) {
    const output = await runAgent(inst, agent.key, { request: String(plan.request || msg).slice(0, 1500), source: 'ask', outputType: goal ? 'Plan' : 'Output' });
    return { output, note: notes.join(' ') || null, instance: inst };
  }
  if (notes.length) return { output: null, note: notes.join(' '), instance: inst };
  return { output: null, note: String(plan.reply || 'Nothing to do for that. Type / to see what this app can do.').slice(0, 200), instance: inst };
}

// ── Refining an output ────────────────────────────────────────────────────────

/**
 * "Make it start at 3", "go deeper on chapter 7": the agent that wrote an
 * output revises it with the user's change, and its new version replaces what
 * the app holds (a revised plan replaces the old schedule on the dashboard).
 */
/** A result, compact enough to revise: events down to "date time (min) title", other blocks dropped. */
function condense(body) {
  return String(body || '')
    .replace(/```\s*noctus-events\s*\n([\s\S]*?)```/g, (m, json) => {
      try { return `Sessions:\n${(JSON.parse(json).events || []).map(e => `- ${e.date} ${e.time || ''} (${e.minutes || '?'} min) ${e.title}${e.notes ? ` · ${String(e.notes).slice(0, 80)}` : ''}`).join('\n')}`; } catch { return ''; }
    })
    .replace(/```\s*noctus-(?!events)\w+\s*\n[\s\S]*?```/g, '')
    .slice(0, 6000);
}

export async function reviseOutput(inst, out, message) {
  if (!out.agentKey) throw Object.assign(new Error('Only agent results can be revised.'), { status: 400 });
  const msg = String(message || '').trim().slice(0, 1500);
  if (!msg) throw Object.assign(new Error('Say what to change.'), { status: 400 });
  const request = `Revise your previous result with this change from the user: "${msg}"

Keep everything that still applies, change what they asked, and fix anything that no longer fits because of it (e.g. times after a new start time). Return the complete revised result, not a list of edits. If the result held rows for the app (a plan, a schedule), write the full new set with "replace" so the dashboard shows the revised version.

Your previous result (sessions condensed to time and title):
${condense(out.body)}`;
  return runAgent(inst, out.agentKey, { request, command: out.command, args: out.args, source: 'revise', outputType: out.type, meta: { revisionOf: out.outputId, revising: msg.slice(0, 120) } });
}

// ── Uploads ───────────────────────────────────────────────────────────────────

/** After a file lands: run every enabled agent triggered by that upload kind. */
export async function onUpload(inst, fileMeta) {
  const started = [];
  for (const agent of inst.agents || []) {
    if (agent.enabled === false || !fileMeta.hasText) continue; // off, or nothing to read
    const auto = automationsOf(agent).find(x => x.type === 'upload' && x.on !== false && (!x.uploads?.length || x.uploads.includes(fileMeta.uploadKey)));
    if (!auto) continue;
    try {
      started.push(await runAgent(inst, agent.key, {
        request: `A new file was uploaded: ${fileMeta.name}${fileMeta.ref ? ` (${fileMeta.ref})` : ''}. ${auto.task || 'Process it.'}`,
        source: 'upload', outputType: 'Notes', file: fileMeta,
      }));
    } catch (err) {
      console.warn(`[appRunner] upload trigger for ${agent.key} skipped:`, err.message);
    }
  }
  return started;
}

// ── Approvals (resumed through executor.resumeAgentWorkflow) ──────────────────

export async function resolveAppAgent(runId, uid) {
  const [, instanceId, agentKey] = String(runId).split(':');
  const inst = await getAppInstance(instanceId);
  if (!inst || inst.uid !== uid) return null;
  const agent = inst.agents.find(a => a.key === agentKey);
  if (!agent) return null;
  const knowledge = await listKnowledge(inst, appMemoryId(inst.instanceId)).catch(() => []);
  return runnableAgent(inst, agent, true, knowledge);
}

export async function recordResumedRun(runId, uid, result) {
  const [, instanceId, agentKey] = String(runId).split(':');
  const inst = await getAppInstance(instanceId);
  if (!inst || inst.uid !== uid) return;
  const waiting = (await listAppOutputs(inst)).find(o => o.agentKey === agentKey && o.status === 'waiting');
  if (!waiting) return;
  const agent = inst.agents.find(a => a.key === agentKey) || { name: agentKey };
  await finishOutput(waiting, result, agent, inst);
}

// ── Calendar ──────────────────────────────────────────────────────────────────

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{1,2}:\d{2}$/;

/**
 * Add an output's dated items to the user's Google Calendar. Returns
 * { connected: false } when there's no calendar connection (the viewer then
 * offers an .ics file instead), else { connected: true, added }.
 */
export async function addToCalendar(inst, events, timeZone) {
  const credentials = await getAllCredentials(inst.uid);
  const creds = credentials.calendar;
  if (!creds?.accessToken && !creds?.serviceAccountKey) return { connected: false };
  let auth;
  if (creds.serviceAccountKey) {
    auth = new google.auth.GoogleAuth({ credentials: JSON.parse(creds.serviceAccountKey), scopes: ['https://www.googleapis.com/auth/calendar'] });
  } else {
    auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: creds.accessToken, refresh_token: creds.refreshToken });
  }
  const calendar = google.calendar({ version: 'v3', auth });
  const tz = timeZone || 'UTC';
  let added = 0;
  for (const e of events) {
    if (!e || !DATE.test(e.date) || !String(e.title || '').trim()) continue;
    const body = { summary: String(e.title).slice(0, 200), description: String(e.notes || `From ${inst.name} on Noctus`).slice(0, 2000) };
    if (TIME.test(e.time || '')) {
      // Wall-clock times in the user's zone: do the arithmetic in UTC, send without a Z.
      const [hh, mm] = e.time.split(':').map(Number);
      const mins = Math.min(Math.max(Number(e.minutes) || 60, 5), 24 * 60);
      const start = new Date(Date.UTC(...e.date.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0)), hh, mm));
      const end = new Date(start.getTime() + mins * 60000);
      body.start = { dateTime: start.toISOString().slice(0, 19), timeZone: tz };
      body.end = { dateTime: end.toISOString().slice(0, 19), timeZone: tz };
    } else {
      const next = new Date(`${e.date}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
      body.start = { date: e.date };
      body.end = { date: next.toISOString().slice(0, 10) };
    }
    await calendar.events.insert({ calendarId: creds.calendarId || 'primary', requestBody: body });
    added++;
  }
  return { connected: true, added };
}

// ── Acting on its own (agent.autoSend) ────────────────────────────────────────

/**
 * For agents trusted to act without a click: send the emails and Slack posts
 * the output prepared, and record them on it exactly like a click would. An
 * email with no address (or a missing connection) is left for the user.
 */
async function autoAct(inst, output) {
  const acted = { ...(output.acted || {}) };
  const blocks = (kind) => [...String(output.body || '').matchAll(new RegExp('```\\s*noctus-' + kind + '\\s*\\n([\\s\\S]*?)```', 'g'))]
    .map(m => { try { return JSON.parse(m[1]); } catch { return null; } });
  const emails = blocks('email');
  for (let i = 0; i < emails.length; i++) {
    const e = emails[i];
    if (!e?.to || acted[`email:${i}`]) continue;
    try {
      const r = await sendEmailAs(inst.uid, e);
      const changed = await applyUpdates(inst.instanceId, e.updates).catch(() => []);
      acted[`email:${i}`] = { to: r.to.join(', '), subject: r.subject, via: r.via, at: new Date().toISOString(), auto: true, ...(changed.length ? { updates: changed } : {}) };
    } catch (err) { output.autoNote = err.message; break; }
  }
  const posts = blocks('slack');
  for (let i = 0; i < posts.length; i++) {
    if (!posts[i]?.text || acted[`slack:${i}`]) continue;
    try { const r = await postToSlack(inst.uid, posts[i]); acted[`slack:${i}`] = { channel: r.channel, at: new Date().toISOString(), auto: true }; }
    catch (err) { output.autoNote = err.message; break; }
  }
  if (Object.keys(acted).length !== Object.keys(output.acted || {}).length || output.autoNote) await putAppOutput({ ...output, acted });
}

// ── Watching the data (trigger.type === 'data') ───────────────────────────────

const OPS = {
  '<=': (a, b) => a <= b, '<': (a, b) => a < b, '>=': (a, b) => a >= b, '>': (a, b) => a > b,
  '==': (a, b) => a === b, '!=': (a, b) => a !== b,
};
const asNum = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.\-]/g, '')); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null; };

/** Whether a row meets an agent's watch condition. */
export function rowMatches(row, when) {
  const left = row[when.field];
  // A value that names one of the row's fields ("reorder_level") compares with that field.
  const right = when.otherField ? row[when.otherField] : typeof when.value === 'string' && Object.hasOwn(row, when.value.trim()) ? row[when.value.trim()] : when.value;
  if (left === undefined || left === '' || right === undefined || right === '') return false;
  const [a, b] = [asNum(left), asNum(right)];
  if (a !== null && b !== null) return OPS[when.op]?.(a, b) || false;
  const [x, y] = [String(left).trim().toLowerCase(), String(right).trim().toLowerCase()];
  return when.op === '==' ? x === y : when.op === '!=' ? x !== y : false;
}

/** Plain words for a watch: "Stock: qty ≤ reorder at". */
export function describeWhen(inst, when) {
  const col = inst.collections?.[when.collection];
  const sym = { '<=': '≤', '<': '<', '>=': '≥', '>': '>', '==': 'is', '!=': 'is not' }[when.op] || when.op;
  const words = (f) => String(f).replace(/_/g, ' ');
  return `${col?.label || when.collection}: ${words(when.field)} ${sym} ${when.otherField ? words(when.otherField) : when.value}`;
}

/**
 * Run data-triggered agents for rows that have just started matching their
 * condition (stock that just fell to its reorder level). Each row fires once
 * until it stops matching, so a restock re-arms it. Call after any save.
 */
export async function checkWatches(inst) {
  const watchers = (inst.agents || []).filter(a => a.enabled !== false)
    .flatMap(agent => automationsOf(agent).filter(x => x.type === 'data' && x.on !== false && x.when?.collection).map(auto => ({ agent, auto })));
  if (!watchers.length) return [];
  const state = { ...(inst.watchState || {}) };
  const runs = [];
  for (const { agent, auto } of watchers) {
    const when = auto.when;
    const col = inst.collections?.[when.collection];
    if (!col) continue;
    const idField = col.fields[0];
    const fresh = [];
    for (const row of inst.data?.[when.collection] || []) {
      if (row.__sample) continue;
      const key = `${agent.key}:${auto.id}:${when.collection}:${String(row[idField] ?? '').toLowerCase()}`;
      if (rowMatches(row, when)) { if (!state[key]) { state[key] = new Date().toISOString(); fresh.push(row); } }
      else delete state[key];
    }
    if (fresh.length) runs.push({ agent, rows: fresh, when, task: auto.task });
  }
  if (JSON.stringify(state) !== JSON.stringify(inst.watchState || {})) {
    const latest = await getAppInstance(inst.instanceId);
    if (latest) { latest.watchState = state; await putAppInstance(latest); inst.watchState = state; }
  }
  const started = [];
  for (const { agent, rows, when, task } of runs) {
    try {
      started.push(await runAgent(inst, agent.key, {
        request: `${describeWhen(inst, when)} for ${rows.length === 1 ? 'this row' : `these ${rows.length} rows`}: ${JSON.stringify(rows).slice(0, 3000)}. ${task || 'Do your job for them now.'}`,
        source: 'watch', outputType: agent.name,
      }));
    } catch (err) { console.warn(`[appRunner] watch for ${agent.key} skipped:`, err.message); }
  }
  return started;
}
