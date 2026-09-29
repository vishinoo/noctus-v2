/**
 * An agent's brief: what it does, in plain words, the way the user would say
 * it — "Every day at 5:00 am, read /[Email style guide.pdf] to learn how I
 * write, then email @[Supplier email] the order for anything below its
 * reorder level, and mark the order Sent."
 *
 * The brief is the agent's source of truth in Settings. compileBrief() turns
 * it into everything the agent runs on — when it runs (automations), its full
 * expert instructions, the files it keeps open (/[…]), the facts it remembers
 * (@[…]), how it delivers, which lists it updates and what changes in the app
 * after it acts — and the workflow graph is rebuilt from that, so the node
 * editor always shows the same agent the brief describes.
 *
 * Indy's agent edits go through here too ("make it run at 6 instead"): the
 * change is folded into the brief and compiled, so the brief, the settings
 * and the graph never drift apart.
 *
 * References in a brief:
 *   /[File name.pdf]   an uploaded file the agent reads in full every run
 *   @[Label]           a remembered fact (label → value, e.g. an email address)
 */
import { chat } from '../lib/llm.js';
import { automationsOf, describeWhen } from './appRunner.js';
import { FORMATS } from '../data/apps/workflows.js';
import { toolsFor } from '../data/apps/integrations.js';

const flat = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const CRON5 = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/;
const OPS = ['<=', '<', '>=', '>', '==', '!='];
export const MAX_REFS = 4;
export const MAX_FACTS = 12;

/** The files, facts and lists a brief names: { files: [name], facts: [label], lists: [label] }. */
export function briefRefs(text) {
  const s = String(text || '');
  return {
    files: [...s.matchAll(/\/\[([^\]]{1,160})\]/g)].map(m => m[1].trim()),
    facts: [...s.matchAll(/@\[([^\]]{1,60})\]/g)].map(m => m[1].trim()),
    lists: [...s.matchAll(/#\[([^\]]{1,80})\]/g)].map(m => m[1].trim()),
  };
}

/** The app's list a name means ("Stocks", "stock", "stocks"), as its collection key. */
export function listByName(inst, name) {
  const n = sing(name);
  if (!n) return null;
  return Object.entries(inst.collections || {}).find(([k, c]) => sing(c.label) === n || sing(k) === n)?.[0] || null;
}

/**
 * Mark the app's lists in a brief as #[Label]: the live list, read fresh on
 * every run, so a stock added a minute ago is part of the next run. The model
 * sometimes marks a list as a fact (@[Stocks], which would become an empty
 * fact to fill in) or a file (/[Trades]), or just says "the Reports
 * collection"; all of those become #[Label]. Real facts (with a value) and
 * uploaded files keep their markers, and a #[…] that isn't a list goes back
 * to plain words.
 */
export function linkLists(inst, text, facts = []) {
  const cols = Object.entries(inst.collections || {});
  let out = String(text || '');
  if (!out || !cols.length) return out;
  const realFact = (l) => facts.some(f => flat(f.label) === flat(l) && String(f.value ?? '').trim());
  // A column of a list (@[Hook], @[Role]) is each row's own value, read live
  // with the row: plain words, not a fact to fill in.
  const isField = (name) => cols.some(([, c]) => c.fields.some(f => flat(f) === flat(name)));
  out = out.replace(/([@/#])\[([^\]]{1,160})\]/g, (m, kind, name, at, all) => {
    const key = listByName(inst, name);
    if (!key && kind === '@' && !realFact(name) && isField(name)) {
      const word = name.toLowerCase().replace(/_/g, ' ');
      return /\b(their|the|its|his|her|a|an|my|your|our|each)\s*$/i.test(all.slice(Math.max(0, at - 8), at)) ? word : `the ${word}`;
    }
    if (!key) return kind === '#' ? name : m;
    if ((kind === '@' && realFact(name)) || (kind === '/' && fileByName(inst, name))) return m;
    return `#[${inst.collections[key].label}]`;
  });
  // Plain mentions, outside any marker: "the Reports collection", "my Stocks
  // list", or the list's name written as a name ("Stocks").
  // A list can be called by its label ("Stock Suggestions") or its key ("suggestions").
  const names = cols.flatMap(([k, c]) => [[c.label, c.label], [k.replace(/_/g, ' '), c.label]])
    .filter(([n, l]) => n && l && n.length > 2).sort((a, b) => b[0].length - a[0].length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return out.split(/([/@#]\[[^\]]*\])/).map((part, i) => {
    if (i % 2) return part;
    for (const [name, label] of names) {
      part = part.replace(new RegExp(`\\b(?:(?:the|my|our|your|its)\\s+)?${esc(name)}\\s+(?:collection|list|table|sheet|tracker)\\b`, 'gi'), `#[${label}]`);
    }
    for (const [name, label] of names) {
      if (name === label && /^[A-Z]/.test(label)) part = part.replace(new RegExp(`(^|[^\\w[])${esc(label)}\\b(?!\\])`, 'g'), `$1#[${label}]`);
    }
    return part;
  }).join('');
}

/**
 * The lists an agent works on, as collection keys: the ones its brief names,
 * the ones it updates, and the ones its instructions name. Its runs see these
 * first, in full detail.
 */
export function agentLists(inst, agent) {
  const keys = new Set(briefRefs(linkLists(inst, agent.brief || '', agent.facts)).lists.map(l => listByName(inst, l)).filter(Boolean));
  for (const k of agent.writes || []) if (inst.collections?.[k]) keys.add(k);
  const instr = String(agent.instructions || '').toLowerCase();
  for (const [k, c] of Object.entries(inst.collections || {})) {
    const words = [c.label, k.replace(/_/g, ' ')].map(w => String(w).toLowerCase()).filter(w => w.length > 2);
    if (words.some(w => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(instr))) keys.add(k);
  }
  return [...keys];
}

/** The uploaded file a reference names (exact, then loose). */
export function fileByName(inst, name) {
  const files = (inst.files || []).filter(f => f.hasText);
  return files.find(f => f.name === name) || files.find(f => flat(f.name) === flat(name))
    || files.find(f => flat(f.name).startsWith(flat(name)) || flat(name).startsWith(flat(f.name.replace(/\.[a-z0-9]+$/i, ''))));
}

const joinWords = (list) => list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/**
 * A brief for an agent that doesn't have one yet, written from its settings,
 * so every agent opens as plain words (built-in and older apps included).
 */
export function describeAgent(inst, agent) {
  const cmds = (inst.commands || []).filter(c => c.agent === agent.key).map(c => c.name);
  const autos = automationsOf(agent).filter(x => x.on !== false);
  const when = [
    ...autos.map(x => x.type === 'schedule' ? (x.label || 'on a schedule').replace(/^(\w)/, c => c.toLowerCase())
      : x.type === 'data' ? `whenever ${describeWhen(inst, x.when).replace(/^([^:]+): /, (m, l) => `an item in ${l} has its `)}`
        : `when you upload ${x.uploads?.length ? joinWords(x.uploads.map(k => inst.uploads.find(u => u.key === k)?.label || k)) : 'a file'}`),
    ...(cmds.length ? [`when you run ${joinWords(cmds)}`] : []),
  ];
  const lead = when.length ? `${when[0].charAt(0).toUpperCase()}${when[0].slice(1)}${when.length > 1 ? ` (and ${joinWords(when.slice(1))})` : ''}, ` : 'When you ask, ';
  const role = String(agent.role || agent.name).trim().replace(/\.$/, '');
  let text = `${lead}${role.charAt(0).toLowerCase()}${role.slice(1)}.`;
  const files = [...(agent.refs || []), ...(agent.memory || [])].map(id => (inst.files || []).find(f => f.id === id)).filter(Boolean);
  if (files.length) text += ` It works from ${joinWords(files.map(f => `/[${f.name}]`))}.`;
  if ((agent.facts || []).length) text += ` It remembers ${joinWords(agent.facts.map(f => `@[${f.label}]`))}.`;
  if ((agent.writes || []).length) text += ` It keeps ${joinWords(agent.writes.map(k => inst.collections?.[k] ? `#[${inst.collections[k].label}]` : k))} up to date.`;
  if (agent.autoSend) text += ' It sends its emails without asking.';
  return text;
}

/** The app, compactly, for the model writing an agent. */
function appContext(inst, agent) {
  return {
    app: inst.name, tagline: inst.tagline, goal: inst.goal || null,
    today: new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' }),
    lists: Object.fromEntries(Object.entries(inst.collections || {}).map(([k, c]) => [k, {
      label: c.label, fields: c.fields, types: c.types || {}, options: c.options || {}, refs: c.refs || {},
      rows: (inst.data?.[k] || []).length, examples: (inst.data?.[k] || []).slice(0, 4),
    }])),
    uploadCategories: (inst.uploads || []).map(u => ({ key: u.key, label: u.label })),
    files: (inst.files || []).filter(f => f.hasText).map(f => f.name).slice(0, 60),
    otherAgents: (inst.agents || []).filter(a => a.key !== agent.key).map(a => ({ name: a.name, role: a.role })),
    commands: (inst.commands || []).filter(c => c.agent === agent.key).map(c => `${c.name} ${c.args || ''}`.trim()),
    tools: toolsFor(inst.integrations),
  };
}

const SYSTEM = `You set up one agent in a Noctus app from its BRIEF: a few plain sentences, in the user's words, saying what the agent does, when, with what, and what happens after. Return ONE JSON object and nothing else:
{
  "brief": "<the brief, cleaned up but in the user's own words and meaning. Mark every uploaded file it uses as /[exact file name], every one of the app's lists it reads or updates as #[List label] (e.g. #[Stocks]), and every fact it relies on as @[Label]>",
  "name": "<2-3 words, named for its outcome>",
  "role": "<one line starting with a verb: exactly what it delivers>",
  "instructions": "<6-12 sentences an expert would write: the job step by step, what to check, what to include, what never to do. Name the files and facts where they're used. Say what to do when data is missing. Precise, no filler>",
  "automations": [ {"type":"schedule","cron":"<5-field cron>","label":"<e.g. Every day 5:00 am>","task":"<what each run does>"}
                 | {"type":"data","when":{"collection":"<list key>","field":"<field>","op":"<=|<|>=|>|==|!=","otherField":"<field>"} or {...,"value":<v>},"task":"..."}
                 | {"type":"upload","uploads":["<category keys, [] = any>"],"task":"..."} ],
  "files": ["<exact names of uploaded files it uses>"],
  "missingFiles": ["<files it names that aren't uploaded yet>"],
  "facts": [ {"label":"<e.g. Supplier email>","value":"<the value, taken from the brief or the app's data; empty if unknown>"} ],
  "formats": "auto" | ["email" | "slack" | "events" | "quiz" | "flashcards" | "chart" | "checklist" | "interview"],
  "autoSend": true | false,
  "writes": ["<list keys it adds or updates rows in>"],
  "tools": ["<from the tools available>"],
  "after": "<one short line: what changes in the app once it acts, e.g. 'Marks the order Sent and adds the quantity to stock'>" | ""
}
Rules:
- Keep the user's intent exactly. Only add automations the brief states ("every day at 5am" → cron "0 5 * * *"; "when stock runs low" → a data watch on the real fields). No automations stated → [] (it runs when asked).
- The app's lists ("lists" above) are live: the agent reads their current rows on every run, so something added to a list is used the next time it runs. Name a list as #[its label], never as a fact, and never copy its rows into a fact.
- A fact is something short the agent must always get right: an email address, a name, a cut-off time, a budget. Whenever the brief names a person or contact it writes to ("my supplier", "my coach", "the client"), make a fact for their address and mark it @[...] in the brief, e.g. @[Supplier email]. Fill its value from the brief or the app's data: one contact → their address; a few → "Name: address; Name: address"; details per row (each item's supplier) → say where it comes from, e.g. "Each item's supplier, from Suppliers". Keep values the agent already has unless the brief changes them.
- Files must be ones in "files" (match loosely, return the exact name). A file the brief mentions that isn't uploaded goes in missingFiles.
- "autoSend": true only when the brief says it sends by itself ("and emails my supplier" with no review step). If the user sends it ("when I send it", "I'll check it", "for me to approve") it is false: the agent writes it and the user presses Send.
- Never tell the agent to stop or abort for a missing file or value: it does the job with what it has and says what's missing in one line.
- The app is one connected unit: when the agent's action completes something in the app (an order placed, a reply sent, a task done), say so in "after" and in the instructions, so the right rows change when it acts. Changes that happen WHEN AN EMAIL IS SENT (mark the order Sent, add the quantity to stock, mark the task Done) go in that email's "updates", never in rows the agent writes while drafting; while drafting it only records what it prepared (e.g. an order row with status Draft). Write it that way in the instructions: "Record each order as Draft. In each email's updates, set that order's status to Sent and add its quantity to the item's stock."
- Use only list keys, fields, upload categories and tools that exist. JSON only.`;

/**
 * Compile a brief (or a change to the current one) into the agent's
 * settings. Returns { patch, brief, facts, refs, missingFiles, after, summary }
 * for the route to apply.
 */
export async function compileBrief(inst, agent, { brief, change } = {}) {
  const current = agent.brief || describeAgent(inst, agent);
  const now = {
    name: agent.name, role: agent.role, brief: current, instructions: agent.instructions,
    automations: automationsOf(agent), facts: agent.facts || [], formats: agent.formatMode === 'custom' ? agent.formats : 'auto',
    autoSend: !!agent.autoSend, writes: agent.writes || [], tools: agent.tools || [],
  };
  const ask = change
    ? `Current agent:\n${JSON.stringify(now)}\n\nChange the user wants: ${String(change).slice(0, 1500)}\n\nRewrite the brief with the change folded in (keep everything else), then set up the agent from it.`
    : `Current agent:\n${JSON.stringify(now)}\n\nNew brief from the user:\n${String(brief).slice(0, 3000)}`;
  const r = await chat({ system: SYSTEM, messages: [{ role: 'user', content: `App:\n${JSON.stringify(appContext(inst, agent))}\n\n${ask}` }], maxTokens: 6000, reasoning: 'low' });
  let spec = null;
  try { spec = JSON.parse(String(r.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { spec = null; }
  if (!spec?.instructions || !spec?.brief) {
    const busy = r.error === 'rate_limited';
    throw Object.assign(new Error(busy ? 'The AI is at its limit right now. Try again in a minute.' : 'I couldn’t turn that brief into an agent. Try saying when it runs, what it does, and what it uses.'), { status: busy ? 503 : 422, expose: true });
  }
  return cleanCompiled(inst, agent, spec);
}

/** Check a compiled spec against the app; drop what doesn't fit. */
export function cleanCompiled(inst, agent, spec) {
  const cols = inst.collections || {};
  const cats = new Set((inst.uploads || []).map(u => u.key));
  const automations = (Array.isArray(spec.automations) ? spec.automations : []).slice(0, 6).map(x => {
    if (!x || typeof x !== 'object') return null;
    const task = String(x.task || '').slice(0, 300);
    if (x.type === 'schedule' && CRON5.test(String(x.cron || '').trim())) return { type: 'schedule', cron: x.cron.trim(), label: String(x.label || x.cron).slice(0, 40), task, on: true };
    if (x.type === 'upload') return { type: 'upload', uploads: (Array.isArray(x.uploads) ? x.uploads : []).filter(k => cats.has(k)), task, on: true };
    if (x.type === 'data') {
      const w = { ...(x.when || {}) };
      const c = cols[w.collection];
      if (!c || !c.fields.includes(w.field) || !OPS.includes(w.op)) return null;
      if (!w.otherField && typeof w.value === 'string' && c.fields.includes(w.value.trim())) { w.otherField = w.value.trim(); delete w.value; }
    // "Runs low" against a constant when the list has its own reorder / minimum field: compare with that field.
    const lvl = c && ['<=', '<'].includes(w.op) && !w.otherField && c.fields.find(f => f !== w.field && /(reorder|minimum|min_|_min$|threshold|par_?level|par$|low_?at)/i.test(f));
    if (lvl && (w.value === undefined || Number(w.value) <= 0 || String(w.value).trim() === '')) { w.otherField = lvl; delete w.value; }
      const when = { collection: w.collection, field: w.field, op: w.op };
      if (w.otherField && c.fields.includes(w.otherField)) when.otherField = w.otherField;
      else if (w.value !== undefined && String(w.value).trim() !== '') when.value = typeof w.value === 'number' ? w.value : String(w.value).slice(0, 60);
      else return null;
      return { type: 'data', when, task, on: true };
    }
    return null;
  }).filter(Boolean);

  // Files: the ones it names, as ids (read in full every run).
  const named = [...new Set([...(Array.isArray(spec.files) ? spec.files : []), ...briefRefs(spec.brief).files])];
  const refs = [...new Set(named.map(n => fileByName(inst, String(n))?.id).filter(Boolean))].slice(0, MAX_REFS);
  const missingFiles = [...new Set([...(Array.isArray(spec.missingFiles) ? spec.missingFiles : []), ...named.filter(n => !fileByName(inst, String(n)))])].map(String).slice(0, 6);

  // Facts: merged with what it already remembers (a blank never wipes a value).
  // A blank "fact" that is really one of the app's lists is the live list instead.
  const isField = (l) => Object.values(inst.collections || {}).some(c => c.fields.some(f => flat(f) === flat(l)));
  const facts = mergeFacts(agent.facts || [], Array.isArray(spec.facts) ? spec.facts : [])
    .filter(f => String(f.value ?? '').trim() || (!listByName(inst, f.label) && !isField(f.label)));
  spec = { ...spec, brief: linkLists(inst, spec.brief, facts) };
  // Every @[fact] in the brief exists as a fact, even before it has a value.
  for (const label of briefRefs(spec.brief).facts) if (!facts.some(f => flat(f.label) === flat(label))) facts.push({ label: label.slice(0, 60), value: '' });

  // "my supplier", "the client", "my coach": the address it writes to is a fact
  // the user can hover to confirm, filled from the app's own contact list.
  let brief = String(spec.brief || '').trim();
  for (const c of contactFacts(inst, brief)) {
    const f = facts.find(x => flat(x.label) === flat(c.label));
    if (!f) facts.push({ label: c.label, value: c.value });
    else if (!f.value) f.value = c.value;
    if (!brief.includes(`@[${c.label}]`)) brief = brief.replace(c.phrase, (m) => `${m} @[${c.label}]`);
  }
  // An address written straight into the brief ("cc my head chef chef@x.com")
  // becomes a fact too, so it's named, hoverable and changeable in one place.
  brief = brief.replace(/(?:\b(?:my|our|the)\s+((?:[a-z]+\s){0,2}?[a-z]+)\s+)?(?:\(|<)?([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?:\)|>)?/gi, (m, who, addr) => {
    const known = facts.find(f => String(f.value).toLowerCase().includes(addr.toLowerCase()));
    const label = known?.label || `${who ? who.charAt(0).toUpperCase() + who.slice(1) : 'Contact'} email`.slice(0, 60);
    if (!known) {
      const same = facts.find(f => flat(f.label) === flat(label));
      if (same) same.value = addr; else facts.push({ label, value: addr });
    }
    return `${who ? m.slice(0, m.toLowerCase().indexOf(who.toLowerCase()) + who.length) + ' ' : ''}@[${label}]`;
  });
  spec = { ...spec, brief };

  const formats = Array.isArray(spec.formats) ? spec.formats.filter(f => FORMATS[f]) : null;
  const allowedTools = toolsFor(inst.integrations);
  const patch = {
    ...(String(spec.name || '').trim() ? { name: String(spec.name).trim().slice(0, 40) } : {}),
    ...(String(spec.role || '').trim() ? { role: String(spec.role).trim().slice(0, 160) } : {}),
    instructions: String(spec.instructions).slice(0, 4000),
    automations,
    ...(formats?.length ? { formatMode: 'custom', formats } : { formatMode: 'auto' }),
    autoSend: spec.autoSend === true,
    writes: (Array.isArray(spec.writes) ? spec.writes : []).filter(k => cols[k]),
    tools: (Array.isArray(spec.tools) ? spec.tools : []).filter(t => allowedTools.includes(t)),
  };
  const after = String(spec.after || '').trim().slice(0, 160);
  const summary = [
    automations.length ? `runs ${joinWords(automations.map(x => x.type === 'schedule' ? x.label.toLowerCase() : x.type === 'data' ? 'when its data changes' : 'when a file arrives'))}` : 'runs when you ask',
    refs.length && `reads ${refs.length} file${refs.length === 1 ? '' : 's'}`,
    facts.length && `remembers ${facts.length} fact${facts.length === 1 ? '' : 's'}`,
    after && after.charAt(0).toLowerCase() + after.slice(1),
  ].filter(Boolean);
  return { patch, brief: markFiles(String(spec.brief).trim(), [...refs.map(id => inst.files.find(f => f.id === id)?.name), ...missingFiles].filter(Boolean)).slice(0, 2000), facts, refs, missingFiles, after, summary: `${patch.name || agent.name} ${joinWords(summary)}.` };
}

/** Make sure each file the brief uses is marked /[name], however the model wrote it. */
function markFiles(brief, names) {
  let out = brief;
  for (const name of [...new Set(names)].sort((a, b) => b.length - a.length)) {
    if (out.includes(`/[${name}]`)) continue;
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[\\s(])\\/?\\[?${esc}\\]?`, 'i');
    out = re.test(out) ? out.replace(re, (m, pre) => `${pre}/[${name}]`) : out;
  }
  return out;
}

const CONTACT = /\b(my|our|the|each|every)\s+(suppliers?|vendors?|clients?|customers?|coach(?:es)?|professors?|teachers?|landlord|manager|boss|accountant|recruiters?|investors?|partners?)\b/i;
const sing = (w) => flat(w).replace(/ies$/, 'y').replace(/(ch|sh|ss|x)es$/, '$1').replace(/([^s])s$/, '$1');

/**
 * Contacts a brief writes to, as facts: { label: "Supplier email", value, phrase }.
 * The value comes from the app's list of them when it has one with an email
 * field: one → "Name <email>", a few → "Name: email; …", many → where it's looked up.
 */
function contactFacts(inst, brief) {
  const m = String(brief).match(CONTACT);
  if (!m) return [];
  const who = sing(m[2]);
  const label = `${who.charAt(0).toUpperCase()}${who.slice(1)} email`;
  let value = '';
  for (const [k, c] of Object.entries(inst.collections || {})) {
    if (sing(k) !== who && sing(c.label) !== who) continue;
    const ef = c.fields.find(f => /e-?mail/i.test(f));
    if (!ef) continue;
    const rows = (inst.data?.[k] || []).filter(r => String(r[ef] || '').includes('@'));
    const nameOf = (r) => r[c.fields.find(f => f !== ef) || c.fields[0]];
    value = rows.length === 1 ? `${nameOf(rows[0])} <${rows[0][ef]}>`
      : rows.length && rows.length <= 4 ? rows.map(r => `${nameOf(r)}: ${r[ef]}`).join('; ')
        : `Each one's address, from ${c.label}${rows.length ? ` (${rows.length} on file)` : ''}`;
    break;
  }
  return [{ label, value, phrase: m[0] }];
}

/** Merge facts by label; a new blank value keeps the old one. */
export function mergeFacts(old = [], next = []) {
  const out = old.map(f => ({ ...f }));
  for (const f of next) {
    const label = String(f?.label || '').trim().slice(0, 60);
    if (!label) continue;
    const value = String(f.value ?? '').trim().slice(0, 500);
    const hit = out.find(x => flat(x.label) === flat(label));
    if (hit) { if (value) hit.value = value; }
    else out.push({ label, value });
  }
  return out.slice(0, MAX_FACTS);
}

/**
 * The node editor changed when the agent runs: rewrite the brief to say so,
 * keeping the rest of the user's words. A brief nobody wrote is simply
 * described again from the settings. Falls back to the old brief on failure.
 */
export async function reviseBrief(inst, agent, change) {
  if (!agent.brief) return undefined;
  const r = await chat({
    system: 'You edit one short plain-language description of an AI agent. Apply the change and keep everything else, including every /[file], #[list] and @[fact] marker, exactly. Return only the new description, no quotes.',
    messages: [{ role: 'user', content: `Description:\n${agent.brief}\n\nChange: ${change}` }], maxTokens: 1500, reasoning: 'low',
  }).catch(() => null);
  const text = String(r?.text || '').trim().replace(/^(description|brief|new description)\s*:\s*/i, '').replace(/^"|"$/g, '').trim();
  return text && text.length > 20 && text.length < 2000 ? linkLists(inst, text, agent.facts) : agent.brief;
}


// Instructions that read like a mechanical procedure with fixed numbers
// ("Reading ≈ 30 min, slides ≈ 20 min… distribute 720 min proportionally")
// make agents shallow: the model follows the formula over any quality rule.
const FORMULAIC = /≈\s*\d+\s*min|\(\s*~?\s*\d+\s*min\s*\)|\b(distribute|allocate)\b[^.]{0,60}\b(proportionally|evenly)\b|\bfetch all records\b|\b\d+\s*min(utes)?\b[^.]{0,40}\b\d+\s*min(utes)?\b/i;
export const looksFormulaic = (text) => FORMULAIC.test(String(text || ''));
// Instructions that stop to ask before doing the work leave the user with nothing.
const ASK_FIRST = /\b(pause|stop|wait)\b[^.]{0,40}\b(ask|request)\b|\bbefore proceeding\b|\bdo not (start|proceed) until\b/i;
export const INSTRUCTIONS_VERSION = 3;
/** Whether an agent's instructions should be rewritten at expert level (once per version). */
// Agents already upgraded under an earlier version are upgraded again; new ones only when they need it.
export const needsUpgrade = (agent) => (agent.expertV || 0) < INSTRUCTIONS_VERSION && (agent.expertV || looksFormulaic(agent.instructions) || ASK_FIRST.test(String(agent.instructions || '')));

/**
 * Rewrite an agent's instructions at expert level, keeping its job, its data
 * and its outputs. Used once on agents built before the builder wrote expert
 * method (and on anything that reads like a formula). Returns the new text, or
 * null when the model didn't give a usable one.
 */
export async function upgradeInstructions(inst, agent) {
  const r = await chat({
    system: `You rewrite one AI agent's instructions so it works like a real expert in its field, not a script. Keep its job, the app data it uses and updates, the outputs it produces, and anything the user explicitly asked for. Replace any fixed numbers or formulas (e.g. "reading ≈ 30 min") with how an expert sizes and orders the work from the actual material, its difficulty, its weight and the time left. Require every step it produces to name the material (exact sections, pages, slides or problem sets ONLY when they come from an uploaded file; otherwise refer to it generically, like "Chapter 4 of your textbook" or "the Chapter 4 slides", and never invent numbers or file names) and the method (active recall, practice with review of every miss, teaching it back…) and what "done" looks like. Tell it to start plans from the current time, respect times and preferences the user gave, protect sleep before a morning deadline, ALWAYS deliver the complete result with what is available first (general knowledge of the subject is fine, marked as such), and only then ask for missing material (slides, notes, syllabus) in one upload request at the end; never reply with only questions or requests. Prioritise what matters most instead of splitting time evenly. 8-14 sentences, plain prose, no preamble. Return only the new instructions.`,
    messages: [{ role: 'user', content: `App: ${inst.name} (${inst.tagline || ''})${inst.goal ? `. Goal: ${inst.goal.title}${inst.goal.date ? ` on ${inst.goal.date}` : ''}` : ''}\nAgent: ${agent.name}, ${agent.role || ''}\nLists it updates: ${(agent.writes || []).join(', ') || 'none'}\n\nCurrent instructions:\n${String(agent.instructions || '').slice(0, 4000)}` }],
    maxTokens: 3000, reasoning: 'low',
  }).catch(() => null);
  const text = String(r?.text || '').trim().replace(/^instructions\s*:\s*/i, '');
  return text.length > 200 && text.length < 5000 ? text : null;
}
