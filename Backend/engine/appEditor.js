/**
 * Changing an app after it's built, in plain words.
 *
 *   editDashboard   "add a chart of my weekly mileage" → the model returns the
 *                   whole new widget list (plus any new collection fields or
 *                   data commands it needs); all of it is validated exactly
 *                   like a freshly built app.
 *   classifyUpload  a file dropped without a category is sorted into one of
 *                   the app's upload categories from its name and opening text.
 */
import { completeChat } from '../lib/llm.js';
import { cleanDashboard, mergeCollections, describeForModel, WIDGET_GUIDE, placeNew, packDashboard, dashboardOf } from '../data/apps/dashboard.js';
import { cleanSpec, attachChoices } from './appBuilder.js';
import { FORMATS } from '../data/apps/workflows.js';
import { toolsFor } from '../data/apps/integrations.js';
import { automationsOf } from './appRunner.js';

function safeJson(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const EDIT_SYSTEM = `You edit the dashboard of a Noctus app. You get the app (its collections, commands, agents, upload categories and current dashboard) and what the user wants changed. Return ONE JSON object and nothing else:
{
  "summary": "<one sentence: what you changed>",
  "collections": { "<key>": { "label": "...", "fields": ["<field>", ...], "types": { "<field>": "text"|"number"|"money"|"percent"|"date"|"time"|"status"|"url" }, "options": { "<field>": ["<value>", ...] }, "refs": { "<field>": "<collection key>" } } },
  "commands": [ { "name": "/<word>", "args": "<a> | <b>", "description": "...", "example": "...", "output": "Note", "effect": { "type": "add"|"update"|"remove", "collection": "<key>", "fields"|"match"|"set": { ... } } } ],
  "widgets": [ <the COMPLETE new dashboard, in order> ]
}
"collections" holds only NEW collections or NEW fields for existing ones (omit it when none are needed). "commands" holds only new data commands the new widgets need (omit otherwise). In effects $1, $2... are the parts of the arguments split on " | ".
Keep every widget the user didn't ask to change, with its "id". Change only what was asked.

${WIDGET_GUIDE}`;

/**
 * Apply a plain-words change to `inst`'s dashboard. Returns
 * { instance, summary } — the instance is not saved here.
 */
export async function editDashboard(inst, request) {
  const reply = await completeChat({
    system: EDIT_SYSTEM,
    messages: [{ role: 'user', content: `App:\n${describeForModel(inst)}\n\nChange: ${String(request).slice(0, 1000)}` }],
    maxTokens: 3000,
  }).catch(() => '');
  const spec = safeJson(reply);
  if (!spec || !Array.isArray(spec.widgets)) throw Object.assign(new Error('I couldn’t work out that change. Try describing the widget you want, e.g. “add a bar chart of hours by week”.'), { status: 422 });

  const next = JSON.parse(JSON.stringify(inst));
  next.collections = attachChoices(mergeCollections(inst.collections, spec.collections), spec.collections);
  for (const k of Object.keys(next.collections)) if (!next.data[k]) next.data[k] = [];
  const { commands } = cleanSpec({ commands: spec.commands }, {
    collections: next.collections, uploads: next.uploads, agentKeys: next.agents.map(a => a.key),
  });
  const taken = new Set(next.commands.map(c => c.name));
  next.commands = [...next.commands, ...commands.filter(c => c.effect && !taken.has(c.name))];
  const widgets = cleanDashboard(spec.widgets, next);
  if (!widgets.length) throw Object.assign(new Error('That would leave the dashboard empty, so I left it as it was.'), { status: 422 });
  // New widgets go where they belong, not wherever the model tacked them on.
  next.dashboard = packDashboard(placeNew(dashboardOf(inst), widgets, request));
  return { instance: next, summary: String(spec.summary || 'Updated the dashboard.').slice(0, 240) };
}

// ── Upload categories ─────────────────────────────────────────────────────────

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);

/** Best category by overlap between the file name and the category's words. */
function byName(candidates, filename) {
  const name = new Set(words(filename.replace(/\.[a-z0-9]+$/i, '')));
  let best = null, score = 0;
  for (const u of candidates) {
    const s = words(`${u.label} ${u.key} ${u.to}`).reduce((n, w) => n + (name.has(w) || [...name].some(x => x.startsWith(w.slice(0, 5))) ? 1 : 0), 0);
    if (s > score) { best = u; score = s; }
  }
  return best;
}

/**
 * Pick the upload category for a file nobody categorised. Only categories
 * that accept the file type are considered; one candidate needs no model.
 */
export async function classifyUpload(inst, filename, text = '') {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const all = inst.uploads || [];
  const fits = all.filter(u => (u.exts || []).includes(ext));
  const candidates = fits.length ? fits : all;
  if (candidates.length <= 1) return candidates[0] || null;
  const named = byName(candidates, filename);
  if (!text.trim()) return named || candidates[0];
  const reply = await completeChat({
    system: 'You sort uploaded files into categories. Reply with the category key only, nothing else.',
    messages: [{ role: 'user', content: `Categories:\n${candidates.map(u => `- ${u.key}: ${u.label} (${u.to})`).join('\n')}\n\nFile name: ${filename}\nStart of the file:\n${text.slice(0, 1500)}` }],
    // Reasoning models spend part of the budget thinking, so leave room.
    maxTokens: 400, small: true,
  }).catch(() => '');
  const said = String(reply).trim().toLowerCase();
  const exact = said.replace(/[^a-z0-9-]/g, '');
  return candidates.find(u => u.key === exact)
    || [...candidates].sort((a, b) => b.key.length - a.key.length).find(u => new RegExp(`\\b${u.key}\\b`).test(said))
    || named || candidates[0];
}

// ── Which record a file belongs to ────────────────────────────────────────────

const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Fields that date or measure a row rather than name it: a deadline's "due",
// a metric's "value", or a sentence like a finding. A file can't belong to a row identified by one of these.
const NOT_A_NAME = /^(due|date|when|day|time|at|on|value|amount|total|text|note|body|summary|finding|claim|rule)$/i;

/**
 * The collections a file in `category` can belong to. A category linked to a
 * collection (lectures → courses) uses only that one; any other file may
 * belong to a record in any collection whose rows are named things (a course,
 * a client, a company, a repo), not dated entries or free text.
 */
export function linkTargets(inst, category) {
  const cols = inst.collections || {};
  if (category?.linkTo) return cols[category.linkTo] ? [category.linkTo] : [];
  return Object.entries(cols).filter(([k, c]) => {
    const id = c.fields?.[0];
    const rows = inst.data?.[k] || [];
    return id && rows.length && !NOT_A_NAME.test(id) && !['date', 'number', 'money', 'percent'].includes(c.types?.[id])
      && rows.every(r => String(r[id] ?? '').length <= 60);
  }).map(([k]) => k);
}

/**
 * Find the record a file belongs to, in whichever collection fits: its id
 * ("FIN 312", however it's spaced) or name in the file name counts most, then
 * mentions in the opening text. A tie with readable text goes to the model.
 * A linked category always tries; for any other file a weak hit isn't enough.
 * Returns { ref, col } or null.
 */
export async function detectRef(inst, category, filename, text = '') {
  const cols = linkTargets(inst, category);
  const declared = !!category?.linkTo;
  const rows = cols.flatMap(col => {
    const [idField, nameField] = inst.collections[col].fields || [];
    return (inst.data?.[col] || []).filter(r => String(r[idField] ?? '').trim())
      .map(r => ({ col, ref: String(r[idField]), name: nameField && typeof r[nameField] === 'string' ? r[nameField] : '', label: inst.collections[col].label || col }));
  });
  if (!rows.length) return null;
  const name = flat(filename.replace(/\.[a-z0-9]+$/i, ''));
  const body = flat(text.slice(0, 5000));
  // A bare number ("12") turns up everywhere, so an id needs a letter or some length.
  const usable = (v) => v.length > 1 && (/[a-z]/.test(v) || v.length >= 4);
  const scored = rows.map(r => {
    const id = flat(r.ref);
    const nm = flat(r.name);
    let s = 0;
    if (usable(id) && name.includes(id)) s += 6;
    if (nm.length > 3 && name.includes(nm)) s += 4;
    if (usable(id)) s += Math.min(body.split(id).length - 1, 4);
    if (nm.length > 3 && body.includes(nm)) s += 2;
    return { ...r, s };
  }).sort((a, b) => b.s - a.s);
  const [top, next] = scored;
  if (top.s >= (declared ? 1 : 2) && top.s > (next?.s ?? 0)) return { ref: top.ref, col: top.col };
  if (!text.trim() || rows.length < 2) return declared && rows.length === 1 && top.s > 0 ? { ref: top.ref, col: top.col } : null;
  const reply = await completeChat({
    system: 'You match an uploaded file to the one record it is about or belongs to. Reply with the record id exactly as listed, or NONE if it is not about any one of them.',
    messages: [{ role: 'user', content: `Records:\n${rows.slice(0, 60).map(r => `- ${r.ref}${r.name ? ` (${r.name})` : ''} [${r.label}]`).join('\n')}\n\nFile name: ${filename}\nStart of the file:\n${text.slice(0, 1500)}` }],
    maxTokens: 400, small: true,
  }).catch(() => '');
  const said = flat(reply);
  if (!said || said === 'none') return null;
  const hit = [...rows].sort((a, b) => flat(b.ref).length - flat(a.ref).length).find(r => flat(r.ref) && said.includes(flat(r.ref)));
  return hit ? { ref: hit.ref, col: hit.col } : null;
}

// ── Agents, in plain words ────────────────────────────────────────────────────

const MODELS = ['auto', 'claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'];

/**
 * Turn "make the planner stricter about rest days and run it Sunday evenings"
 * into a settings patch for one agent. Returns { key, patch, summary }; the
 * caller applies the patch through the same validation as Settings.
 */
export async function editAgent(inst, agentRef, request) {
  const ref = flat(agentRef);
  const agent = inst.agents.find(a => flat(a.key) === ref || flat(a.name) === ref)
    || inst.agents.find(a => ref && (flat(a.name).includes(ref) || ref.includes(flat(a.name))))
    || (inst.agents.length === 1 ? inst.agents[0] : null);
  if (!agent) throw Object.assign(new Error(`Which agent? This app has ${inst.agents.map(a => a.name).join(', ')}.`), { status: 422 });
  const reply = await completeChat({
    system: `You change one agent's settings in a Noctus app. Return ONE JSON object and nothing else:
{"summary": "<one sentence: what you changed>", "patch": { <only the fields to change> }}
Fields you may set:
- "name", "role": strings
- "instructions": the COMPLETE new instructions (rewrite the current ones with the change folded in; keep what still applies)
- "model": one of ${MODELS.join(', ')}
- "enabled": true | false
- "schedule": {"on": true|false, "cron": "<5 fields>", "label": "<e.g. Sundays 6:00 pm>", "task": "<what each run does>"}  — when the AGENT itself runs automatically. Only set it when the user asks for the agent to run on a schedule ("run it every Sunday"); things that go INTO its output (a Sunday run in a training plan) belong in the instructions.
- "tools": subset of ${JSON.stringify(toolsFor(inst.integrations))}
- "automations": the COMPLETE list of when it works on its own (keep the current ones unless asked): [{"type": "schedule", "cron": "<5 fields>", "label": "<e.g. Mondays 7:00 am>", "task": "<what to do>"}, {"type": "data", "when": {"collection": "<key>", "field": "<field>", "op": "<=" | "<" | ">=" | ">" | "==" | "!=", "otherField": "<field>" or "value": <v>}, "task": "..."}, {"type": "upload", "uploads": ["<category keys, [] = any>"], "task": "..."}]
- "formatMode": "auto" (it picks the best form for each request; the default) or "custom" with "formats": subset of ${JSON.stringify(Object.keys(FORMATS))}
- "reads": upload category keys it may read, [] for all: ${JSON.stringify(inst.uploads.map(u => u.key))}
- "writes": collection keys it may add rows to: ${JSON.stringify(Object.keys(inst.collections || {}))}
- "deliver": {"to": "email"|"slack", "when": "schedule"|"always"} or null`,
    messages: [{ role: 'user', content: `Agent now:\n${JSON.stringify({ key: agent.key, name: agent.name, role: agent.role, instructions: agent.instructions, model: agent.model, enabled: agent.enabled !== false, automations: automationsOf(agent), tools: agent.tools, formatMode: agent.formatMode || 'auto', reads: agent.reads, writes: agent.writes, deliver: agent.deliver || null })}\n\nChange: ${String(request).slice(0, 1000)}` }],
    maxTokens: 2500,
  }).catch(() => '');
  const spec = safeJson(reply);
  if (!spec?.patch || typeof spec.patch !== 'object') throw Object.assign(new Error('I couldn’t work out that change to the agent. Try saying exactly what should be different.'), { status: 422 });
  return { key: agent.key, patch: spec.patch, summary: String(spec.summary || `Updated ${agent.name}.`).slice(0, 240) };
}
