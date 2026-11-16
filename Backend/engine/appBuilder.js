/**
 * "Describe it → Build App".
 *
 * The model designs the whole app around the user's description: the data it
 * tracks (collections and their fields), the upload categories, the agents
 * (what each reads and which collections it fills), the commands, and a
 * dashboard of widgets (data/apps/dashboard.js). Everything it returns is
 * validated against everything else — a widget can only show a collection
 * that exists, a command can only name a real agent — and clamped.
 *
 * With no model configured (or a reply that doesn't describe a working app),
 * keyword routing picks a built-in screen or the generic list instead, so
 * building an app always works.
 */
import { randomUUID } from 'crypto';
import { chat } from '../lib/llm.js';
import { compileGoal, goalFromMission } from './goalCompiler.js';
import { matchPlaybook } from './playbooks.js';
import { wirePipelines } from './pipelines.js';
import { instanceFromApp, cleanGoal, applyGoal, automationsOf } from './appRunner.js';
import { mergeFacts } from './agentBrief.js';
import { FORMATS } from '../data/apps/workflows.js';
import { cleanDashboard, defaultDashboard, mergeCollections, WIDGET_GUIDE } from '../data/apps/dashboard.js';
import { briefFor } from '../learning/brief.js';

import { LOOK_GUIDE, lookFor } from './appLook.js';
import { listAppInstances } from '../data/appStore.js';

// A plain, list-shaped app for anything that isn't close to a built-in.
export const GENERIC_FOUNDATION = {
  id: 'generic', name: 'Custom app', layout: 'generic', icon: 'grid', tint: '#4338ca', category: 'Custom',
  integrations: ['web'],
  uploads: [{ key: 'files', label: 'Files', exts: ['pdf', 'docx', 'txt', 'md', 'csv', 'xlsx'], to: 'Knowledge', importTo: null }],
  collections: { items: { label: 'Items', fields: ['title', 'status', 'note'] } },
  commands: [
    { name: '/add', args: '<item>', description: 'Add an item', example: '/add Follow up with Dana', output: 'Note',
      effect: { type: 'add', collection: 'items', fields: { title: '$args', status: 'Open', note: '' } } },
    { name: '/done', args: '<item>', description: 'Mark an item done', example: '/done Follow up with Dana', output: 'Note',
      effect: { type: 'update', collection: 'items', match: { title: '$args' }, set: { status: 'Done' } } },
  ],
  agents: [],
};

const SYSTEM = `You design small AI apps for Noctus. A user describes what they want; you design the whole app around THEIR work — its own data, its own dashboard, its own agents — and return ONE JSON object and nothing else.

SIZE IT TO THE ASK. When they describe a tool ("a tracker where I can add the position, paste the link, see the emails"), build exactly that tool, simply and well: their columns in their words, the one or two agents for the jobs they named, 4-6 widgets, at most one extra an expert would add. Only an ambitious outcome (land an internship, launch, grow, run an event, get in shape) gets the full system below. A simple app that's obviously right beats a big one that's hard to read.

THINGS THAT HAVE THEIR OWN THINGS. When each item has its own people, files or entries (a listing's contacts and their emails, a client's invoices, a course's assignments, a deal's calls), make the item list the parent and a child list with a "refs" field pointing to it (contacts: {"listing": "listings"}). Clicking an item opens its own page listing its children, where they're added. Work done per item (draft the networking email to this listing's contacts) is an agent command whose argument is the parent's first field, used as the parent table's "rowCommand".

KEEP IT SHORT. Every list's first field is the item's name as the user says it (Position, Company), because it titles the item's page. Agent roles ≤ 10 words. Widget titles 1-3 words. Banner subtitle ≤ 10 words. Readers scan; they don't read.

Start from PURPOSE. Before designing anything, work out:
1. The outcome they want. If they're working toward something with a time ("a tournament in 12 weeks", "launch in March", "exams in May"), that is the app's GOAL: put it in "goal" with its date worked out from today. The whole app then exists to get them there: an agent that plans backward from the date (a phased plan they can add to their calendar), a dashboard that shows how far along they are and what matters this week, and data that measures progress toward it. No stated outcome → "goal": null and the app serves the ongoing job.
2. The jobs to be done: what they'd otherwise do by hand each day or week (log a session, check stock, reorder from suppliers, chase an invoice, study a topic). Each job becomes an agent or a data command; nothing they described is left as manual work.
3. Who does what: give each agent ONE outcome that needs judgement (planning, drafting, analysing, deciding, coaching) and name it for that outcome. Its "role" says exactly what it delivers, starting with a verb ("Emails each supplier the order when stock hits its reorder level", "Builds your 12-week plan back from tournament day"). No vague "assistant" agents.
4. The loop that gets them there. An ambitious outcome ("get me this internship", "run this event", "grow my network", "start this company", "get me in shape for October 18") is a system, not one agent. RESEARCH finds what the outcome needs that the user doesn't have yet (people to contact, firms, roles, venues, sponsors, competitors) with Web search and writes it into a list as rows. PLAN turns the outcome into dated steps. EXECUTE does the work in bulk: one finished, personalised result per person or item (the emails, applications, orders, posts), ready to send with one click. MONITOR compares reality with the plan on a schedule, chases what stalled, re-plans when something slips, and answers "what should I do today?". Give each part that the outcome needs its own agent (up to 6 for a company, event or mission; 2-4 for a personal routine), named for what it delivers ("Sponsor Finder", "Application Writer", "Follow-up Chaser", "Race-week Coach"), never for its part of the loop ("Researcher", "Planner", "Executor", "Monitor"). Let the lists carry the state between them, so each agent picks up where the last one left off.
5. Work done for many at once. When the job is the same for many people or items (outreach to a list, applications to many roles, a message to every sponsor, attendee or client), it goes out in waves: give the waves their own list (e.g. campaigns: name, audience, angle or offer, status) that the people link to with "refs", and a batch command ("each") that does the job for every matching row in one go. The user creates a wave, runs one command, and gets a personalised result for everyone in it.

For example (don't copy it, reason the same way): "I run a restaurant and want an agent for inventory management" → stock tracked by category (Produce, Dairy, Meat, Dry goods…) with quantity, unit, reorder level and supplier; suppliers with contact emails; a spreadsheet upload (or Google Sheets) that imports the stock count; one agent that keeps the stock accurate from the count sheets and flags what's low; one that, the moment an item drops to its reorder level, writes the order email to that item's supplier (the user only presses Send); one that manages the rest (waste, costs, weekly usage, what to prep). The dashboard is built for running the kitchen: what's low right now, stock by category, orders waiting to send.

The point of every app is to save its user time and make their work easier. Design it around the jobs they do each week, and have agents do those jobs end to end:
- Each agent command produces a finished result (the email written to the person, the plan on their calendar, the rows added to their tracker), not advice about what to do.
- Where the next step is sending, scheduling or recording, the agent prepares it for one-click approval ("email" to write the actual email to the right person, "slack" to post, "events" for the calendar, "writes" to update the tracker). The user reviews and presses one button.
- Keep the data they'd need for that (contact emails, dates, amounts) in the collections, so agents can act without asking.
- Automate what should happen by itself: an agent with trigger "data" runs the moment a row meets its condition (stock qty <= reorder_at → email the supplier the order; an invoice's status becomes "Overdue" → chase it). Set "autoSend": true only for routine messages the user would always send unchanged; otherwise they approve with one click.

JSON shape:
{
  "name": "<2-4 words, specific to the user>",
  "tagline": "<one sentence, what it does for them>",
  "goal": { "title": "<the outcome, e.g. Basketball tournament>", "date": "YYYY-MM-DD", "measure": "<how they'll know they're ready, optional>" } | null,
  "icon": "${LOOK_GUIDE.icon}",
  "accent": "${LOOK_GUIDE.accent}",
  "collections": { "<key>": { "label": "<Label>", "fields": ["<snake_case field>", ...], "types": { "<field>": "text"|"number"|"money"|"percent"|"date"|"time"|"status"|"url" },
                   "options": { "<field>": ["<every value it can take>", ...] }, "refs": { "<field>": "<another collection key whose record it names>" } } },
  "starter": { "<collection key>": [ { "<field>": "<value>" } ] },
  "uploads": [ { "key": "<short-id>", "label": "<What kind of file>", "exts": ["pdf","docx","txt","md","csv","xlsx"], "description": "<what it's used for>", "importTo": "<collection key, only for spreadsheets of rows>" | null, "linkTo": "<collection key when each file belongs to one of its records, e.g. lectures → courses, contracts → clients>" | null } ],
  "agents": [ { "key": "<short-id>", "name": "<Name>", "role": "<one line>",
                "brief": "<what it does in plain words, the way the user would say it: when it runs, what it works from, what it delivers, what changes after. Name the app's lists it reads or updates as #[List label] (live: always their current rows) and facts it relies on as @[Label], e.g. 'Whenever an item in #[Stock] drops to its reorder level, write the order to @[Supplier email] for that item's supplier and add it to #[Orders]; once I send it, mark the order Sent.'>",
                "instructions": "<6-10 sentences an expert would write: the job step by step, the checks it makes, what to include, what never to do, what to do when data is missing>",
                "facts": [ {"label": "<something it must always get right, e.g. Supplier email>", "value": "<from the description, else empty>"} ],
                "after": "<what changes in the app once it acts, e.g. Marks the order Sent and adds the quantity to stock>" | "",
                "tools": ["Web search" | "Uploads"],
                "reads": ["<upload category keys this agent needs; [] means all>"],
                "writes": ["<collection keys this agent may add rows to>"],
                "formats": [${Object.keys(FORMATS).map(f => `"${f}"`).join(' | ')}],
                "trigger": { "type": "command" | "upload" | "data", "uploads": ["<category keys that start it>"],
                             "when": { "collection": "<key>", "field": "<field>", "op": "<=" | "<" | ">=" | ">" | "==" | "!=", "otherField": "<field to compare with>" } | { ..., "value": <number or text> } },
                "autoSend": false,
                "tier": "expert" | "fast",
                "then": [{"agent": "<the agent key that picks up after this one>", "when": "rows" | "always", "request": "<what it does with this one's result>"}],
                "schedule": null | { "cron": "<5-field cron>", "label": "<e.g. Mondays 7:00 am>", "task": "<what to do on each run>" } } ],
  "commands": [
    { "name": "/<word>", "args": "<e.g. <topic>>", "description": "<what it does>", "example": "/<word> ...", "agent": "<agent key>", "output": "<Output type, e.g. Briefing>" },
    { "name": "/<word>", "args": "<the wave, e.g. <campaign>>", "description": "<the job, done for every row>", "example": "/<word> ...", "agent": "<agent key>", "output": "<e.g. Emails>",
      "each": { "collection": "<list key of the people or items>", "match": { "<field naming the wave>": "$args" }, "unless": { "<status field>": ["<values that mean it's already done>"] },
                "due": { "field": "<a date field>", "days": <only rows at least this many days old, for follow-ups> } } },
    { "name": "/add", "args": "<field1> | <field2>", "description": "Add a ...", "example": "/add ... | ...", "output": "Note",
      "effect": { "type": "add", "collection": "<key>", "fields": { "<field1>": "$1", "<field2>": "$2" }, "unique": "<field or omit>" } },
    { "name": "/done", "args": "<field1>", "description": "...", "example": "...", "output": "Note",
      "effect": { "type": "update", "collection": "<key>", "match": { "<field1>": "$1" }, "set": { "status": "Done" } } }
  ],
  "widgets": [ ... ]
}

${WIDGET_GUIDE}

Rules:
- 1-4 collections that hold exactly what this user tracks, with fields that fit it (numbers as number types so charts and totals work).
- Per-person or per-item work is a batch command ("each"): its agent writes one personalised result per matching row, all in one output (a campaign's emails together, with Send all). "match" keeps the rows the argument names ("$args"), "unless" skips rows already done, "due" keeps rows whose date is at least N days old. Such lists carry what the job needs: email, a status with options (New, Emailed, Followed up, Replied, Meeting booked, Not interested), last contacted, and a notes or hook field.
- Follow-ups run themselves: the chasing agent gets a daily schedule and a batch with "due" (Emailed, 3+ days), and stops at rows that replied.
- Research agents (Web search) write what they find as rows (name, company, role, public email, why they fit), not only prose. Watching over time: a daily run that adds new findings and updates a repeat's row (evidence count +1, last seen, source) instead of duplicating it.
- "Is this worth doing?" (a market, an opportunity, competing with a company) gets a decision memo: thesis, evidence, counterevidence, unknowns, wedge, cheapest experiments, sources; plus the companies or people to contact as rows.
- Things to build (landing page, waitlist, event or sign-up page, clickable prototype) are an agent's job with the "page" format; its form fills one of the lists (waitlist, attendees, testers).
- The overseer has /today: today's exact actions in order from the data, re-planned when reality moved. Money goals: it answers "can I afford this?" by the effect on the goal.
- Agents end results with next steps (the "steps" format, using the app's commands) so the user presses Go for the next stage.
- Outreach agents' instructions carry the craft: under 120 words, open with one specific thing about the person, one line on who the user is, one small ask, a plain short subject; follow-ups 2-4 lines adding something new.
- Emails and posts are results (Send / Send all), never rows: no drafts or messages list. With waves, the dashboard has a form to create one, the launch command, and a board of people by status.

- Make entering data picking, not typing: every field with a fixed set of values (urgency, status, priority, type, stage, yes/no) gets "options" listing them (e.g. urgency: ["Urgent","Soon","Normal","Not urgent"]); every field that names a record in another collection gets "refs" (an assignment's course → "courses"); dates are "date" and times of day "time".
- "starter" holds ONLY rows the user actually gave in their description (their tickers, their courses...), with ONLY the values they gave: "I hold NVDA" is {"ticker":"NVDA"} with shares, cost and dates left out (the user fills them in). Never invent sample rows or numbers; omit it otherwise.
- 1-4 upload categories, named for the files this user will really upload. Agents read documents and spreadsheets only (pdf, docx, txt, md, csv, xlsx): never make categories for videos, audio or photos. Spreadsheets of rows (a stock count, a transactions export, a roster) get "importTo" so each upload updates that collection.
- Dates: today is given with the request. Examples and dates you write are real upcoming dates from today, never past years.
- Never make an agent for what a button already does: recording a row is a data command (an "effect", no AI), and sending is the Send button on the email the drafting agent wrote. So no "Logger", "Sender" or "Updater of one field" agents; spend agents on work that needs thinking. When the user names several jobs (tracking, ordering, managing), each of those gets its own agent.
- Round out the team with one overseer when the app keeps ongoing data: it reviews everything on a weekly schedule, spots what needs attention (waste, costs, slipping progress, risks) and says exactly what to do next. For a business this is the "management" agent; for a goal it's the coach checking progress against the plan.
- Every agent is one connected part of the app: what it produces lands in the lists ("writes"), and what its action completes is in "after" (sending the order marks it Sent and tops up stock; answering a request marks it Done), so the dashboard is always right without the user updating it by hand.
- Agent commands take arguments that name something the app stores, written as that field's name (<course>, <name>, <date>), never ids the data doesn't have.
- 1-6 agents (keep it to what the outcome needs), 2-10 commands. Every agent command names one of your agent keys. Data commands use an effect instead of an agent; in effects, $1, $2... are the parts of the arguments separated by " | ", and $args is all of it.
- An agent that turns uploads or research into rows lists those collections in "writes".
- Agent instructions carry expert method, not formulas: never hard-code things like "reading ≈ 30 min, slides ≈ 20 min". Say how an expert sizes and orders the work from the user's actual material (length, difficulty, weight, weak spots), what each step must name (sections, pages, slides, the activity, what done looks like), and to ask for missing material (slides, notes, syllabus) rather than guess.
- An agent that makes a plan or schedule writes it into the app's schedule list, starting from the current time, and each new plan replaces the old one, so the dashboard always shows the latest plan.
- Make each agent a specialist with one clear job and expert-level instructions (what a great coach, analyst, recruiter or tutor would do, the checks it makes, the traps it avoids). Write instructions as the work to deliver ("write the follow-up email to the client's contact…"), not as tips.
- Give each agent the formats that fit what it delivers: "email" when it writes to someone (the email goes to that person, ready to send), "slack" to post to a team, "events" for plans and schedules with dates (added to the calendar in one click), "quiz" or "flashcards" for anything studied or practised, "chart" for numbers, "checklist" for steps.
- Name commands after outcomes ("/follow-up <client>", "/apply <company>", "/plan week"). A command can have both an effect and an agent when doing the job also changes the data (e.g. /apply moves the application to Applied and writes the application).
- When files belong to one of the user's records (a lecture to a course, a contract to a client), set "linkTo" so each upload is matched to its record.
- Only add a schedule when the description asks for something recurring ("every Monday", "each morning"), or when the goal needs a regular check-in (a Sunday plan for the week ahead).
- Data triggers fire on a meaningful condition in the data (qty <= reorder_at, status == "Overdue", score < target), never on dates alone.
- Every data command's args list its parts in order, separated by " | ", with the same names as the fields ("<date> | <type> | <minutes>"); the app shows them to the user as a form with dropdowns, so keep names clear.
- With a goal, the second widget is {"type":"goal"} with the planning command, and the KPIs measure progress toward it (sessions this week, weekly minutes vs target, practice scores).
- 4-8 widgets designed for this user: lead with the numbers they care about (kpis), then their main data in the best shape (a board for stages, a chart for numbers over time, a table for records), an actions widget with their most useful commands, and a latest widget so results show on the dashboard.
IMPACT AT SCALE (what separates a system from a chatbot):
- Agents do the whole job at volume, not one item: a research agent finds 15-30 real targets per run and writes each as a row; a drafting agent writes one finished piece for EVERY matching row (a batch command); a scanner covers the whole universe.
- Chain them into a pipeline with "then", so the goal moves without the user pressing buttons: research → produce for each → review or check (e.g. Lead Finder then Outreach Writer then nothing; Signal Scanner then Portfolio Manager then Risk Manager). Use "when": "rows" when the next step only makes sense if this one added rows. The first agent of the pipeline has a schedule, so the whole pipeline runs by itself on that schedule. Never chain in a loop.
- Every pipeline ends in something the user approves or acts on in one click (emails to send, tickets to approve, a plan on the calendar), never in a report nobody acts on.
- "tier": "expert" for agents whose judgement decides the outcome (trade or investment decisions, risk, strategy, research synthesis, legal or medical-grade analysis, plans that everything else follows); they run on the strongest model. "fast" for routine drafting, sorting, summaries and logging. Usually 1-3 expert agents.
- Plain, direct English.

Before you answer, check your design:
- Is any job done for many people or items (write to each, apply to each, research each)? Then a command has "each" on that list, and its agent writes one result per row.
- If work goes out in waves, the people or items list has a field naming their wave, with "refs" to the waves list, and the batch command's "match" uses that field.
- Nothing that should happen by itself (follow-ups, chasing, re-planning) waits for the user to type a command.`;

function safeJson(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'agent';

const EXTS = ['pdf', 'docx', 'txt', 'md', 'csv', 'xlsx', 'xls', 'json', 'html'];
const CRON = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/;
const TOKEN_OR_TEXT = (v) => typeof v === 'string' ? v.slice(0, 80) : typeof v === 'number' ? String(v) : '';

/**
 * Carry a model's field options and record links onto the merged collections
 * (mergeCollections keeps fields and types; these ride alongside). Options are
 * short strings; a ref must name another collection. Existing ones are kept.
 */
export function attachChoices(collections, proposed) {
  if (!proposed || typeof proposed !== 'object') return collections;
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30);
  for (const [rawKey, def] of Object.entries(proposed)) {
    const col = collections[norm(rawKey)];
    if (!col || !def || typeof def !== 'object') continue;
    for (const [rf, list] of Object.entries(def.options || {})) {
      const f = norm(rf);
      if (!col.fields.includes(f) || !Array.isArray(list)) continue;
      const opts = [...new Set(list.map(v => String(v).trim().slice(0, 40)).filter(Boolean))].slice(0, 12);
      if (opts.length >= 2) col.options = { ...(col.options || {}), [f]: opts };
    }
    for (const [rf, target] of Object.entries(def.refs || {})) {
      const f = norm(rf), t = norm(target);
      if (col.fields.includes(f) && collections[t] && t !== norm(rawKey)) col.refs = { ...(col.refs || {}), [f]: t };
    }
  }
  return collections;
}

/** Upload categories: the kinds of file this app sorts uploads into. */
export function cleanUploads(list, collections) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 6).map(u => {
    const key = slug(u?.key || u?.label);
    if (!u || seen.has(key)) return null;
    seen.add(key);
    const exts = (Array.isArray(u.exts) ? u.exts : []).map(e => String(e).toLowerCase().replace(/^\./, '')).filter(e => EXTS.includes(e));
    return {
      key, label: String(u.label || key).slice(0, 40),
      exts: exts.length ? [...new Set(exts)] : ['pdf', 'docx', 'txt', 'md'],
      to: String(u.description || u.to || 'Knowledge').slice(0, 80),
      importTo: collections[u.importTo] ? u.importTo : null,
      ...(collections[u.linkTo] ? { linkTo: u.linkTo } : {}),
      ...(u.from ? { from: String(u.from).slice(0, 20) } : {}),
    };
  }).filter(Boolean);
}

/** A data command's effect, checked against the app's collections. */
function cleanEffect(e, collections) {
  if (!e || typeof e !== 'object' || !collections[e.collection]) return null;
  const fields = collections[e.collection].fields;
  const pick = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => fields.includes(k)).map(([k, v]) => [k, TOKEN_OR_TEXT(v)]));
  if (e.type === 'add') {
    const f = pick(e.fields);
    if (!Object.keys(f).length) return null;
    // The first field is what "Added X" names, so make it the one filled from the arguments.
    const ordered = Object.fromEntries(Object.entries(f).sort(([, a], [, b]) => (/\$/.test(b) ? 1 : 0) - (/\$/.test(a) ? 1 : 0)));
    return { type: 'add', collection: e.collection, fields: ordered, ...(fields.includes(e.unique) ? { unique: e.unique } : {}) };
  }
  if (e.type === 'update' || e.type === 'remove') {
    const match = pick(e.match);
    if (Object.keys(match).length !== 1) return null;
    return { type: e.type, collection: e.collection, match, ...(e.type === 'update' ? { set: pick(e.set) } : {}) };
  }
  return null;
}

/**
 * A batch command's rows ("each"), checked against its collection: which
 * rows it names ("match", "$args" for the argument), which it skips as done
 * ("unless"), a condition ("when"), and how old a date must be ("due").
 */
function cleanEach(e, collections) {
  const col = e && typeof e === 'object' && collections[e.collection];
  if (!col) return null;
  const has = (f) => col.fields.includes(f);
  const out = { collection: e.collection };
  const match = Object.fromEntries(Object.entries(e.match || {}).filter(([f]) => has(f)).map(([f, v]) => [f, TOKEN_OR_TEXT(v)]).filter(([, v]) => v));
  if (Object.keys(match).length) out.match = match;
  const unless = Object.fromEntries(Object.entries(e.unless || {}).filter(([f]) => has(f))
    .map(([f, v]) => [f, (Array.isArray(v) ? v : [v]).map(TOKEN_OR_TEXT).filter(Boolean).slice(0, 8)]).filter(([, v]) => v.length));
  if (Object.keys(unless).length) out.unless = unless;
  const w = e.when;
  if (w && has(w.field) && ['<=', '<', '>=', '>', '==', '!='].includes(w.op) && (has(w.otherField) || (w.value !== undefined && String(w.value).trim() !== ''))) {
    out.when = { field: w.field, op: w.op, ...(has(w.otherField) ? { otherField: w.otherField } : { value: w.value }) };
  }
  if (e.due && has(e.due.field) && Number(e.due.days) > 0) out.due = { field: e.due.field, days: Math.min(365, Math.round(Number(e.due.days))) };
  return out;
}

// Agents that only do what a button already does (Send, record a row).
const BUTTON_JOB = /\b(sender|logger|recorder)\b/i;

/** Validate the model's agents/commands against each other and the app; drop what doesn't fit. */
export function cleanSpec(spec, { collections = {}, uploads = [], agentKeys = [] } = {}) {
  const catKeys = new Set(uploads.map(u => u.key));
  const agents = (Array.isArray(spec?.agents) ? spec.agents : []).slice(0, 6).map(a => {
    const s = a.schedule && typeof a.schedule === 'object' && CRON.test(String(a.schedule.cron || '').trim()) ? a.schedule : null;
    const upTrig = a.trigger?.type === 'upload' ? (Array.isArray(a.trigger.uploads) ? a.trigger.uploads : []).map(slug).filter(k => catKeys.has(k)) : null;
    // A data trigger must point at a real collection, field and comparison.
    const w = a.trigger?.type === 'data' ? { ...(a.trigger.when || {}) } : null;
    const wc = w && collections[w.collection];
    // "qty <= reorder_level" written as a value is a comparison with that field.
    if (wc && !w.otherField && typeof w.value === 'string' && wc.fields.includes(w.value.trim())) { w.otherField = w.value.trim(); delete w.value; }
    // "Runs low" against a constant when the list has its own reorder / minimum field: compare with that field.
    const lvl = wc && ['<=', '<'].includes(w.op) && !w.otherField && wc.fields.find(f => f !== w.field && /(reorder|minimum|min_|_min$|threshold|par_?level|par$|low_?at)/i.test(f));
    if (lvl && (w.value === undefined || Number(w.value) <= 0 || String(w.value).trim() === '')) { w.otherField = lvl; delete w.value; }
    // A date isn't a condition ("date >= today-7" fires on nothing useful): that's a schedule's job.
    // So is anything an agent on a schedule watches: a follow-up that also fired on "status == Emailed"
    // would chase people the moment the first email went out.
    const when = !s && wc && wc.fields.includes(w.field) && wc.types?.[w.field] !== 'date' && !/date|_on$|_at$/i.test(w.field) && ['<=', '<', '>=', '>', '==', '!='].includes(w.op)
      && (wc.fields.includes(w.otherField) || (w.value !== undefined && String(w.value).trim() !== ''))
      ? { collection: w.collection, field: w.field, op: w.op, ...(wc.fields.includes(w.otherField) ? { otherField: w.otherField } : { value: w.value }) } : null;
    return {
      key: slug(a.key || a.name), name: String(a.name || 'Agent').slice(0, 40), role: String(a.role || '').slice(0, 120),
      model: 'auto', enabled: true,
      // Agents whose judgement decides outcomes run on the strongest model the plan allows.
      ...(a.tier === 'expert' ? { tier: 'expert' } : {}),
      instructions: String(a.instructions || '').slice(0, a.tier === 'expert' ? 6000 : 2000),
      tools: (Array.isArray(a.tools) ? a.tools : []).map(String).filter(t => /^(Web search|Uploads|Knowledge)$/.test(t)).slice(0, 4),
      reads: (Array.isArray(a.reads) ? a.reads : []).map(slug).filter(k => catKeys.has(k)),
      formats: (Array.isArray(a.formats) ? a.formats : []).filter(f => FORMATS[f]),
      memory: [],
      writes: (Array.isArray(a.writes) ? a.writes : []).filter(k => collections[k]),
      // Its plain-words brief, the facts it relies on, and what changes after it acts.
      ...(String(a.brief || '').trim() ? { brief: String(a.brief).trim().slice(0, 2000) } : {}),
      facts: mergeFacts([], (Array.isArray(a.facts) ? a.facts : []).map(f => ({ label: f?.label, value: f?.value }))),
      ...(String(a.after || '').trim() ? { after: String(a.after).trim().slice(0, 160) } : {}),
      // A schedule the user described is one they asked for, so it starts on.
      autoSend: a.autoSend === true,
      // Pipelines: who picks up after this agent (validated against the app's agents below).
      ...(Array.isArray(a.then) && a.then.length ? { then: a.then.slice(0, 3).map(t => (typeof t === 'string' ? { agent: slug(t) } : { agent: slug(t?.agent || ''), ...(t?.when === 'rows' ? { when: 'rows' } : {}), ...(t?.request ? { request: String(t.request).slice(0, 300) } : {}) })).filter(t => t.agent) } : {}),
      trigger: { type: when ? 'data' : upTrig ? 'upload' : 'command', ...(when ? { when } : {}), ...(upTrig?.length ? { uploads: upTrig } : {}),
        ...(s ? { schedule: { cron: s.cron.trim(), label: String(s.label || s.cron).slice(0, 40), task: String(s.task || '').slice(0, 300), on: true } } : {}) },
    };
  }).filter(a => a.instructions && !BUTTON_JOB.test(a.name));
  const keys = new Set([...agents.map(a => a.key), ...agentKeys]);
  for (const a of agents) if (a.then) { a.then = a.then.filter(t => keys.has(t.agent) && t.agent !== a.key); if (!a.then.length) delete a.then; }
  const seen = new Set();
  const commands = (Array.isArray(spec?.commands) ? spec.commands : []).slice(0, 10).map(c => {
    const cmd = {
      name: '/' + slug(String(c.name || '').replace(/^\//, '')),
      args: String(c.args || '').slice(0, 160), description: String(c.description || '').slice(0, 120),
      example: String(c.example || '').slice(0, 100), output: String(c.output || 'Output').slice(0, 30),
    };
    if (seen.has(cmd.name) || cmd.name.length < 2) return null;
    const effect = c.effect ? cleanEffect(c.effect, collections) : null;
    if (effect) cmd.effect = effect;
    if (c.agent && keys.has(slug(c.agent))) cmd.agent = slug(c.agent);
    if (!cmd.effect && !cmd.agent) return null;
    // A batch command: its agent does the job once per row ("/launch <campaign>").
    const each = cmd.agent ? cleanEach(c.each, collections) : null;
    if (each) cmd.each = each;
    if (!cmd.example.startsWith(cmd.name)) cmd.example = cmd.name;
    seen.add(cmd.name);
    return cmd;
  }).filter(Boolean);
  writesFromBriefs(agents, collections);
  promoteBatches(agents, commands, collections);
  timeBatches(agents, commands, collections);
  return { agents, commands };
}

// Statuses that mean someone is finished with: never chase them again.
const STOPPED = /repl|meeting|booked|call|interview|not interested|declin|closed|done|won|lost|unsub|bounced|opt/i;

/**
 * A batch that waits on time ("due": a follow-up 3+ days after the last
 * email) runs by itself every weekday morning, and never reaches rows that
 * are already finished (replied, booked, not interested…), whatever the
 * design left out.
 */
// Statuses that mean someone was already contacted (or is finished with): a launch never emails them again.
const CONTACTED = /email|contact|sent|reach|follow|repl|meeting|booked|call|interview|demo|signed|customer|paid|churn|not interested|declin|closed|won|lost|unsub|bounced/i;

function timeBatches(agents, commands, collections) {
  // An outreach launch ("/outreach <campaign>") skips everyone already contacted.
  for (const cmd of commands) {
    if (!cmd.each || cmd.each.due) continue;
    const a = agents.find(x => x.key === cmd.agent);
    if (!/\b(write|writes|draft|drafts|compose|composes|send|sends|email|emails)\b[^.]{0,50}\bemails?\b|\boutreach\b/i.test(`${a?.brief || ''} ${a?.role || ''}`)) continue;
    const col = collections[cmd.each.collection];
    const sf = col?.fields.find(f => /status|stage/.test(f));
    const done = (col?.options?.[sf] || []).filter(o => CONTACTED.test(o));
    if (sf && done.length && !cmd.each.match?.[sf]) cmd.each.unless = { ...(cmd.each.unless || {}), [sf]: [...new Set([...(cmd.each.unless?.[sf] || []), ...done])] };
  }
  for (const cmd of commands) {
    if (!cmd.each?.due) continue;
    const col = collections[cmd.each.collection];
    const statusField = col?.fields.find(f => /status|stage/.test(f));
    const stop = (col?.options?.[statusField] || []).filter(o => STOPPED.test(o));
    if (statusField && stop.length) cmd.each.unless = { ...(cmd.each.unless || {}), [statusField]: [...new Set([...(cmd.each.unless?.[statusField] || []), ...stop])] };
    const a = agents.find(x => x.key === cmd.agent);
    if (a && !a.trigger.schedule) {
      a.trigger = { ...a.trigger, schedule: { cron: '0 9 * * 1-5', label: 'Weekdays 9:00 am', task: `${cmd.description || 'Do the follow-ups that are due'} (${cmd.name})`, on: true } };
    }
  }
}

const sing = (w) => String(w || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/ies$/, 'y').replace(/(ch|sh|ss|x)es$/, '$1').replace(/([^s])s$/, '$1');

/**
 * An agent whose brief says it works through all of a list's rows ("reads
 * all #[Prospects] with wave = <campaign> and status New") gets a batch
 * command even when the design left "each" out: the argument narrows to the
 * field it names, and a status the brief names keeps only those rows.
 */
// A brief that produces one result per row: "For each I draft…", "one email per prospect".
const PER_ROW = /\b(for each|for every|each (?:one|row|of them|person|contact|prospect|lead|item|client|applicant)|one \w+ (?:per|for each|for every))\b/i;
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * An agent whose own brief fills a list ("…builds #[Market Opportunities]",
 * "adds them to Prospects") may write to it, even when the design left
 * "writes" empty: otherwise what it finds never lands in the app.
 */
function writesFromBriefs(agents, collections) {
  const FILLS = /\b(build|builds|add|adds|write|writes|fill|fills|log|logs|record|records|create|creates|update|updates|keep|keeps|put|puts|save|saves)\b/i;
  for (const a of agents) {
    const text = `${a.brief || ''} ${a.role || ''}`;
    if (!FILLS.test(text)) continue;
    for (const [k, c] of Object.entries(collections)) {
      if (a.writes.includes(k)) continue;
      const named = text.includes(`#[${c.label}]`) || new RegExp(`\\b(?:into|to|in|onto)\\s+(?:the\\s+|your\\s+|my\\s+)?(?:#\\[)?${esc(c.label)}\\b`, 'i').test(text);
      if (named) a.writes.push(k);
    }
  }
}

function promoteBatches(agents, commands, collections) {
  const byLabel = (l) => Object.keys(collections).find(k => sing(collections[k].label) === sing(l) || sing(k) === sing(l));
  const eachFor = (agent, args = '') => {
    const brief = agent?.brief || '';
    // Finding new rows (research) isn't working through existing ones.
    if ((agent.tools || []).includes('Web search') && /\b(search|find|finds|discover)/i.test(brief)) return null;
    const key = byLabel(brief.match(/#\[([^\]]+)\]/)?.[1]);
    if (!key) return null;
    // Per row: the brief says so ("for each"), or it writes emails to the people in a list that has their addresses.
    const writesEmails = /\b(write|writes|draft|drafts|compose|composes|send|sends)\b[^.]{0,50}\bemails?\b/i.test(`${brief} ${agent.role || ''}`);
    if (!PER_ROW.test(brief) && !(writesEmails && collections[key].fields.some(f => /e-?mail/i.test(f)))) return null;
    const col = collections[key];
    const each = { collection: key };
    // "/write <campaign>" → the field that names a campaign (wave, campaign, campaign_id…).
    const arg = (String(args).match(/<([^>]+)>/) || [])[1];
    const field = arg && col.fields.find(f => sing(f) === sing(arg) || (col.refs?.[f] && (sing(col.refs[f]) === sing(arg) || sing(collections[col.refs[f]]?.label) === sing(arg))));
    if (field) each.match = { [field]: '$args' };
    // "…whose status is “New”" → only rows still in that status.
    const statusField = col.fields.find(f => /status|stage/.test(f));
    const named = (col.options?.[statusField] || []).find(o => new RegExp(`\\b(status|stage)\\b[^.]{0,20}?["“'‘]?${esc(o)}\\b`, 'i').test(brief));
    if (named) each.match = { ...(each.match || {}), [statusField]: named };
    // "…last_contacted 5+ days ago" → only rows whose date is at least that old.
    const days = Number(brief.match(/(\d+)\s*(?:\+\s*)?days?/i)?.[1]);
    const dateField = col.fields.find(f => (col.types?.[f] === 'date' || /date|_on$|_at$|^last_/.test(f)) && new RegExp(esc(f).replace(/_/g, '[_ ]'), 'i').test(brief));
    if (days > 0 && dateField) each.due = { field: dateField, days: Math.min(365, days) };
    return each;
  };
  for (const cmd of commands) {
    if (cmd.each || !cmd.agent) continue;
    const each = eachFor(agents.find(a => a.key === cmd.agent), cmd.args);
    if (each) cmd.each = each;
  }
  // A scheduled per-row agent (a daily follow-up) gets its own batch command,
  // which its scheduled runs work through.
  for (const a of agents) {
    if (!a.trigger?.schedule || commands.some(c => c.agent === a.key && c.each) || commands.length >= 10) continue;
    const each = eachFor(a);
    if (!each) continue;
    const name = '/' + slug(a.name.replace(/\b(agent|chaser|writer|bot)\b/ig, '')).slice(0, 20);
    if (commands.some(c => c.name === name)) continue;
    commands.push({ name, args: '', description: a.role || `Run ${a.name} now`, example: name, output: 'Output', agent: a.key, each });
  }
}

/** A field named after another list (wave → waves, course → courses) names one of its records. */
function linkRefs(collections) {
  for (const [k, c] of Object.entries(collections)) {
    for (const f of c.fields) {
      if (c.refs?.[f]) continue;
      const target = Object.keys(collections).find(k2 => k2 !== k && (sing(k2) === sing(f) || sing(collections[k2].label) === sing(f) || sing(f) === `${sing(k2)}ref` || sing(f) === `${sing(k2)}id`));
      if (target) c.refs = { ...(c.refs || {}), [f]: target };
    }
  }
  return collections;
}

/** Rows the user gave in their description, shaped to the collection. */
function cleanStarter(starter, collections) {
  const data = {};
  for (const [k, col] of Object.entries(collections)) {
    const rows = Array.isArray(starter?.[k]) ? starter[k] : [];
    data[k] = rows.slice(0, 30).map(r => Object.fromEntries(col.fields.map(f => [f, r?.[f] === undefined ? '' : typeof r[f] === 'number' ? r[f] : String(r[f]).slice(0, 200)])));
  }
  return data;
}

// The accounts an app works with, from what the user described and what its
// agents do: named ones ("my Shopify store", "QuickBooks") and the ones its
// jobs need (outreach sends through Gmail, plans land on the calendar).
const WANTS = [
  ['shopify', /\bshopify|online store|e-?commerce|abandoned cart/i],
  ['quickbooks', /\bquickbooks|bookkeep|accounting|\bbooks\b/i],
  ['stripe', /\bstripe\b|payments? (?:data|revenue)|\bmrr\b|\barr\b/i],
  ['hubspot', /\bhubspot\b/i],
  ['slack', /\bslack\b/i],
  ['gmail', /\bemail|outreach|cold|follow[- ]?up|inbox|recruit|sponsor|prospect/i],
  ['gcal', /\bcalendar|schedul|plan|tournament|exam|midterm|training|week/i],
  ['gsheets', /\bgoogle sheets?|spreadsheet/i],
  ['edgar', /\bsec\b|filings?|10-?k|10-?q|public compan/i],
  ['scholar', /\bpapers?|literature|academic|scholar/i],
  ['rss', /\brss\b|newsletters? to (?:watch|read)|news feed/i],
];
function integrationsFor(text, agents = []) {
  const said = `${text} ${agents.map(a => `${a.role} ${a.brief || ''} ${(a.formats || []).join(' ')}`).join(' ')}`;
  return ['web', ...WANTS.filter(([, re]) => re.test(said)).map(([k]) => k)];
}

const TODAY_TASK = "Today's exact actions, in order, from the app's data and the calendar: what to do, who to contact, what to send, what's due, and what slipped since yesterday, each one line with how long it takes. If reality has moved away from the plan (missed sessions, no replies, a new deadline), re-plan and say what changed.";

/**
 * "What should I do today?" is answered before it's asked: the agent that owns
 * /today (goal apps get one on their planner) runs every weekday morning, and
 * its latest brief sits near the top of the dashboard.
 */
function dailyBrief(inst) {
  let cmd = inst.commands.find(c => c.agent && /^\/(today|daily|brief|next|morning)\b/.test(c.name));
  if (!cmd && inst.goal && inst.agents.length && inst.commands.length < 10) {
    const a = inst.agents.find(x => /plan|coach|strateg|schedul|overse|manag/i.test(`${x.name} ${x.role}`)) || inst.agents[0];
    cmd = { name: '/today', args: '', description: 'Today’s exact actions, from where things stand', example: '/today', output: 'Today', agent: a.key };
    inst.commands.push(cmd);
  }
  const a = cmd && inst.agents.find(x => x.key === cmd.agent);
  if (!a) return;
  const autos = automationsOf(a);
  if (!autos.some(x => x.type === 'schedule' && /\s(\*|1-5)$/.test(String(x.cron).trim()) && /^\S+\s+\S+\s+\*\s+\*/.test(String(x.cron).trim()))) {
    a.automations = [...autos, { id: 'today', type: 'schedule', cron: '0 7 * * 1-5', label: 'Weekdays 7:00 am', task: TODAY_TASK, on: true }];
  }
  if (!inst.dashboard.some(w => w.type === 'latest' && w.agent === a.key)) {
    const at = inst.dashboard.findIndex(w => !['banner', 'goal', 'kpis'].includes(w.type));
    inst.dashboard.splice(at < 0 ? inst.dashboard.length : at, 0, { id: `today-${a.key}`.slice(0, 24), type: 'latest', title: 'Today', agent: a.key, cols: 4 });
  }
}

function readmeFor(inst, text, mission = null) {
  const cols = Object.values(inst.collections || {});
  // The plan it was built to (the compiled mission): every job, by stage, so it's clear what the app covers.
  const system = mission?.jobs?.length ? `\n\n## The system\n${mission.jobs.map(j => `- **${j.stage || 'job'}**: ${j.job}${j.produces ? ` → ${j.produces}` : ''}${j.when && j.when !== 'on request' ? ` (${j.when})` : ''}`).join('\n')}` : '';
  return `## What it does\n${inst.tagline || text}\n\n## Built from\n> ${text}${system}\n\n## Agents\n${inst.agents.map(a => `- **${a.name}**: ${a.role}`).join('\n')}`
    + (cols.length ? `\n\n## What it tracks\n${cols.map(c => `- **${c.label}**: ${c.fields.join(', ')}`).join('\n')}` : '')
    + (inst.uploads?.length ? `\n\n## What to upload\n${inst.uploads.map(u => `- **${u.label}** (${u.exts.join(', ')}): ${u.to}`).join('\n')}` : '');
}

/** Does the request name a time ("by March", "in 12 weeks", "Dec 12", "this summer", "2027")? */
const mentionsTime = (t) => /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b|\bmay \d|\b\d{1,2}[/-]\d{1,2}\b|\b20\d\d\b|\b(by|before|until|within|in) (the )?(next )?\d*\s*(day|week|month|year|summer|fall|autumn|winter|spring|semester|term)s?\b|\b(this|next) (week|month|summer|fall|winter|spring|semester|term|year)\b|\b(tomorrow|deadline|due)\b/i.test(String(t || ''));

// Added on the second try, after a reply that was cut off or didn't parse.
const COMPACT = '\n\nKeep the JSON compact: at most 2 collections, 3 agents with instructions of 2-4 sentences, 6 commands and 8 widgets. Return only the JSON object.';

const exposed = (status, message) => Object.assign(new Error(message), { status, expose: true });

/**
 * Ask the model to design the app. Its thinking shares the output budget
 * with the JSON (a long think used to cut the JSON off mid-way), so it runs
 * with low reasoning effort and room to spare; a reply that's still cut off
 * or unusable gets one retry asking for a compact app. If that fails too, it
 * throws an error the build page shows, never a blank placeholder app.
 */
/**
 * An expert playbook (engine/playbooks.js) tailored to the request: one quick call fills
 * in the name, mandate, starting universe and limits; the team, lists and dashboard are
 * the practitioner's, cleaned like any design.
 */
async function designFromPlaybook(pb, text, today, mission) {
  const r = await chat({ system: `You tailor an expert ${pb.label} template to a request. Return ONE JSON object and nothing else:\n${pb.tailor}`, messages: [{ role: 'user', content: `Today is ${today}.\n\n${text}` }], maxTokens: 2500, reasoning: 'low' }).catch(() => null);
  const t = safeJson(r?.text) || {};
  const spec = structuredClone(pb.spec);
  spec.name = String(t.name || pb.label).slice(0, 48);
  spec.tagline = String(t.tagline || '').slice(0, 140) || undefined;
  spec.goal = t.goal?.title ? t.goal : pb.defaultGoal || null;
  spec.playbook = pb.id;
  // The playbook's own path and scorecard, around their goal.
  if (pb.mission && spec.goal) {
    const facts = Object.entries(t.facts || {}).filter(([, v]) => String(v || '').trim()).map(([k, v]) => `${k}: ${v}`);
    mission = { ...structuredClone(pb.mission), outcome: spec.goal.title, objective: spec.goal.measure ? `${spec.goal.title}: ${spec.goal.measure}` : spec.goal.title,
      deadline: null, constraints: facts, compiledAt: new Date().toISOString() };
  }
  // The mandate every agent works to: the playbook's own fields (audience, ask, weekly volume…), in words.
  const extra = Object.entries(t).filter(([k, v]) => !['name', 'tagline', 'goal', 'universe', 'facts', 'mandate'].includes(k) && v !== null && v !== '' && typeof v !== 'object')
    .map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)}: ${v}`);
  const mandate = [String(t.mandate || '').trim(), ...extra].filter(Boolean).join('. ').slice(0, 900);
  for (const a of spec.agents) {
    if (mandate) a.instructions = `MANDATE: ${mandate}\n\n${a.instructions}`;
    a.facts = (a.facts || []).map(f => ({ ...f, value: String(t.facts?.[f.label] || f.value || '').slice(0, 120) }));
  }
  // The tickers they named, then the expert's picks for the mandate (marked as suggestions).
  const named = new Set((text.match(/\b[A-Z]{1,5}(?:[.-][A-Z]{1,4})?\b/g) || []).map(x => x.toUpperCase()));
  const universe = [...new Set((Array.isArray(t.universe) ? t.universe : []).map(x => String(x).trim().toUpperCase().replace(/[^A-Z0-9.\-=^]/g, '')).filter(Boolean))].slice(0, 25);
  if (universe.length && spec.collections.universe) spec.starter = { universe: universe.map(x => ({ ticker: x, status: 'Watching', notes: named.has(x) ? '' : 'Suggested for the mandate' })) };
  // A practitioner's lists keep every field they need (a trade ticket has 18).
  const collections = attachChoices(mergeCollections({}, spec.collections, { maxFields: 20 }), spec.collections);
  linkRefs(collections);
  const uploads = cleanUploads(spec.uploads, collections);
  const { agents, commands } = cleanSpec(spec, { collections, uploads });
  return { spec, collections, uploads, agents, commands, mission };
}

async function designApp(uid, text) {
  const today = new Date().toLocaleDateString('en-CA');
  // A domain with an expert playbook (a trading desk…) starts from the practitioner's team.
  const pb = matchPlaybook(text);
  if (pb) return designFromPlaybook(pb, text, today, pb.mission ? null : await compileGoal(text, { today }).catch(() => null));
  // GOAL COMPILER (engine/goalCompiler.js): the mission the app is built and run against,
  // compiled while what Noctus has learned about apps like this is read.
  const [brief, mission] = await Promise.all([briefFor(uid, text), compileGoal(text, { today })]);
  const plan = mission ? `\n\nTHE MISSION (compiled from their objective). Build the system that pursues it:
- Cover every job: each becomes an agent, an agent command, a batch, a schedule or a data command. Merge related jobs into one agent so there are at most 6 agents.
- Every metric must be measurable from your lists: a list and fields it can be counted or summed from (a date field on anything logged over time).
- The goal is the mission's outcome and deadline; the dashboard shows progress on the metrics.
${JSON.stringify({ outcome: mission.outcome, deadline: mission.deadline, objective: mission.objective, metrics: mission.metrics, milestones: mission.milestones.map(m => `${m.title}${m.by ? ` (by ${m.by})` : ''}`), constraints: mission.constraints, jobs: mission.jobs, lists: mission.lists, inputs: mission.inputs })}` : '';
  let last = null;
  for (const attempt of [0, 1]) {
    last = await chat({ system: SYSTEM, messages: [{ role: 'user', content: `Today is ${today}.\n\n${text}${plan}${brief}${attempt ? COMPACT : ''}` }], maxTokens: 10000, reasoning: 'low' });
    const spec = safeJson(last.text);
    const collections = attachChoices(mergeCollections({}, spec?.collections), spec?.collections);
    // Emails and messages are results (with Send / Send all), not rows: a list
    // that would store them as drafts goes, and agents write the emails instead.
    for (const [k, c] of Object.entries(collections)) {
      if (Object.keys(collections).length > 1 && c.fields.includes('body') && c.fields.some(f => /subject|message|draft/.test(f))) delete collections[k];
    }
    linkRefs(collections);
    const uploads = cleanUploads(spec?.uploads, collections);
    const { agents, commands } = cleanSpec(spec, { collections, uploads });
    // A goal needs a regular look at reality against the plan: when the design
    // left every agent waiting for a command, the planner checks in on Sundays.
    if (spec?.goal && agents.length && !agents.some(a => a.trigger.schedule)) {
      const a = agents.find(x => /plan|coach|schedul/i.test(`${x.name} ${x.role}`)) || agents[0];
      a.trigger = { ...a.trigger, schedule: { cron: '0 18 * * 0', label: 'Sundays 6:00 pm', task: 'Look at last week against the plan: what got done, what was missed and why. Then re-plan the week ahead from where things actually stand, and say the one thing that matters most this week.', on: true } };
    }
    if (spec && agents.length && Object.keys(collections).length) {
      // The team, wired into pipelines that run at volume by themselves (engine/pipelines.js).
      await wirePipelines(agents, collections, `${text}${mission?.objective ? `\nObjective: ${mission.objective}` : ''}`).catch(e => console.warn('[build] pipelines skipped:', e.message));
      return { spec, collections, uploads, agents, commands, mission };
    }
    console.warn(`[build] attempt ${attempt + 1} unusable: provider=${last.provider} finish=${last.finish} error=${last.error || '-'} chars=${last.text.length} parsed=${!!spec}`);
    // Retrying can't help when there is no model, or every provider is rate-limited.
    if (last.error === 'none' || last.error === 'rate_limited') break;
  }
  if (last?.error === 'none') throw exposed(503, 'App building needs an AI provider. Add GROQ_API_KEY or GEMINI_API_KEY to the backend .env.');
  if (last?.error === 'rate_limited') throw exposed(503, 'The AI is at its limit right now. Wait a minute, then try again.');
  throw exposed(502, 'I couldn’t turn that into an app this time. Try again, or add a little detail: what you want to track and what you want done for you.');
}

/**
 * Build an app instance for `uid` from a description. Returns
 * { instance, foundation, usedModel }.
 */
export async function buildAppFromDescription(uid, prompt, { timezone } = {}) {
  const text = String(prompt || '').trim();

  // Their other apps (for a look that doesn't repeat one) are read while the app is designed.
  const [{ spec, collections, uploads, agents, commands, mission }, others] = await Promise.all([designApp(uid, text), listAppInstances(uid).catch(() => [])]);

  // A look that suits the subject and doesn't repeat one of the user's other apps.
  const look = lookFor({ spec, text: `${spec.name || ''} ${text}`, others });

  const inst = instanceFromApp({
    id: `built-${randomUUID().slice(0, 8)}`, name: String(spec.name || 'My app').slice(0, 48), by: null, builtin: false,
    icon: look.icon, tint: look.tint,
    category: 'Custom', layout: 'generic', tagline: String(spec.tagline || text).slice(0, 140),
    integrations: integrationsFor(`${text} ${spec.tagline || ''}`, agents),
    uploads: uploads.length ? uploads : GENERIC_FOUNDATION.uploads.map(u => ({ ...u })),
    collections, commands, agents,
  }, uid, { timezone, prompt: text });
  inst.basedOn = null;
  // Every app pursues something: a goal with a date, or an ongoing problem kept under control.
  const goal = cleanGoal(spec.goal, inst) || cleanGoal(goalFromMission(mission), inst);
  // A date only when they gave one: an invented deadline adds a countdown and a daily brief nobody asked for.
  if (goal?.date && !mentionsTime(text)) delete goal.date;
  if (goal) inst.goal = goal;
  if (mission) inst.mission = { ...mission, forGoal: goal?.title || null, v: 2 };
  if (spec.playbook) inst.playbook = spec.playbook;
  inst.data = cleanStarter(spec.starter, collections);
  inst.dashboard = cleanDashboard(spec.widgets, inst);
  if (inst.dashboard.length < 2) inst.dashboard = defaultDashboard(inst);
  // A daily brief for a goal with a date; a simple tool doesn't need a morning agenda.
  if (inst.goal?.date) dailyBrief(inst);
  // Every dashboard can run the app's commands and shows what the agents made,
  // even when the design left those out.
  for (const type of ['actions', 'latest']) {
    const w = !inst.dashboard.some(x => x.type === type) && defaultDashboard(inst).find(x => x.type === type);
    if (w) inst.dashboard.push({ ...w, id: `w${inst.dashboard.length + 1}` });
  }
  if (inst.goal) applyGoal(inst, inst.goal);   // a goal always shows on the dashboard
  inst.readme = readmeFor(inst, text, mission);
  return { instance: inst, foundation: 'custom', usedModel: true };
}
