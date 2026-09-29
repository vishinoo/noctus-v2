/**
 * File-based persistence for dev mode (no Supabase configured).
 * Writes a single JSON file next to this module; reads it on startup.
 * Writes are debounced 500ms so rapid mutations don't thrash disk.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dir   = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dir, 'dev-db.json');

let _data = {
  users:             {},
  userAgents:        {},
  marketplaceAgents: [],
  executions:        {},
  subscriptions:     {},
  credentials:       {},
  workers:           {},
  waitlist:          [],
  // Noctus 2 — apps
  apps:              {},
  appInstances:      {},
  appOutputs:        {},
  appStats:          {},
  appLikes:          {},
  appKnowledge:      {},
};

// Load on startup
if (existsSync(DB_PATH)) {
  try {
    _data = JSON.parse(readFileSync(DB_PATH, 'utf8'));
    // Ensure all top-level keys exist (backward compat)
    _data.users             ??= {};
    _data.userAgents        ??= {};
    _data.marketplaceAgents ??= [];
    _data.executions        ??= {};
    _data.subscriptions     ??= {};
    _data.credentials       ??= {};
    _data.workers           ??= {};
    _data.waitlist          ??= [];
    _data.apps              ??= {};
    _data.appInstances      ??= {};
    _data.appOutputs        ??= {};
    _data.appStats          ??= {};
    _data.appLikes          ??= {};
    _data.appKnowledge      ??= {};
  } catch (e) {
    console.warn('[fileStore] Failed to parse dev-db.json, starting fresh:', e.message);
  }
}

// Writes are batched: the first change starts a 500 ms timer and later changes
// ride along. (Resetting the timer on every change could postpone the write
// indefinitely under steady traffic, and a restart would then lose it.)
let _saveTimer = null;
function flush() {
  if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
  try { writeFileSync(DB_PATH, JSON.stringify(_data, null, 2)); }
  catch (e) { console.warn('[fileStore] Write failed:', e.message); }
}
function scheduleSave() {
  if (_saveTimer) return;
  _saveTimer = setTimeout(flush, 500);
}
// Don't lose the last half-second of changes when the dev server restarts.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => { if (_saveTimer) flush(); process.kill(process.pid, sig); });
}

// ── Waitlist ──────────────────────────────────────────────────────────────────
// Fallback store for landing-page signups when Supabase is unavailable. Append
// only — a duplicate line is cheap, a lost early-access email is not.

export function fsAddWaitlist(entry) {
  _data.waitlist.push(entry);
  scheduleSave();
  return entry;
}

export function fsGetWaitlist() {
  return _data.waitlist;
}

// ── Users ─────────────────────────────────────────────────────────────────────

export function fsGetUser(uid) {
  return _data.users[uid] || null;
}

export function fsUpsertUser(uid, data) {
  const existing = _data.users[uid] || {};
  _data.users[uid] = { ...existing, ...data, uid };
  scheduleSave();
  return _data.users[uid];
}

// ── User agents ───────────────────────────────────────────────────────────────

export function fsGetUserAgents(uid) {
  return Object.values(_data.userAgents).filter(a => a.uid === uid);
}

export function fsGetAgentInstance(instanceId) {
  return _data.userAgents[instanceId] || null;
}

export function fsInstallAgent(instance) {
  _data.userAgents[instance.instanceId] = instance;
  scheduleSave();
  return instance;
}

export function fsUpdateAgentInstance(instanceId, patch) {
  const existing = _data.userAgents[instanceId];
  if (existing) {
    _data.userAgents[instanceId] = { ...existing, ...patch };
    scheduleSave();
  }
}

export function fsDeleteAgentInstance(instanceId) {
  delete _data.userAgents[instanceId];
  scheduleSave();
}

// ── Workers ───────────────────────────────────────────────────────────────────
// The persistent worker the user hires and names ("Maya — Growth"). Surfaced
// in the UI as an *Agent*; called a worker in code because "agent" is already
// the installed workflow instance, three modules deep.

export function fsGetWorkers(uid) {
  return Object.values(_data.workers).filter(w => w.uid === uid);
}

export function fsGetWorker(workerId) {
  return _data.workers[workerId] || null;
}

export function fsPutWorker(worker) {
  _data.workers[worker.workerId] = worker;
  scheduleSave();
  return worker;
}

export function fsUpdateWorker(workerId, patch) {
  const existing = _data.workers[workerId];
  if (existing) {
    _data.workers[workerId] = { ...existing, ...patch };
    scheduleSave();
  }
  return _data.workers[workerId] || null;
}

export function fsDeleteWorker(workerId) {
  delete _data.workers[workerId];
  scheduleSave();
}

// ── Executions ────────────────────────────────────────────────────────────────

export function fsLogExecution(instanceId, entry) {
  if (!_data.executions[instanceId]) _data.executions[instanceId] = [];
  const list = _data.executions[instanceId];
  // A run now writes twice — once as 'running' when it starts, once with the
  // final result — so this has to update in place on the second write rather
  // than append a duplicate row for the same execution.
  const at = entry.id ? list.findIndex(e => e.id === entry.id) : -1;
  if (at >= 0) list[at] = { ...list[at], ...entry };
  else list.push(entry);
  if (list.length > 200) _data.executions[instanceId] = list.slice(-200);
  scheduleSave();
}

// Unfinished runs across a user's agents, newest first — backs the dashboard's
// Active Work band on the dev/file path.
export function fsGetActiveRuns(uid) {
  const out = [];
  for (const agent of fsGetUserAgents(uid)) {
    for (const e of _data.executions[agent.instanceId] || []) {
      if (e.status === 'running' || e.status === 'awaiting_approval') {
        out.push({ ...e, agentTitle: agent.title, agentIcon: agent.icon || '\u{1F916}' });
      }
    }
  }
  return out.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

export function fsGetExecutionLogs(instanceId, limit = 50) {
  const logs = _data.executions[instanceId] || [];
  return logs.slice(-limit).reverse();
}

// ── Marketplace ───────────────────────────────────────────────────────────────

export function fsGetMarketplaceAgents() {
  return _data.marketplaceAgents;
}

export function fsAddMarketplaceAgent(agent) {
  _data.marketplaceAgents.push(agent);
  scheduleSave();
  return agent;
}

// ── Subscriptions ─────────────────────────────────────────────────────────────

export function fsGetSubscription(uid) {
  return _data.subscriptions[uid] || null;
}

export function fsSetSubscription(uid, data) {
  _data.subscriptions[uid] = { ...(_data.subscriptions[uid] || {}), ...data, uid };
  scheduleSave();
}

// ── All agent instances (cross-user scan for trigger dispatch) ────────────────

export function fsGetAllAgentInstances() {
  return Object.values(_data.userAgents);
}

// ── Credentials (for dev persistence) ────────────────────────────────────────

export function fsGetCredentials(uid) {
  return _data.credentials[uid] || {};
}

export function fsSetCredential(uid, key, value) {
  if (!_data.credentials[uid]) _data.credentials[uid] = {};
  _data.credentials[uid][key] = value;
  scheduleSave();
}

export function fsDeleteCredential(uid, key) {
  if (_data.credentials[uid]) {
    delete _data.credentials[uid][key];
    scheduleSave();
  }
}

// ── Account deletion ──────────────────────────────────────────────────────────
// File-store has no foreign-key cascades, so every section this module
// tracks for a uid needs an explicit delete here — mirrors the scope of
// store.js's Supabase-mode deleteUser (user row + owned agent instances +
// their execution logs + subscription + credentials).
export function fsDeleteUser(uid) {
  delete _data.users[uid];
  for (const [instanceId, agent] of Object.entries(_data.userAgents)) {
    if (agent.uid === uid) {
      delete _data.userAgents[instanceId];
      delete _data.executions[instanceId];
    }
  }
  delete _data.subscriptions[uid];
  delete _data.credentials[uid];
  scheduleSave();
}

// ── Noctus 2: apps ────────────────────────────────────────────────────────────
// Published app definitions, installed app instances, their outputs, and the
// add/like counters. Same debounced single-file persistence as everything else.

export function fsListApps()              { return Object.values(_data.apps); }
export function fsGetApp(appId)           { return _data.apps[appId] || null; }
export function fsPutApp(app)             { _data.apps[app.id] = app; scheduleSave(); return app; }
export function fsDeleteApp(appId)        { delete _data.apps[appId]; scheduleSave(); }

export function fsListAppInstances(uid)   { return Object.values(_data.appInstances).filter(i => i.uid === uid); }
export function fsListAllAppInstances()   { return Object.values(_data.appInstances); }
export function fsGetAppInstance(id)      { return _data.appInstances[id] || null; }
export function fsPutAppInstance(inst)    { _data.appInstances[inst.instanceId] = inst; scheduleSave(); return inst; }
export function fsDeleteAppInstance(id) {
  delete _data.appInstances[id];
  for (const [oid, o] of Object.entries(_data.appOutputs)) if (o.instanceId === id) delete _data.appOutputs[oid];
  scheduleSave();
}

export function fsListAppOutputs(instanceId) {
  return Object.values(_data.appOutputs).filter(o => o.instanceId === instanceId);
}
export function fsListUserOutputsSince(uid, sinceIso) {
  return Object.values(_data.appOutputs).filter(o => o.uid === uid && o.createdAt >= sinceIso);
}
export function fsGetAppOutput(id)        { return _data.appOutputs[id] || null; }
export function fsPutAppOutput(out)       { _data.appOutputs[out.outputId] = out; scheduleSave(); return out; }
export function fsDeleteAppOutput(id)     { delete _data.appOutputs[id]; scheduleSave(); }

export function fsGetAppStats()           { return _data.appStats; }
export function fsBumpAppStat(appId, field, delta) {
  const s = _data.appStats[appId] ||= { adds: 0, likes: 0, runs: 0 };
  s[field] = Math.max(0, (s[field] || 0) + delta);
  scheduleSave();
  return s;
}
export function fsGetAppLikes(uid)        { return _data.appLikes[uid] || []; }
export function fsSetAppLike(uid, appId, on) {
  const list = new Set(_data.appLikes[uid] || []);
  if (on) list.add(appId); else list.delete(appId);
  _data.appLikes[uid] = [...list];
  scheduleSave();
}

// App knowledge (uploaded file text) for dev users — prod uses agent_memory.
export function fsListKnowledge(memId) {
  return Object.entries(_data.appKnowledge[memId] || {}).map(([key, v]) => ({ key, value: v.value, updatedAt: v.updatedAt }));
}
export function fsPutKnowledge(memId, key, value) {
  (_data.appKnowledge[memId] ||= {})[key] = { value, updatedAt: new Date().toISOString() };
  scheduleSave();
}
export function fsDeleteKnowledge(memId, key) {
  if (_data.appKnowledge[memId]) delete _data.appKnowledge[memId][key];
  scheduleSave();
}
