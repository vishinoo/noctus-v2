/**
 * Noctus 2 app API.
 *
 * Catalogue (Explore)
 *   GET    /api/apps/catalog                 built-in + published apps, with stats
 *   GET    /api/apps/catalog/:appId          one app's details page
 *   POST   /api/apps/catalog/:appId/like     toggle like
 *   POST   /api/apps/catalog/:appId/add      add it: a user-owned instance
 *   GET    /api/apps/templates               the launcher's /slash templates
 *   POST   /api/apps/build                   describe → build an app
 *
 * My apps
 *   GET    /api/apps                         my instances
 *   GET    /api/apps/:id                     one instance, with integrations + outputs
 *   PATCH  /api/apps/:id                     rename / restyle
 *   DELETE /api/apps/:id
 *   POST   /api/apps/:id/commands            { text } → effect and/or agent run
 *   POST   /api/apps/:id/clear-sample        drop the built-in sample rows
 *   PUT    /api/apps/:id/data/:collection    replace a collection's rows (board moves, edits)
 *   PUT    /api/apps/:id/dashboard           { widgets } — reorder / resize / remove by hand
 *   POST   /api/apps/:id/dashboard/edit      { request } — change it in plain words (Indy)
 *   PUT    /api/apps/:id/integrations        { keys } — which integrations the app uses
 *   PUT    /api/apps/:id/uploads             { uploads } — the upload categories
 *   PUT    /api/apps/:id/categories          { basis?, items?, reset? } — the app's sections
 *
 * Agents
 *   POST   /api/apps/:id/agents              add an agent
 *   PATCH  /api/apps/:id/agents/:key         enabled / model / instructions / schedule /
 *                                            reads / writes / tools / trigger / deliver
 *   DELETE /api/apps/:id/agents/:key
 *   PUT    /api/apps/:id/agents/:key/workflow  save a graph edited in the node editor
 *   POST   /api/apps/:id/agents/:key/run     { request } → run now
 *
 * Files and outputs
 *   POST   /api/apps/:id/files               multipart: file, uploadKey
 *   PATCH  /api/apps/:id/files/:fileId       { uploadKey } — move a file to another category
 *   DELETE /api/apps/:id/files/:fileId
 *   GET    /api/apps/:id/outputs             newest first
 *   GET    /api/apps/:id/outputs/:oid
 *   DELETE /api/apps/:id/outputs/:oid
 *   POST   /api/apps/:id/outputs/:oid/email  send it to yourself (or { to })
 *   POST   /api/apps/:id/outputs/:oid/act    { kind: email|slack, index, payload } — carry out
 *                                            something the agent prepared (send the email to
 *                                            the person, post the message) and record it
 *
 * Publishing, profile, Indy, usage
 *   POST   /api/apps/:id/publish             { name, tagline, visibility }
 *
 * Live data and practice
 *   GET    /api/apps/market/search?q=        ticker search (Yahoo Finance)
 *   POST   /api/apps/:id/market/refresh      fill names, prices and moves on ticker rows
 *   POST   /api/apps/:id/practice            { question, good, answer } → feedback on a practice answer
 *   GET    /api/apps/me/profile   PATCH /api/apps/me/profile
 *   POST   /api/apps/indy                    { message, instanceId?, history? }
 *   GET    /api/apps/me/usage
 */
import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { verifyToken } from '../middleware/auth.js';
import { BUILTIN_APPS, BUILTIN_APPS_BY_ID, TEMPLATE_COMMANDS, LINKS } from '../data/apps/catalog.js';
import { describeIntegrations, APP_INTEGRATIONS, toolsFor, appIntegrationKeys } from '../data/apps/integrations.js';
import { syncAgentWorkflow, buildAgentWorkflow, scheduleFromTrigger, FORMATS, mainAiNode, OUTPUT_STYLE } from '../data/apps/workflows.js';
import { cleanDashboard, dashboardOf } from '../data/apps/dashboard.js';
import {
  listPublishedApps, getPublishedApp, savePublishedApp, deletePublishedApp, getAppStats, bumpAppStat,
  getLikedAppIds, setAppLike, listAppInstances, getAppInstance, putAppInstance, deleteAppInstance,
  listAppOutputs, outputStatsByApp, getAppOutput, putAppOutput, deleteAppOutput, countRunsSince, putKnowledge, deleteKnowledge,
} from '../data/appStore.js';
import { getConnectedBindings } from '../data/credentials.js';
import { getSubscription, getUser, upsertUser } from '../data/store.js';
import { fsGetUser, fsUpsertUser } from '../data/fileStore.js';
import { extractFileText, SUPPORTED_KNOWLEDGE_EXTS } from '../lib/extractFileText.js';
import { importRows } from '../lib/tableImport.js';
import { completeChat, parseActions } from '../lib/llm.js';
import {
  instanceFromApp, runCommand, runAgent, onUpload, appMemoryId, deliverByEmail, FREE_RUNS_PER_MONTH, formatsOf, addToCalendar, checkWatches, describeWhen, automationsOf,
  askApp, goalView, cleanGoal, applyGoal, applyUpdates, actionBlocks, ensureDataCommands, reviseOutput,
} from '../engine/appRunner.js';
import { buildAppFromDescription, cleanUploads } from '../engine/appBuilder.js';
import { sendEmailAs, postToSlack } from '../engine/appActions.js';
import { searchSymbols, tickerField, enrichRows } from '../lib/market.js';
import { categoriesView, cleanCategories } from '../engine/categories.js';
import { sheetCsvUrl, syncSheet, syncSheets } from '../engine/sheets.js';
import { editDashboard, classifyUpload, detectRef, linkTargets } from '../engine/appEditor.js';
import { compileBrief, describeAgent, reviseBrief, mergeFacts, linkLists, listByName, MAX_REFS, MAX_FACTS } from '../engine/agentBrief.js';
import { pageBlocks, pageUrl } from './pages.js';
import { editData } from '../engine/dataEditor.js';
import { rememberFrom } from '../engine/userMemory.js';

export const appRoutes = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

const DEV_UID = 'dev-user-123';
const MODELS = ['auto', 'claude-opus-5-5', 'claude-sonnet-5', 'claude-haiku-4-5-20251001'];

// ── helpers ───────────────────────────────────────────────────────────────────

function send(res, err) {
  const status = err.status || 500;
  if (status >= 500) console.error('[apps] error:', err);
  // `expose` marks a 5xx whose message is safe and useful to show ("The AI is busy…").
  res.status(status).json({ error: status >= 500 && !err.expose ? 'Something went wrong.' : err.message, requiresPayment: err.requiresPayment || undefined, notConnected: err.notConnected || undefined, needsProfile: err.needsProfile || undefined });
}
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => send(res, err));
const notFound = () => Object.assign(new Error('Not found'), { status: 404 });

async function ownInstance(req) {
  const inst = await getAppInstance(req.params.id);
  if (!inst || inst.uid !== req.user.uid) throw notFound();
  return upgradeInstance(inst);
}

/**
 * Apps added before a feature existed get it on read: record links on
 * built-in upload categories (a lecture belongs to a course).
 */
export function upgradeInstance(inst) {
  ensureDataCommands(inst);   // every list can be added to from "/"
  const links = LINKS[inst.appId] || LINKS[inst.basedOn?.id];
  if (links && !inst.linksUpgraded) {
    for (const u of inst.uploads || []) if (links[u.key] && !u.linkTo && inst.collections?.[links[u.key]]) u.linkTo = links[u.key];
    inst.linksUpgraded = true;
  }
  return inst;
}

/** A record a file in `category` may belong to, looked up by its id: { ref, col } or null. */
function findRecord(inst, category, ref) {
  for (const col of linkTargets(inst, category)) {
    const id = inst.collections[col].fields[0];
    if ((inst.data?.[col] || []).some(r => String(r[id]) === String(ref))) return { ref: String(ref), col };
  }
  // Or one of the app's categories (Produce, a course…): filed there from its page.
  const cat = categoriesView(inst).items.find(x => x.key === String(ref));
  return cat ? { ref: cat.key, col: '@category' } : null;
}

async function profileOf(uid) {
  const u = uid === DEV_UID ? fsGetUser(uid) : await getUser(uid).catch(() => null);
  return u || {};
}
async function saveProfile(uid, patch) {
  return uid === DEV_UID ? fsUpsertUser(uid, patch) : upsertUser(uid, patch);
}
const handleFrom = (user, fallbackEmail) =>
  user?.handle || String(user?.email || fallbackEmail || 'you').split('@')[0].toLowerCase().replace(/[^a-z0-9._]/g, '') || 'you';

/** The card an app shows on Explore / the launcher. */
function summary(app, stats = {}) {
  const s = stats[app.id] || {};
  const base = app.stats || {};
  return {
    id: app.id, name: app.name, by: app.by, icon: app.icon, tint: app.tint, category: app.category,
    tagline: app.tagline, builtin: !!app.builtin, template: app.template || null, layout: app.layout,
    adds: (base.adds || 0) + (s.adds || 0), likes: (base.likes || 0) + (s.likes || 0), runs: (base.runs || 0) + (s.runs || 0),
    agents: (app.agents || []).length, commands: (app.commands || []).length,
    basedOn: app.basedOn || null,
  };
}

/** Full details for the listing page — no workflows, no data. */
function details(app, stats) {
  return {
    ...summary(app, stats),
    readme: app.readme || '',
    integrations: app.integrations || [],
    uploads: (app.uploads || []).map(u => ({ key: u.key, label: u.label, exts: u.exts, to: u.to })),
    commands: (app.commands || []).map(c => ({ name: c.name, args: c.args, description: c.description, example: c.example, agent: c.agent || null, output: c.output })),
    agents: (app.agents || []).map(a => ({ key: a.key, name: a.name, role: a.role, model: a.model || 'auto', trigger: a.trigger, tools: a.tools || [] })),
    visibility: app.visibility || 'public',
    updatedAt: app.updatedAt || null,
  };
}

async function findApp(appId, uid) {
  return BUILTIN_APPS_BY_ID.get(appId) || await getPublishedApp(appId).then(a =>
    a && (a.visibility !== 'private' || a.ownerUid === uid) ? a : null);
}

/** What the app page needs: the instance, its integrations' real state, outputs. */
export async function instanceView(inst) {
  const [bindings, outputs] = await Promise.all([
    getConnectedBindings(inst.uid).catch(() => []),
    listAppOutputs(inst, 60),
  ]);
  return {
    // Jobs and the loop's undo history (before/after rows) are served by GET /:id/loop, not on every view.
    instance: { ...inst, jobs: undefined, loop: inst.loop && { ...inst.loop, changes: (inst.loop.changes || []).map(({ parts, ...c }) => c) }, dashboard: dashboardOf(inst), agents: inst.agents.map(a => ({ ...a, formats: formatsOf(inst, a), formatMode: a.formatMode || 'auto',
      // Every agent reads as plain words: its own brief, or one written from its settings.
      // The app's lists in it show as live #[List] references (older briefs included),
      // and a blank "fact" that is really a list isn't offered for filling in.
      brief: linkLists(inst, a.brief || describeAgent(inst, a), a.facts), briefWritten: !!a.brief,
      facts: (a.facts || []).filter(f => String(f.value ?? '').trim() || (!listByName(inst, f.label)
        && !Object.values(inst.collections || {}).some(c => c.fields.some(x => x.replace(/_/g, '').toLowerCase() === String(f.label).replace(/[\s_]/g, '').toLowerCase())))),
      // The graph the node editor opens is always the agent as it is now (unless hand-edited there).
      workflow: a.customWorkflow && a.workflow?.nodes?.length ? a.workflow : buildAgentWorkflow(a, inst),
      automations: automationsOf(a).map(x => x.type === 'data' ? { ...x, text: describeWhen(inst, x.when) } : x) })) },
    // Per upload category, the collections its files can be matched to.
    linkTargets: Object.fromEntries((inst.uploads || []).map(u => [u.key, linkTargets(inst, u)])),
    categories: categoriesView(inst),
    goal: goalView(inst),
    tools: toolsFor(inst.integrations),
    formats: Object.fromEntries(Object.entries(FORMATS).map(([k, f]) => [k, { label: f.label, help: f.help, group: f.group }])),
    // Only what this app uses (worked out from its agents, so edits by Indy show up), plus what the user added.
    integrations: (() => { const { keys, need } = appIntegrationKeys(inst); return describeIntegrations(keys, bindings).map(x => ({ ...x, needed: need.has(x.key) })); })(),
    // Everything an app could use, for the Integrations section's "Add" list.
    availableIntegrations: describeIntegrations(Object.keys(APP_INTEGRATIONS), bindings),
    outputs: listedOutputs(outputs),
  };
}

/**
 * Results as a list: the full text only where the page shows it (the newest few, and each
 * agent's latest for its dashboard widget); the rest carry a preview. Opening a result
 * fetches it whole (GET /:id/outputs/:oid), so the page loads a fraction of the bytes.
 */
export function listedOutputs(outputs) {
  const agents = new Set();
  return outputs.map((o, i) => {
    const latestOfAgent = o.agentKey && !agents.has(o.agentKey);
    if (o.agentKey) agents.add(o.agentKey);
    return i < 5 || latestOfAgent || o.status === 'running' ? o : { ...o, body: String(o.body || '').slice(0, 600), trimmed: true };
  });
}
const badRequest = (msg) => Object.assign(new Error(msg), { status: 400 });

// ── Catalogue ─────────────────────────────────────────────────────────────────

appRoutes.get('/catalog', verifyToken, wrap(async (req, res) => {
  const [published, stats, liked, mine] = await Promise.all([
    listPublishedApps(req.user.uid), getAppStats(), getLikedAppIds(req.user.uid), listAppInstances(req.user.uid),
  ]);
  const addedFrom = Object.fromEntries(mine.map(i => [i.appId, i.instanceId]));
  // Retired built-ins stay resolvable (apps people added keep working) but leave Explore.
  const apps = [...BUILTIN_APPS.filter(a => a.listed !== false), ...published].map(a => ({
    ...summary(a, stats), liked: liked.includes(a.id), addedInstanceId: addedFrom[a.id] || null,
  }));
  res.json({ apps });
}));

appRoutes.get('/catalog/:appId', verifyToken, wrap(async (req, res) => {
  const app = await findApp(req.params.appId, req.user.uid);
  if (!app) throw notFound();
  const [stats, liked, mine] = await Promise.all([getAppStats(), getLikedAppIds(req.user.uid), listAppInstances(req.user.uid)]);
  res.json({ app: { ...details(app, stats), liked: liked.includes(app.id), addedInstanceId: mine.find(i => i.appId === app.id)?.instanceId || null } });
}));

appRoutes.post('/catalog/:appId/like', verifyToken, wrap(async (req, res) => {
  const app = await findApp(req.params.appId, req.user.uid);
  if (!app) throw notFound();
  const liked = await getLikedAppIds(req.user.uid);
  const on = !liked.includes(app.id);
  await setAppLike(req.user.uid, app.id, on);
  await bumpAppStat(app.id, 'likes', on ? 1 : -1, req.user.uid);
  res.json({ liked: on });
}));

appRoutes.post('/catalog/:appId/add', verifyToken, wrap(async (req, res) => {
  const app = await findApp(req.params.appId, req.user.uid);
  if (!app) throw notFound();
  const inst = await putAppInstance(instanceFromApp(app, req.user.uid, { timezone: req.body?.timezone || null }));
  await bumpAppStat(app.id, 'adds', 1, req.user.uid).catch(() => {});
  res.status(201).json(await instanceView(inst));
}));

appRoutes.get('/templates', verifyToken, (req, res) => {
  res.json({ templates: Object.entries(TEMPLATE_COMMANDS).map(([cmd, id]) => {
    const a = BUILTIN_APPS_BY_ID.get(id);
    return { command: cmd, appId: id, name: a.name, tagline: a.tagline, icon: a.icon, tint: a.tint };
  }) });
});

appRoutes.post('/build', verifyToken, wrap(async (req, res) => {
  const prompt = String(req.body?.prompt || '').trim();
  if (prompt.length < 3) throw Object.assign(new Error('Describe what you want the app to do.'), { status: 400 });
  if (prompt.length > 2000) throw Object.assign(new Error('Keep the description under 2,000 characters.'), { status: 400 });
  const { instance, foundation, usedModel } = await buildAppFromDescription(req.user.uid, prompt, { timezone: req.body?.timezone });
  const saved = await putAppInstance(instance);
  res.status(201).json({ ...(await instanceView(saved)), foundation, usedModel });
}));

// ── Profile + usage (before /:id so "me" isn't read as an id) ─────────────────

appRoutes.get('/me/profile', verifyToken, wrap(async (req, res) => {
  const [user, mine, published] = await Promise.all([
    profileOf(req.user.uid), listAppInstances(req.user.uid), listPublishedApps(req.user.uid),
  ]);
  const stats = await getAppStats();
  const own = published.filter(a => a.ownerUid === req.user.uid).map(a => ({ ...summary(a, stats), visibility: a.visibility }));
  res.json({ profile: {
    name: user.name || req.user.name || '', email: req.user.email, handle: handleFrom(user, req.user.email), bio: user.bio || '',
    plan: user.plan || 'free', apps: mine.length, published: own,
    likesReceived: own.reduce((n, a) => n + a.likes, 0),
  } });
}));

appRoutes.patch('/me/profile', verifyToken, wrap(async (req, res) => {
  const patch = {};
  if (typeof req.body?.handle === 'string') {
    const h = req.body.handle.trim().toLowerCase();
    if (!/^[a-z0-9._]{2,24}$/.test(h)) throw Object.assign(new Error('Usernames are 2-24 characters: letters, numbers, dots and underscores.'), { status: 400 });
    patch.handle = h;
  }
  if (typeof req.body?.bio === 'string') patch.bio = req.body.bio.trim().slice(0, 160);
  if (typeof req.body?.name === 'string') patch.name = req.body.name.trim().slice(0, 60);
  await saveProfile(req.user.uid, patch);
  res.json({ ok: true });
}));

appRoutes.get('/market/search', verifyToken, wrap(async (req, res) => {
  res.json({ results: await searchSymbols(req.query.q) });
}));

appRoutes.get('/me/usage', verifyToken, wrap(async (req, res) => {
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const [used, sub] = await Promise.all([countRunsSince(req.user.uid, monthStart.toISOString()), getSubscription(req.user.uid).catch(() => null)]);
  res.json({ runsThisMonth: used, freeRunsPerMonth: FREE_RUNS_PER_MONTH, hasPaymentMethod: !!sub?.hasPaymentMethod });
}));

// ── Indy ──────────────────────────────────────────────────────────────────────

const INDY_SYSTEM = `You are Indy, the assistant inside Noctus. Noctus is where people build AI apps for their work: each app has agents, a command set, uploads and outputs.
Be brief and warm: one to three sentences. Never invent results, numbers or files. When you take an action, say what you're doing in plain words.

You can act by ending your reply with a JSON block in a \`\`\`json fence containing an array of actions:
- {"type":"run_command","command":"/name args"}   run one of the current app's commands (only commands listed below)
- {"type":"open","target":"settings"|"agents"|"files"|"outputs"}   open part of the current app
- {"type":"edit_data","request":"<the change, in full>"}   change the app's DATA: the rows in its lists ("make the schedule start at 3", "move chapter 7 first", "update my sessions with the new plan", "mark these done"). Use this whenever the user wants the values on the dashboard to change. It can read the newest result, so "use the new plan" works.
- {"type":"edit_dashboard","request":"<the change, in full>"}   change the dashboard's LAYOUT only: add, remove, move or resize widgets, retitle them, or add fields to track. It never changes any values, so never use it when the user wants their data or plan changed.
- {"type":"edit_agent","agent":"<agent name>","request":"<the change, in full>"}   change one agent: when it runs, what it does, the files it reads, facts it remembers (e.g. "the supplier email is x@y.com"), how it delivers, what it updates. It's folded into the agent's plain-words brief, so write it the way the user said it.
- {"type":"add_agent","name":"<Name>","role":"<one line>","brief":"<what it does in plain words: when it runs, what it reads, what it delivers, what happens after>","command":"<one word, optional>"}   add a new agent to the current app, fully set up from the brief.
- {"type":"build_app","prompt":"<description>"}   build a new app (only when not inside an app, or the user asks for a new one)
- {"type":"navigate","to":"explore"|"home"|"apps"|"billing"|"integrations"}
Only include actions the user asked for or clearly wants. No action is fine.
Think about what they actually want done. "Start at 3", "use the new plan", "it isn't showing" are about their data, so change the data (edit_data) and, if the plan itself should be redone, run the agent that makes it. When you say something changed, it must be what your action does.`;

const WHERE = {
  dashboard: 'looking at its dashboard',
  agents: 'in Settings → Agents',
  integrations: 'in Settings → Integrations',
  files: 'in Settings → Uploads & files',
  commands: 'in Settings → Commands',
  sharing: 'in Settings → Sharing',
};

function appContext(inst, outputs, ctx = {}) {
  if (!inst) return `The user is not inside an app right now${ctx.page ? ` (they're on ${ctx.page})` : ''}.`;
  const open = ctx.outputId && outputs.find(o => o.outputId === ctx.outputId);
  const counts = Object.entries(inst.data || {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.length : 0}`).join(', ');
  return [
    `The user is inside the app "${inst.name}" (${inst.tagline || ''}).`,
    `Commands:\n${inst.commands.map(c => `- ${c.name} ${c.args || ''}: ${c.description}`).join('\n')}`,
    `Agents: ${inst.agents.map(a => `${a.name} (${a.enabled === false ? 'off' : 'on'}${automationsOf(a).map(x => `; ${x.on === false ? 'paused: ' : ''}${x.type === 'schedule' ? x.label : x.type === 'data' ? `when ${describeWhen(inst, x.when)}` : 'on upload'}`).join('')})`).join('; ')}`,
    `Data: ${counts || 'empty'}. Files uploaded: ${inst.files?.length || 0}.`,
    `Dashboard widgets: ${dashboardOf(inst).map(w => `${w.type}${w.title ? ` "${w.title}"` : ''}`).join(', ')}.`,
    `Upload categories: ${(inst.uploads || []).map(u => u.label).join(', ') || 'none'}.`,
    `Recent outputs: ${outputs.slice(0, 5).map(o => `${o.title} (${o.status})`).join('; ') || 'none yet'}.`,
    `Right now they are ${WHERE[ctx.where] || WHERE.dashboard}${ctx.agent ? `, with the agent "${ctx.agent}" open` : ''}.`,
    open ? `They have the output "${open.title}" open. Its text:\n${String(open.body || '').slice(0, 3000)}` : '',
    'When they ask to change something without naming it, they mean what they are looking at.',
  ].filter(Boolean).join('\n');
}

/** Used when no model is configured: match plain words to a command. */
function indyFallback(inst, message) {
  const low = message.toLowerCase();
  if (inst) {
    if (/dashboard|widget|chart|graph|column|board|kpi|layout/.test(low)) return { reply: 'Changing the dashboard.', actions: [{ type: 'edit_dashboard', request: message }] };
    const hit = inst.commands.find(c => low.includes(c.name.slice(1))
      || c.description.toLowerCase().split(/\W+/).filter(w => w.length > 5).some(w => low.includes(w)));
    if (hit) return { reply: `On it. Running ${hit.example}.`, actions: [{ type: 'run_command', command: hit.example }] };
    if (/agent|model|setting/.test(low)) return { reply: `Opening ${inst.name}’s agents.`, actions: [{ type: 'open', target: 'agents' }] };
    return { reply: `I can run any of ${inst.name}’s commands: ${inst.commands.slice(0, 4).map(c => c.name).join(', ')}.`, actions: [] };
  }
  if (/explore|popular|find an app/.test(low)) return { reply: 'Opening Explore.', actions: [{ type: 'navigate', to: 'explore' }] };
  return { reply: 'Tell me what you want the app to do and I’ll build it.', actions: message.length > 12 ? [{ type: 'build_app', prompt: message }] : [] };
}

appRoutes.post('/indy', verifyToken, (req, res) => indy(req, res).catch(err => {
  console.error('[apps] indy error:', err);
  res.status(500).json({ error: 'Indy hit a problem answering that. Try again.' });
}));

async function indy(req, res) {
  const message = String(req.body?.message || '').trim().slice(0, 2000);
  if (!message) return res.status(400).json({ error: 'Say something to Indy.' });
  let inst = null, outputs = [];
  if (req.body?.instanceId) {
    inst = await getAppInstance(req.body.instanceId);
    if (!inst || inst.uid !== req.user.uid) inst = null;
    else { upgradeInstance(inst); outputs = await listAppOutputs(inst, 10); }
  }
  const history = (Array.isArray(req.body?.history) ? req.body.history : []).slice(-10)
    .filter(m => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));
  const ctx = req.body?.context && typeof req.body.context === 'object' ? req.body.context : {};
  const raw = await completeChat({
    system: `${INDY_SYSTEM}\n\n${appContext(inst, outputs, ctx)}`,
    messages: [...history, { role: 'user', content: message }], maxTokens: 500,
  }).catch(() => '');
  if (!raw) return res.json(await withDashboardEdit(inst, indyFallback(inst, message)));
  const { text, actions } = parseActions(raw);
  // Only let through commands that really exist in this app.
  const safe = actions.filter(a => a.type !== 'run_command'
    || (inst && inst.commands.some(c => String(a.command || '').toLowerCase().startsWith(c.name))));
  res.json(await withDashboardEdit(inst, { reply: text || 'Done.', actions: safe }));
}

/**
 * Indy's dashboard edits happen here, in the same request, so the reply can
 * say what actually changed and the app page gets the new view at once.
 */
async function withDashboardEdit(inst, result) {
  const CHANGES = ['edit_dashboard', 'edit_agent', 'add_agent', 'edit_data'];
  const changes = result.actions.filter(a => CHANGES.includes(a.type));
  if (!changes.length) return result;
  const actions = result.actions.filter(a => !CHANGES.includes(a.type));
  if (!inst) return { reply: 'Open an app first, then tell me what to change in it.', actions };
  const said = [];
  let next = inst;
  for (const c of changes.slice(0, 3)) {
    try {
      if (c.type === 'edit_data') {
        const r = await editData(next, c.request || '');
        next = r.instance; said.push(r.summary);
      } else if (c.type === 'edit_dashboard') {
        const r = await editDashboard(next, c.request || '');
        next = r.instance; said.push(r.summary);
      } else if (c.type === 'edit_agent') {
        // Folded into the agent's brief and compiled, so brief, settings and graph stay one.
        const ref = String(c.agent || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const target = next.agents.find(x => [x.key, x.name].some(v => String(v).toLowerCase().replace(/[^a-z0-9]/g, '') === ref))
          || next.agents.find(x => ref && String(x.name).toLowerCase().replace(/[^a-z0-9]/g, '').includes(ref)) || (next.agents.length === 1 ? next.agents[0] : null);
        if (!target) throw Object.assign(new Error(`Which agent? This app has ${next.agents.map(x => x.name).join(', ')}.`), { status: 422 });
        const r = await compileBrief(next, target, { change: c.request || '' });
        const a = applyBrief(next, target.key, r);
        said.push(`Updated ${a.name}: ${r.summary}${r.facts.some(f => !f.value) ? ` It still needs ${r.facts.filter(f => !f.value).map(f => f.label).join(', ')}.` : ''}`);
        actions.push({ type: 'open', target: 'agents', agent: a.key });
      } else if (c.type === 'add_agent') {
        let a = createAgent(next, { ...c, instructions: c.instructions || c.brief || c.role });
        // An agent Indy adds from a brief is set up in full, the same as one written in Settings.
        if (c.brief) a = applyBrief(next, a.key, await compileBrief(next, a, { brief: c.brief }));
        said.push(`Added ${a.name}${next.commands.some(x => x.agent === a.key) ? ` (run it with ${next.commands.find(x => x.agent === a.key).name})` : ''}.`);
        actions.push({ type: 'open', target: 'agents', agent: a.key });
      }
    } catch (err) {
      said.push(err.status && err.status < 500 ? err.message : 'One change didn’t go through. Try again in a moment.');
    }
  }
  if (next !== inst || changes.some(c => c.type !== 'edit_dashboard')) {
    const view = await instanceView(await putAppInstance(next));
    actions.unshift({ type: 'view', view });
  }
  return { reply: said.join(' '), actions };
}

// ── My apps ───────────────────────────────────────────────────────────────────

appRoutes.get('/', verifyToken, wrap(async (req, res) => {
  const mine = await listAppInstances(req.user.uid);
  // One light query for every app's result count and last activity (not each app's full results).
  const stats = await outputStatsByApp(req.user.uid, mine.map(i => i.instanceId));
  const apps = mine.map(inst => ({
    instanceId: inst.instanceId, appId: inst.appId, name: inst.name, icon: inst.icon, tint: inst.tint, tagline: inst.tagline,
    category: inst.category, layout: inst.layout, published: inst.published || null,
    agentsOn: inst.agents.filter(a => a.enabled !== false).length, outputs: stats[inst.instanceId]?.count || 0,
    lastActivity: stats[inst.instanceId]?.last || inst.updatedAt,
  }));
  apps.sort((a, b) => (b.lastActivity || '').localeCompare(a.lastActivity || ''));
  res.json({ apps });
}));

appRoutes.get('/:id', verifyToken, wrap(async (req, res) => {
  res.json(await instanceView(await ownInstance(req)));
}));

appRoutes.patch('/:id', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const b = req.body || {};
  if (typeof b.name === 'string' && b.name.trim()) inst.name = b.name.trim().slice(0, 48);
  if (typeof b.tagline === 'string') inst.tagline = b.tagline.trim().slice(0, 140);
  if (typeof b.timezone === 'string') inst.timezone = b.timezone.slice(0, 60);
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.delete('/:id', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  for (const f of inst.files || []) if (f.memoryKey) await deleteKnowledge(inst, appMemoryId(inst.instanceId), f.memoryKey).catch(() => {});
  await deleteAppInstance(inst);
  res.json({ ok: true });
}));

appRoutes.post('/:id/commands', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const scope = typeof req.body?.scope === 'string' ? req.body.scope.slice(0, 60) : null;
  const { output, note, instance } = await runCommand(inst, req.body?.text, req.body?.source === 'indy' ? 'indy' : 'command', scope);
  // The same shape as every other view (with the computed dashboard), or the page draws an empty one.
  const view = await instanceView(instance);
  res.json({ output, note, instance: view.instance });
}));

// A message in plain words ("I have a tournament in 12 weeks"): the app works out what to do.
appRoutes.post('/:id/ask', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const text = String(req.body?.text || '').trim();
  if (!text) throw badRequest('Say what you need.');
  const { output, note, instance } = await askApp(inst, text);
  const view = await instanceView(instance);
  res.json({ output, note, instance: view.instance, goal: view.goal });
}));

// Link a Google Sheet to a collection ({ url }; an empty url unlinks it), and sync it now.
appRoutes.put('/:id/sheets/:collection', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const key = req.params.collection;
  if (!inst.collections?.[key]) throw notFound();
  const url = String(req.body?.url || '').trim();
  if (!url) {
    const { [key]: _gone, ...rest } = inst.sheets || {};
    inst.sheets = rest;
    return res.json(await instanceView(await putAppInstance(inst)));
  }
  if (!sheetCsvUrl(url)) throw badRequest('Paste the link to a Google Sheet (docs.google.com/spreadsheets/…).');
  inst.sheets = { ...(inst.sheets || {}), [key]: { url } };
  const state = await syncSheet(inst, key);
  const saved = await putAppInstance(inst);
  await checkWatches(saved).catch(() => {});
  res.json({ ...(await instanceView(saved)), sheet: state });
}));

// Pull every linked sheet again (on open: only stale ones; from the button: all).
appRoutes.post('/:id/sheets/sync', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const { inst: saved, changed } = await syncSheets(inst, { staleOnly: !!req.body?.staleOnly });
  res.json({ changed, ...(changed ? await instanceView(saved) : {}) });
}));

// Set, change or clear the app's goal ({ title, date, measure } or { clear: true }).
appRoutes.put('/:id/goal', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const goal = req.body?.clear ? null : cleanGoal({ ...(inst.goal || {}), ...req.body }, inst);
  if (!req.body?.clear && !goal) throw badRequest('A goal needs a name.');
  applyGoal(inst, goal);
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.post('/:id/clear-sample', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  for (const k of Object.keys(inst.data || {})) inst.data[k] = [];
  inst.sampleData = false;
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.put('/:id/data/:collection', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const col = inst.collections?.[req.params.collection];
  if (!col) throw notFound();
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : null;
  if (!rows) throw Object.assign(new Error('Send { rows: [...] }.'), { status: 400 });
  // Keep only the collection's own fields, as short strings/numbers.
  inst.data[req.params.collection] = rows.map(r => Object.fromEntries(col.fields.map(f => {
    const v = r?.[f];
    return [f, typeof v === 'number' ? v : String(v ?? '').slice(0, 300)];
  })));
  if (inst.sampleData && req.body?.real) inst.sampleData = false;
  const saved = await putAppInstance(inst);
  // Agents watching this data (stock at its reorder level…) run now.
  await checkWatches(saved).catch(err => console.warn('[apps] watch check failed:', err.message));
  res.json(await instanceView(saved));
}));

// ── Live data and practice ────────────────────────────────────────────────────

appRoutes.post('/:id/market/refresh', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  let changed = 0;
  for (const [key, col] of Object.entries(inst.collections || {})) {
    if (tickerField(col)) changed += await enrichRows(col, inst.data?.[key] || []);
  }
  const saved = changed ? await putAppInstance(inst) : inst;
  if (changed) await checkWatches(saved).catch(() => {});
  res.json({ changed, ...(await instanceView(saved)) });
}));

const PRACTICE_SYSTEM = `You coach someone practising answers (interview questions, oral exams, pitches). Judge their answer against what a strong answer covers. Return ONE JSON object and nothing else:
{"score": <1-5>, "verdict": "<one short sentence>", "strengths": ["<specific thing they did well>", ...], "improve": ["<specific, actionable fix>", ...], "stronger": "<their answer rewritten to be a 5: keep their real facts and voice, add structure (e.g. situation, action, result) and a concrete result>"}
Be honest and specific; quote their words when you point at something. 1-3 strengths, 1-3 improvements. Never invent experience they didn't mention: where a fact is missing, write [add a number] or similar.`;

appRoutes.post('/:id/practice', verifyToken, wrap(async (req, res) => {
  await ownInstance(req);
  const question = String(req.body?.question || '').slice(0, 1000);
  const answer = String(req.body?.answer || '').trim().slice(0, 6000);
  if (!question || answer.length < 3) throw badRequest('Write your answer first.');
  const raw = await completeChat({
    system: PRACTICE_SYSTEM,
    messages: [{ role: 'user', content: `Question: ${question}\nWhat a strong answer covers: ${String(req.body?.good || 'a clear, specific, structured answer').slice(0, 1500)}\n\nTheir answer:\n${answer}` }],
    maxTokens: 1500,
  }).catch(() => '');
  const m = String(raw).match(/\{[\s\S]*\}/);
  let fb = null;
  try { fb = m && JSON.parse(m[0]); } catch { /* below */ }
  if (!fb) throw Object.assign(new Error('Couldn’t get feedback just now. Try again.'), { status: 502 });
  res.json({
    score: Math.min(5, Math.max(1, Math.round(Number(fb.score) || 3))), verdict: String(fb.verdict || '').slice(0, 300),
    strengths: (Array.isArray(fb.strengths) ? fb.strengths : []).map(String).slice(0, 3),
    improve: (Array.isArray(fb.improve) ? fb.improve : []).map(String).slice(0, 3),
    stronger: String(fb.stronger || '').slice(0, 4000),
  });
}));

// ── Dashboard, integrations, upload categories ────────────────────────────────

appRoutes.put('/:id/categories', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const next = cleanCategories(inst, req.body || {});
  if (next === undefined) delete inst.categories;
  else inst.categories = { ...(inst.categories || {}), ...next };
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.put('/:id/dashboard', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  // Optionally drop collections this change leaves orphaned: only empty ones
  // that no command, agent or upload category uses, so no data can be lost.
  for (const key of Array.isArray(req.body?.dropCollections) ? req.body.dropCollections : []) {
    const used = (inst.data?.[key] || []).length
      || inst.commands.some(c => c.effect?.collection === key)
      || inst.agents.some(a => (a.writes || []).includes(key))
      || inst.uploads.some(u => u.importTo === key || u.linkTo === key)
      || BUILTIN_APPS_BY_ID.get(inst.appId)?.collections?.[key];
    if (inst.collections?.[key] && !used) { delete inst.collections[key]; delete inst.data[key]; }
  }
  const widgets = cleanDashboard(req.body?.widgets, inst);
  if (!widgets.length) throw badRequest('Keep at least one widget on the dashboard.');
  inst.dashboard = widgets;
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.post('/:id/dashboard/edit', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const request = String(req.body?.request || '').trim();
  if (!request) throw badRequest('Say what to change.');
  const { instance, summary } = await editDashboard(inst, request);
  res.json({ summary, ...(await instanceView(await putAppInstance(instance))) });
}));

appRoutes.put('/:id/integrations', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const keys = (Array.isArray(req.body?.keys) ? req.body.keys : []).filter(k => APP_INTEGRATIONS[k]);
  const added = keys.filter(k => !inst.integrations.includes(k));
  inst.integrations = [...new Set(keys)];
  // An import integration (Strava, Apple Health…) is an upload category: add
  // one, importing rows into the collection that looks like it fits.
  for (const k of added) {
    const imp = APP_INTEGRATIONS[k].import;
    if (!imp || inst.uploads.some(u => u.key === k)) continue;
    const into = Object.entries(inst.collections || {}).find(([ck, c]) => imp.match.test(`${ck} ${c.label}`))?.[0] || null;
    inst.uploads.push({ key: k, label: imp.label, exts: imp.exts, to: into ? `Rows in ${inst.collections[into].label}` : 'Knowledge', importTo: into, from: k });
  }
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.put('/:id/uploads', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const list = Array.isArray(req.body?.uploads) ? req.body.uploads : null;
  if (!list) throw badRequest('Send { uploads: [...] }.');
  // Keys the user already had are kept as-is so files and agents stay attached.
  const uploads = cleanUploads(list.map(u => ({ ...u, description: u.to ?? u.description })), inst.collections || {});
  if (!uploads.length) throw badRequest('Keep at least one upload category.');
  const keys = new Set(uploads.map(u => u.key));
  const fallback = uploads[0];
  inst.uploads = uploads;
  // Files in a category that was removed move to the first one.
  inst.files = (inst.files || []).map(f => keys.has(f.uploadKey) ? { ...f, uploadLabel: uploads.find(u => u.key === f.uploadKey).label, to: uploads.find(u => u.key === f.uploadKey).to }
    : { ...f, uploadKey: fallback.key, uploadLabel: fallback.label, to: fallback.to });
  // And agents stop pointing at categories that are gone.
  inst.agents = inst.agents.map(a => syncAgentWorkflow({
    ...a,
    reads: (a.reads || []).filter(k => keys.has(k)),
    trigger: a.trigger?.uploads ? { ...a.trigger, uploads: a.trigger.uploads.filter(k => keys.has(k)) } : a.trigger,
  }, inst));
  inst.dashboard = cleanDashboard(dashboardOf(inst), inst);
  res.json(await instanceView(await putAppInstance(inst)));
}));

// ── Agents ────────────────────────────────────────────────────────────────────

/** Add an agent (from Settings or Indy). Mutates `inst`; returns the agent. */
export function createAgent(inst, body = {}) {
  if (inst.agents.length >= 8) throw badRequest('An app can have up to 8 agents.');
  const name = String(body.name || '').trim().slice(0, 40);
  const instructions = String(body.instructions || '').trim().slice(0, 4000);
  if (!name || !instructions) throw badRequest('Give the agent a name and instructions.');
  let key = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'agent';
  while (inst.agents.some(a => a.key === key)) key = `${key}-${uuidv4().slice(0, 3)}`;
  const agent = syncAgentWorkflow({
    key, name, role: String(body.role || '').slice(0, 160), model: 'auto', enabled: true, instructions,
    tools: ['Uploads'], reads: [], writes: [], formats: [], memory: [], trigger: { type: 'command' },
  }, inst);
  inst.agents.push(agent);
  const cmd = String(body.command || '').trim().toLowerCase().replace(/^\//, '').replace(/[^a-z0-9-]/g, '').slice(0, 24);
  if (cmd && !inst.commands.some(c => c.name === `/${cmd}`)) {
    inst.commands.push({ name: `/${cmd}`, args: '<request>', description: agent.role || `Ask ${name}`, example: `/${cmd}`, agent: key, output: name });
  }
  return agent;
}

appRoutes.post('/:id/agents', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  createAgent(inst, req.body || {});
  res.status(201).json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.delete('/:id/agents/:key', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  if (!inst.agents.some(a => a.key === req.params.key)) throw notFound();
  inst.agents = inst.agents.filter(a => a.key !== req.params.key);
  inst.commands = inst.commands.filter(c => c.agent !== req.params.key || c.effect).map(c => c.agent === req.params.key ? { ...c, agent: undefined } : c);
  inst.dashboard = cleanDashboard(dashboardOf(inst), inst);
  res.json(await instanceView(await putAppInstance(inst)));
}));

const CRON5 = /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/;
const OPS = ['<=', '<', '>=', '>', '==', '!='];

/** Validate an agent's automations; drop any that don't point at something real. */
function cleanAutomations(inst, list) {
  const cats = new Set(inst.uploads.map(u => u.key));
  const out = [];
  for (const [n, x] of list.slice(0, 8).entries()) {
    if (!x || typeof x !== 'object') continue;
    const base = { id: /^[a-z0-9-]{1,24}$/i.test(x.id || '') ? x.id : `a${n + 1}-${uuidv4().slice(0, 4)}`, on: x.on !== false, task: String(x.task || '').slice(0, 300) };
    if (x.type === 'schedule') {
      if (!CRON5.test(String(x.cron || '').trim())) throw badRequest('Pick when it should run.');
      out.push({ ...base, type: 'schedule', cron: x.cron.trim(), label: String(x.label || x.cron).slice(0, 40) });
    } else if (x.type === 'upload') {
      out.push({ ...base, type: 'upload', uploads: (Array.isArray(x.uploads) ? x.uploads : []).filter(k => cats.has(k)) });
    } else if (x.type === 'data') {
      const w = x.when || {};
      const col = inst.collections?.[w.collection];
      if (!col || !col.fields.includes(w.field) || !OPS.includes(w.op)) throw badRequest('Pick what to watch: a list, a field and a condition.');
      const when = { collection: w.collection, field: w.field, op: w.op };
      if (w.otherField && col.fields.includes(w.otherField)) when.otherField = w.otherField;
      else if (w.value !== undefined && String(w.value).trim() !== '') when.value = typeof w.value === 'number' ? w.value : String(w.value).slice(0, 60);
      else throw badRequest('Say what to compare it with.');
      out.push({ ...base, type: 'data', when });
    }
  }
  return out;
}

/**
 * Apply a settings change to one agent (from Settings or from Indy). Every
 * field is optional and validated; unknown ones are ignored. Mutates `inst`.
 */
function applyAgentPatch(inst, key, b = {}) {
  const i = inst.agents.findIndex(a => a.key === key);
  if (i < 0) throw notFound();
  const a = { ...inst.agents[i] };
  if (typeof b.enabled === 'boolean') a.enabled = b.enabled;
  if (typeof b.model === 'string') {
    if (!MODELS.includes(b.model)) throw Object.assign(new Error('Unknown model.'), { status: 400 });
    a.model = b.model;
  }
  if (typeof b.instructions === 'string') a.instructions = b.instructions.slice(0, 4000);
  if (typeof b.name === 'string' && b.name.trim()) a.name = b.name.trim().slice(0, 40);
  if (typeof b.role === 'string') a.role = b.role.slice(0, 160);
  if (b.schedule && typeof b.schedule === 'object') {
    const s = { ...(a.trigger?.schedule || {}) };
    if (typeof b.schedule.on === 'boolean') s.on = b.schedule.on;
    if (typeof b.schedule.cron === 'string') {
      if (!/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(b.schedule.cron.trim())) throw Object.assign(new Error('A schedule needs five cron fields.'), { status: 400 });
      s.cron = b.schedule.cron.trim();
    }
    if (typeof b.schedule.label === 'string') s.label = b.schedule.label.slice(0, 40);
    if (typeof b.schedule.task === 'string') s.task = b.schedule.task.slice(0, 300);
    if (!s.cron) throw Object.assign(new Error('Set when it should run.'), { status: 400 });
    a.trigger = { ...(a.trigger || { type: 'command' }), schedule: s };
  }
  const cats = new Set(inst.uploads.map(u => u.key));
  if (Array.isArray(b.reads)) a.reads = b.reads.filter(k => cats.has(k));
  if (Array.isArray(b.writes)) a.writes = b.writes.filter(k => inst.collections?.[k]);
  if (Array.isArray(b.tools)) {
    const allowed = toolsFor(inst.integrations);
    a.tools = [...new Set(b.tools.filter(t => allowed.includes(t)))];
  }
  if (Array.isArray(b.formats)) a.formats = [...new Set(b.formats.filter(f => FORMATS[f]))];
  if (Array.isArray(b.memory)) {
    const ids = new Set((inst.files || []).map(f => f.id));
    a.memory = [...new Set(b.memory.filter(id => ids.has(id)))].slice(-2);
  }
  if (b.trigger && typeof b.trigger === 'object') {
    if (b.trigger.type === 'upload') {
      const ups = (Array.isArray(b.trigger.uploads) ? b.trigger.uploads : []).filter(k => cats.has(k));
      a.trigger = { ...(a.trigger || {}), type: 'upload', uploads: ups };
    } else if (b.trigger.type === 'command') {
      const { uploads, when, ...rest } = a.trigger || {};
      a.trigger = { ...rest, type: 'command' };
    } else if (b.trigger.type === 'data') {
      const w = b.trigger.when || {};
      const col = inst.collections?.[w.collection];
      if (!col || !col.fields.includes(w.field) || !['<=', '<', '>=', '>', '==', '!='].includes(w.op)) throw badRequest('Pick what to watch: a list, a field and a condition.');
      const when = { collection: w.collection, field: w.field, op: w.op };
      if (w.otherField && col.fields.includes(w.otherField)) when.otherField = w.otherField;
      else if (w.value !== undefined && String(w.value).trim() !== '') when.value = typeof w.value === 'number' ? w.value : String(w.value).slice(0, 60);
      else throw badRequest('Say what to compare it with.');
      const { uploads, ...rest } = a.trigger || {};
      a.trigger = { ...rest, type: 'data', when };
    }
  }
  if (typeof b.autoSend === 'boolean') a.autoSend = b.autoSend;
  if (b.formatMode === 'auto' || b.formatMode === 'custom') a.formatMode = b.formatMode;
  if (Array.isArray(b.automations)) a.automations = cleanAutomations(inst, b.automations);
  else if (Array.isArray(a.automations) && (b.schedule || b.trigger)) {
    // An older-style edit (a schedule or trigger, e.g. from Indy) on an agent with
    // automations: swap in the matching automation and keep the others.
    const fromLegacy = automationsOf({ trigger: a.trigger });
    a.automations = [
      ...a.automations.filter(x => !(b.schedule && x.type === 'schedule') && !(b.trigger && x.type !== 'schedule')),
      ...fromLegacy.filter(x => (b.schedule && x.type === 'schedule') || (b.trigger && x.type !== 'schedule')),
    ];
  }
  if ('deliver' in b) {
    const d = b.deliver;
    a.deliver = d && ['email', 'slack'].includes(d.to) ? { to: d.to, when: d.when === 'always' ? 'always' : 'schedule' } : null;
  }
  // The agent's memory: facts it always gets right, and files its brief names.
  if (Array.isArray(b.facts)) a.facts = mergeFacts([], b.facts.map(f => ({ label: f?.label, value: f?.value }))).filter(f => f.label).slice(0, MAX_FACTS);
  if (Array.isArray(b.refs)) { const ids = new Set((inst.files || []).map(f => f.id)); a.refs = [...new Set(b.refs.filter(id => ids.has(id)))].slice(0, MAX_REFS); }
  if (typeof b.brief === 'string') a.brief = b.brief.trim().slice(0, 2000) || undefined;
  if (typeof b.after === 'string') a.after = b.after.trim().slice(0, 160) || undefined;
  // A compiled brief redraws the graph from scratch, so the node editor shows exactly the brief.
  if (b.rebuild) a.customWorkflow = false;
  inst.agents[i] = syncAgentWorkflow(a, inst);
  return inst.agents[i];
}

appRoutes.patch('/:id/agents/:key', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  applyAgentPatch(inst, req.params.key, req.body || {});
  res.json(await instanceView(await putAppInstance(inst)));
}));

/** Apply a compiled brief to an agent (Settings, Indy, a new agent). */
export function applyBrief(inst, key, c) {
  return applyAgentPatch(inst, key, { ...c.patch, refs: c.refs, facts: c.facts, brief: c.brief, after: c.after, rebuild: true });
}

// The brief: plain words → the whole agent ({ brief } to replace it, or { change } to revise it).
appRoutes.post('/:id/agents/:key/brief', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const agent = inst.agents.find(a => a.key === req.params.key);
  if (!agent) throw notFound();
  const brief = String(req.body?.brief || '').trim(), change = String(req.body?.change || '').trim();
  if (!brief && !change) throw badRequest('Write what the agent should do.');
  const c = await compileBrief(inst, agent, brief ? { brief } : { change });
  applyBrief(inst, agent.key, c);
  res.json({ ...(await instanceView(await putAppInstance(inst))), compiled: { summary: c.summary, missingFiles: c.missingFiles, needs: c.facts.filter(f => !f.value).map(f => f.label) } });
}));

appRoutes.put('/:id/agents/:key/workflow', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const i = inst.agents.findIndex(a => a.key === req.params.key);
  if (i < 0) throw notFound();
  const wf = req.body?.workflow;
  if (!wf || !Array.isArray(wf.nodes) || !Array.isArray(wf.edges) || !wf.nodes.length) {
    throw Object.assign(new Error('A workflow needs nodes and edges.'), { status: 400 });
  }
  if (JSON.stringify(wf).length > 400_000) throw Object.assign(new Error('That workflow is too large.'), { status: 413 });
  // Edits in the node editor flow back, so the brief, Settings and the graph stay one agent:
  // the AI step's prompt is its instructions, and the trigger nodes are when it runs.
  const a = inst.agents[i];
  const ai = mainAiNode(wf);
  const script = String(ai?.config?.script || '');
  const marker = OUTPUT_STYLE.trim().slice(0, 60);
  const instructions = script.includes(marker) ? script.slice(0, script.indexOf(marker)).trim() : script.trim();
  const before = automationsOf(a);
  const triggers = wf.nodes.filter(n => n.type === 'trigger');
  const schedules = triggers.map(t => ({ t, s: scheduleFromTrigger(t) })).filter(x => x.s);
  const automations = [
    // Schedules: whatever the schedule triggers now say (keeping each one's task and on/off).
    ...schedules.map(({ t, s }, k) => {
      const old = before.filter(x => x.type === 'schedule')[k];
      return { ...(old || {}), type: 'schedule', cron: s.cron, label: s.label, task: String(t.config?.task ?? old?.task ?? '').slice(0, 300), on: old ? old.on !== false : true };
    }),
    // Data and upload triggers are set in the brief; they stay while their node does.
    ...before.filter(x => x.type === 'data' && triggers.some(t => t.triggerType === 'app_data')),
    ...before.filter(x => x.type === 'upload' && triggers.some(t => t.triggerType === 'app_upload')),
  ];
  const changedRuns = JSON.stringify(before.map(x => [x.type, x.cron || '', x.on !== false])) !== JSON.stringify(automations.map(x => [x.type, x.cron || '', x.on !== false]));
  inst.agents[i] = { ...a, workflow: wf, customWorkflow: true,
    ...(instructions ? { instructions: instructions.slice(0, 4000) } : {}),
    ...(ai?.config?.model && MODELS.includes(ai.config.model) ? { model: ai.config.model } : {}),
    ...(changedRuns ? { automations: cleanAutomations(inst, automations) } : {}) };
  // A brief the user wrote is rewritten to match the new schedule, in their words.
  if (changedRuns && a.brief) {
    const now = automations.length ? automations.map(x => x.type === 'schedule' ? x.label : x.type === 'data' ? 'when its data changes' : 'when a file arrives').join(', and ') : 'only when asked';
    inst.agents[i].brief = await reviseBrief(inst, a, `It now runs: ${now}. Replace what it said about when it runs.`);
  }
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.post('/:id/agents/:key/run', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const agent = inst.agents.find(a => a.key === req.params.key);
  if (!agent) throw notFound();
  const request = String(req.body?.request || agent.trigger?.schedule?.task || `Run ${agent.name}`).slice(0, 2000);
  const output = await runAgent(inst, agent.key, { request, source: 'run', outputType: agent.name });
  res.json({ output });
}));

// ── Files ─────────────────────────────────────────────────────────────────────

appRoutes.post('/:id/files', verifyToken, upload.single('file'), wrap(async (req, res) => {
  const inst = await ownInstance(req);
  if (!req.file) throw Object.assign(new Error('No file attached.'), { status: 400 });
  const { originalname, buffer, size } = req.file;
  const ext = originalname.split('.').pop()?.toLowerCase() || '';
  // Read the text first: it's what an uncategorised file is sorted by.
  let text = '', readError = null;
  if (SUPPORTED_KNOWLEDGE_EXTS.includes(ext)) {
    try { text = (await extractFileText(buffer, originalname)).slice(0, 60000); }
    catch { readError = 'Couldn’t read this file. It may be corrupted or password-protected.'; }
  }
  // The category the user picked, or the one Noctus sorts it into.
  const picked = inst.uploads.find(u => u.key === req.body?.uploadKey);
  const kind = picked || await classifyUpload(inst, originalname, text)
    || { key: 'files', label: 'Files', to: 'Knowledge' };
  // And which record it belongs to (a course, a client, a company), when one fits.
  const pickedRef = req.body?.ref ? findRecord(inst, kind, req.body.ref) : null;
  const link = pickedRef || (kind.importTo ? null : await detectRef(inst, kind, originalname, text));

  const meta = {
    id: uuidv4().slice(0, 8), name: originalname.slice(0, 160), size, ext,
    uploadKey: kind.key, uploadLabel: kind.label, to: kind.to,
    uploadedAt: new Date().toISOString(), hasText: false, chars: 0, imported: 0, note: null,
    sortedBy: picked ? 'you' : 'noctus', ref: link?.ref || null, refTo: link?.col || null,
  };

  // Data uploads fill the app's table directly.
  if (kind.importTo && ['csv', 'xlsx', 'xls'].includes(ext) && inst.collections?.[kind.importTo]) {
    const { rows, mapped } = await importRows(buffer, originalname, inst.collections[kind.importTo].fields).catch(() => ({ rows: [], mapped: [] }));
    if (rows.length) {
      // Your real rows replace the example rows in this list only; other lists keep theirs.
      if (inst.sampleData) inst.data[kind.importTo] = [];
      inst.data[kind.importTo] = [...(inst.data[kind.importTo] || []), ...rows].slice(0, 500);
      meta.imported = rows.length;
      meta.note = `Imported ${rows.length} rows (${mapped.join(', ')}).`;
    } else {
      meta.note = 'No matching columns found to import; kept as a file.';
    }
  }

  // Everything readable becomes knowledge every agent in the app can use.
  if (SUPPORTED_KNOWLEDGE_EXTS.includes(ext)) {
    if (text.trim()) {
      meta.memoryKey = `__file__:${meta.id}:${meta.name}`;
      await putKnowledge(inst, appMemoryId(inst.instanceId), meta.memoryKey, text);
      // A resume or bio teaches Noctus about the person, for every app (engine/userMemory.js).
      if (/resume|r[ée]sum[ée]|\bcv\b|bio|about me|linkedin/i.test(`${originalname} ${kind.label}`)) rememberFrom(inst.uid, text, 'resume').catch(() => {});
      meta.hasText = true;
      meta.chars = text.length;
    } else if (!meta.note) meta.note = readError || 'No readable text (it may be a scanned image).';
  } else if (!meta.note) {
    meta.note = `Stored, but ${ext.toUpperCase()} files can’t be read by agents yet. Upload a transcript or PDF instead.`;
  }

  inst.files = [meta, ...(inst.files || [])].slice(0, 200);
  // Uploaded from an agent's Memory: pin it (an agent keeps its two newest).
  const pinTo = inst.agents.find(a => a.key === req.body?.pinTo);
  if (pinTo && meta.hasText) applyAgentPatch(inst, pinTo.key, { memory: [...(pinTo.memory || []), meta.id] });
  const saved = await putAppInstance(inst);
  const runs = await onUpload(saved, meta);
  if (meta.imported) runs.push(...await checkWatches(saved).catch(() => []));
  res.status(201).json({ file: meta, runs, ...(await instanceView(saved)) });
}));

appRoutes.patch('/:id/files/:fileId', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const f = (inst.files || []).find(x => x.id === req.params.fileId);
  if (!f) throw notFound();
  if (req.body?.uploadKey !== undefined) {
    const kind = inst.uploads.find(u => u.key === req.body.uploadKey);
    if (!kind) throw badRequest('Pick one of this app’s upload categories.');
    Object.assign(f, { uploadKey: kind.key, uploadLabel: kind.label, to: kind.to, sortedBy: 'you' });
    if (f.ref && !findRecord(inst, kind, f.ref)) Object.assign(f, { ref: null, refTo: null });
  }
  if (req.body?.ref !== undefined) {
    const link = req.body.ref ? findRecord(inst, inst.uploads.find(u => u.key === f.uploadKey), req.body.ref) : null;
    if (req.body.ref && !link) throw badRequest('That record isn’t in this app.');
    Object.assign(f, { ref: link?.ref || null, refTo: link?.col || null });
  }
  res.json(await instanceView(await putAppInstance(inst)));
}));

appRoutes.delete('/:id/files/:fileId', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const f = (inst.files || []).find(x => x.id === req.params.fileId);
  if (!f) throw notFound();
  if (f.memoryKey) await deleteKnowledge(inst, appMemoryId(inst.instanceId), f.memoryKey).catch(() => {});
  inst.files = inst.files.filter(x => x.id !== f.id);
  inst.agents = inst.agents.map(a => a.memory?.includes(f.id) ? { ...a, memory: a.memory.filter(id => id !== f.id) } : a);
  res.json(await instanceView(await putAppInstance(inst)));
}));

// ── Outputs ───────────────────────────────────────────────────────────────────

appRoutes.get('/:id/outputs', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  res.json({ outputs: listedOutputs(await listAppOutputs(inst, 100)) });
}));

async function ownOutput(req) {
  const inst = await ownInstance(req);
  const out = await getAppOutput(req.params.oid, inst.uid);
  if (!out || out.instanceId !== inst.instanceId) throw notFound();
  return { inst, out };
}

appRoutes.get('/:id/outputs/:oid', verifyToken, wrap(async (req, res) => {
  const { out } = await ownOutput(req);
  res.json({ output: out });
}));

appRoutes.delete('/:id/outputs/:oid', verifyToken, wrap(async (req, res) => {
  const { out } = await ownOutput(req);
  await deleteAppOutput(out);
  res.json({ ok: true });
}));

appRoutes.post('/:id/outputs/:oid/email', verifyToken, wrap(async (req, res) => {
  const { inst, out } = await ownOutput(req);
  if (out.status !== 'done') throw Object.assign(new Error('Only finished outputs can be sent.'), { status: 400 });
  const to = typeof req.body?.to === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.body.to) ? req.body.to : req.user.email;
  try {
    const r = await deliverByEmail(inst, out, to);
    res.json({ sent: true, to: r.to });
  } catch (err) {
    throw Object.assign(new Error(err.message), { status: 400 });
  }
}));

appRoutes.post('/:id/outputs/:oid/act', verifyToken, wrap(async (req, res) => {
  const { out } = await ownOutput(req);
  const kind = req.body?.kind;
  const index = Math.max(0, Math.min(Number(req.body?.index) || 0, 50));
  const payload = req.body?.payload || {};
  const key = `${kind}:${index}`;
  if (out.acted?.[key]) throw badRequest(kind === 'step' ? 'That step already ran.' : 'That was already sent.');
  let record;
  if (kind === 'email') {
    // Sent from their own mail app ("I sent it"): nothing to send, but the app still moves on.
    const r = req.body?.manual ? { to: [String(payload.to || '')], subject: String(payload.subject || ''), via: 'your mail app' } : await sendEmailAs(req.user.uid, payload);
    // Sending completes something in the app: apply the changes the email carries (from the saved result, not the page).
    const changed = await applyUpdates(out.instanceId, actionBlocks(out.body, 'email')[index]?.updates).catch(() => []);
    record = { to: r.to.join(', '), subject: r.subject, via: r.via, ...(r.threadId ? { threadId: r.threadId } : {}), ...(changed.length ? { updates: changed } : {}) };
  } else if (kind === 'slack') {
    const r = await postToSlack(req.user.uid, payload);
    record = { channel: r.channel };
  } else if (kind === 'step') {
    // An approved next step (from the result's steps block, not the page): run it
    // as the app's command, or as a plain request the app works out.
    const step = (actionBlocks(out.body, 'steps')[0]?.steps || [])[index];
    const text = String(step?.run || '').trim();
    if (!text) throw badRequest('That step has nothing to run.');
    const inst = await getAppInstance(out.instanceId);
    const r = text.startsWith('/') ? await runCommand(inst, text, 'step') : await askApp(inst, text);
    record = { ran: text, outputId: r.output?.outputId || null, note: r.note || null };
  } else if (kind === 'page') {
    // Publish a page the agent made: a public link (routes/pages.js), unguessable.
    if (!pageBlocks(out.body)[index]) throw badRequest('That page isn’t in this result.');
    const token = globalThis.crypto.randomUUID().replace(/-/g, '');
    record = { token, url: pageUrl(req, { instanceId: out.instanceId, outputId: out.outputId, index, token }) };
  } else if (kind === 'score') {
    // A finished quiz: the score goes into the app's scores list (when it keeps one),
    // so the next plan works from how it actually went.
    const score = Math.max(0, Number(payload.score) || 0), total = Math.max(1, Number(payload.total) || 1);
    const pct = Math.round((100 * score) / total);
    const title = String(payload.title || 'Quiz').slice(0, 120);
    const missed = (Array.isArray(payload.missed) ? payload.missed : []).map(String).slice(0, 10);
    const inst = await getAppInstance(out.instanceId);
    const [key2, col] = Object.entries(inst.collections || {}).find(([, c]) => c.fields.some(f => /score|percent|pct|result|grade|mark/i.test(f))) || [];
    let note = null;
    if (col) {
      const sf = col.fields.find(f => /score|percent|pct|result|grade|mark/i.test(f));
      const row = Object.fromEntries(col.fields.map(f => [f, '']));
      row[sf] = col.types?.[sf] === 'text' ? `${score}/${total} (${pct}%)` : pct;
      const today = new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' });
      for (const f of col.fields) {
        if (f === sf) continue;
        if (!row[f] && (col.types?.[f] === 'date' || /date|_on$|^day$/.test(f))) row[f] = today;
        else if (!row[f] && /topic|quiz|title|subject|chapter|name|test|exam|skill|area/.test(f)) row[f] = title;
        else if (!row[f] && /note|missed|weak|comment/.test(f) && missed.length) row[f] = `Missed: ${missed.join(' · ')}`.slice(0, 500);
      }
      inst.data[key2] = [...(inst.data[key2] || []), row];
      await putAppInstance(inst);
      await checkWatches(inst).catch(() => {});
      note = `Saved ${pct}% to ${col.label}.`;
    }
    record = { score, total, pct, title, ...(missed.length ? { missed } : {}), ...(note ? { note, updates: [note] } : {}) };
  } else throw badRequest('Unknown action.');
  const saved = await putAppOutput({ ...out, acted: { ...(out.acted || {}), [key]: { ...record, at: new Date().toISOString() } } });
  // When the send changed the app's data (or a step started a run), hand back the fresh view so the dashboard moves at once.
  res.json({ acted: saved.acted, ...(record.updates || kind === 'step' ? { view: await instanceView(await getAppInstance(out.instanceId)) } : {}) });
}));

/**
 * Send every email in a result at once (a campaign, a round of follow-ups):
 * each as if its own Send were pressed, with the edits made on the page
 * ({ edits: { index: { to, cc, subject, body } } }), and each applying its
 * own updates. Emails already sent or with no address are left alone. If
 * sending isn't connected, nothing is sent and the page says how to fix it.
 */
appRoutes.post('/:id/outputs/:oid/act-all', verifyToken, wrap(async (req, res) => {
  const { out } = await ownOutput(req);
  const edits = req.body?.edits && typeof req.body.edits === 'object' ? req.body.edits : {};
  const blocks = actionBlocks(out.body, 'email');
  const acted = { ...(out.acted || {}) };
  const failed = [];
  let sent = 0, skipped = 0, changedAny = false;
  for (let i = 0; i < Math.min(blocks.length, 51); i++) {
    const key = `email:${i}`;
    if (acted[key]) continue;
    const e = { ...blocks[i], ...(edits[i] || {}) };
    if (!String(e.to || '').includes('@')) { skipped++; continue; }
    try {
      const r = await sendEmailAs(req.user.uid, { to: e.to, cc: e.cc, subject: e.subject, body: e.body });
      const changed = await applyUpdates(out.instanceId, blocks[i]?.updates).catch(() => []);
      if (changed.length) changedAny = true;
      acted[key] = { to: r.to.join(', '), subject: r.subject, via: r.via, ...(r.threadId ? { threadId: r.threadId } : {}), ...(changed.length ? { updates: changed } : {}), at: new Date().toISOString() };
      sent++;
    } catch (err) {
      if (err.notConnected && !sent) throw err;
      failed.push({ index: i, error: err.message });
      if (err.notConnected) break;
    }
  }
  const saved = sent ? await putAppOutput({ ...out, acted }) : out;
  res.json({ acted: saved.acted || {}, sent, skipped, failed, ...(changedAny ? { view: await instanceView(await getAppInstance(out.instanceId)) } : {}) });
}));

// Chat under a result: the agent revises it with the user's change (and the app's rows follow).
appRoutes.post('/:id/outputs/:oid/revise', verifyToken, wrap(async (req, res) => {
  const { inst, out } = await ownOutput(req);
  const output = await reviseOutput(inst, out, req.body?.message);
  res.json({ output });
}));

appRoutes.post('/:id/outputs/:oid/calendar', verifyToken, wrap(async (req, res) => {
  const { inst, out } = await ownOutput(req);
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 60) : [];
  if (!events.length) throw badRequest('No dated items to add.');
  const r = await addToCalendar(inst, events, req.body?.timezone || inst.timezone);
  if (!r.connected) return res.status(409).json({ error: 'Connect Google Calendar in Integrations to add events directly.', notConnected: true });
  res.json({ added: r.added, output: out.outputId });
}));

// ── Publish ───────────────────────────────────────────────────────────────────

// Take a template you published off Explore. Copies people already added keep working.
appRoutes.delete('/published/:appId', verifyToken, wrap(async (req, res) => {
  const app = await getPublishedApp(req.params.appId);
  if (!app || app.ownerUid !== req.user.uid) throw notFound();
  await deletePublishedApp(app);
  for (const inst of await listAppInstances(req.user.uid)) {
    if (inst.published?.appId === app.id) { delete inst.published; await putAppInstance(inst); }
  }
  res.json({ ok: true });
}));

appRoutes.post('/:id/publish', verifyToken, wrap(async (req, res) => {
  const inst = await ownInstance(req);
  const user = await profileOf(req.user.uid);
  const handle = handleFrom(user, req.user.email);
  const visibility = req.body?.visibility === 'link' ? 'link' : 'public';
  const name = String(req.body?.name || inst.name).trim().slice(0, 48) || inst.name;
  const tagline = String(req.body?.tagline ?? inst.tagline ?? '').trim().slice(0, 140);
  const appId = inst.published?.appId
    || `${handle}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30)}-${uuidv4().slice(0, 4)}`;

  // Structure only: agents, commands, uploads, layout. Never the author's
  // data, files, outputs or accounts.
  const app = await savePublishedApp({
    id: appId, ownerUid: req.user.uid, by: handle, builtin: false, visibility,
    name, tagline, icon: inst.icon, tint: inst.tint, category: inst.category || 'Custom', layout: inst.layout,
    readme: inst.readme || `## What it does\n${tagline}`,
    integrations: inst.integrations, uploads: inst.uploads, commands: inst.commands, collections: inst.collections,
    dashboard: dashboardOf(inst),
    // Automations are copied switched off: whoever adds it decides when it runs.
    // Facts keep their labels but not their values (a supplier's address is the author's own), and
    // files the brief named aren't shared, so whoever adds it fills those in as their own.
    agents: inst.agents.map(({ refs, memory, ...a }) => ({ ...a, facts: (a.facts || []).filter(f => !f.learned).map(f => ({ label: f.label, value: '' })),
      automations: automationsOf(a).map(x => ({ ...x, on: false })), trigger: a.trigger?.schedule ? { ...a.trigger, schedule: { ...a.trigger.schedule, on: false } } : a.trigger })),
    basedOn: inst.basedOn || null,
    createdAt: inst.published?.at || new Date().toISOString(),
  });
  inst.name = name; inst.tagline = tagline;
  inst.published = { appId: app.id, visibility, at: app.createdAt };
  await putAppInstance(inst);
  res.json({ app: summary(app), url: `/explore/${app.id}` });
}));
