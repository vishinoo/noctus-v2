/**
 * Persistence for Noctus 2 apps.
 *
 *   app_catalog    published app definitions (user-built; built-ins live in code)
 *   app_instances  an app a user built or added — its own agents, data, files
 *   app_outputs    everything an app produced: memos, quizzes, drafts
 *   app_stats      add / like / run counters per app id (built-in or published)
 *   app_likes      who liked what
 *
 * Rows keep the whole object in a `data` JSONB column plus the few columns we
 * filter on. Apps change shape as they're edited (new agents, collections,
 * commands) and a column per field would turn every product change into a
 * migration. The schema is in db/migrations/2026-09-24_noctus2_apps.sql.
 *
 * Same routing rule as the rest of the data layer: the dev-bypass user, or no
 * Supabase at all, goes to the JSON file store.
 */
import { supabase } from '../lib/supabase.js';
import {
  fsListApps, fsGetApp, fsPutApp, fsDeleteApp,
  fsListAppInstances, fsListAllAppInstances, fsGetAppInstance, fsPutAppInstance, fsDeleteAppInstance,
  fsListAppOutputs, fsListUserOutputsSince, fsGetAppOutput, fsPutAppOutput, fsDeleteAppOutput,
  fsGetAppStats, fsBumpAppStat, fsGetAppLikes, fsSetAppLike,
  fsListKnowledge, fsPutKnowledge, fsDeleteKnowledge,
} from './fileStore.js';
import { writeMemory, listMemory, deleteMemory } from './memory.js';

const DEV_UID = 'dev-user-123';
const useFs = (uid) => !supabase() || uid === DEV_UID;

function fail(where, error) {
  if (error) throw new Error(`[appStore] ${where}: ${error.message}`);
}

// ── Published apps ────────────────────────────────────────────────────────────

/** Every published app the viewer may see: public ones, plus their own. */
export async function listPublishedApps(viewerUid = null) {
  const out = fsListApps();
  const sb = supabase();
  if (sb) {
    const { data, error } = await sb.from('app_catalog').select('data');
    if (!error) out.push(...(data || []).map(r => r.data));
  }
  const seen = new Set();
  return out.filter(a => {
    if (!a || seen.has(a.id)) return false;
    seen.add(a.id);
    return a.visibility === 'public' || a.ownerUid === viewerUid;
  });
}

export async function getPublishedApp(appId) {
  const local = fsGetApp(appId);
  if (local) return local;
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.from('app_catalog').select('data').eq('app_id', appId).maybeSingle();
  return data?.data || null;
}

export async function savePublishedApp(app) {
  const stamped = { ...app, updatedAt: new Date().toISOString() };
  if (useFs(app.ownerUid)) return fsPutApp(stamped);
  const { error } = await supabase().from('app_catalog').upsert({
    app_id: stamped.id, owner_uid: stamped.ownerUid, visibility: stamped.visibility,
    data: stamped, updated_at: stamped.updatedAt,
  }, { onConflict: 'app_id' });
  fail('savePublishedApp', error);
  return stamped;
}

/** Take a published app off Explore (the owner's own copies are untouched). */
export async function deletePublishedApp(app) {
  if (fsGetApp(app.id)) fsDeleteApp(app.id);
  const sb = supabase();
  if (sb && !useFs(app.ownerUid)) {
    const { error } = await sb.from('app_catalog').delete().eq('app_id', app.id);
    fail('deletePublishedApp', error);
  }
}

// ── Stats and likes ───────────────────────────────────────────────────────────

/** appId → { adds, likes, runs } increments recorded on top of any baseline. */
export async function getAppStats() {
  const stats = { ...fsGetAppStats() };
  const sb = supabase();
  if (sb) {
    const { data } = await sb.from('app_stats').select('app_id, adds, likes, runs');
    for (const r of data || []) {
      const s = stats[r.app_id] || { adds: 0, likes: 0, runs: 0 };
      stats[r.app_id] = { adds: s.adds + (r.adds || 0), likes: s.likes + (r.likes || 0), runs: s.runs + (r.runs || 0) };
    }
  }
  return stats;
}

export async function bumpAppStat(appId, field, delta, uid) {
  if (useFs(uid)) return fsBumpAppStat(appId, field, delta);
  const sb = supabase();
  // Read-modify-write is fine at this scale; a counter drifting by one under a
  // race costs nothing. An rpc increment is the upgrade if it ever matters.
  const { data } = await sb.from('app_stats').select('*').eq('app_id', appId).maybeSingle();
  const row = data || { app_id: appId, adds: 0, likes: 0, runs: 0 };
  row[field] = Math.max(0, (row[field] || 0) + delta);
  const { error } = await sb.from('app_stats').upsert(row, { onConflict: 'app_id' });
  fail('bumpAppStat', error);
  return row;
}

export async function getLikedAppIds(uid) {
  if (useFs(uid)) return fsGetAppLikes(uid);
  const { data } = await supabase().from('app_likes').select('app_id').eq('uid', uid);
  return (data || []).map(r => r.app_id);
}

export async function setAppLike(uid, appId, on) {
  if (useFs(uid)) return fsSetAppLike(uid, appId, on);
  const sb = supabase();
  if (on) {
    const { error } = await sb.from('app_likes').upsert({ uid, app_id: appId }, { onConflict: 'uid,app_id' });
    fail('setAppLike', error);
  } else {
    const { error } = await sb.from('app_likes').delete().eq('uid', uid).eq('app_id', appId);
    fail('setAppLike', error);
  }
}

// ── Instances ─────────────────────────────────────────────────────────────────

export async function listAppInstances(uid) {
  if (useFs(uid)) return fsListAppInstances(uid);
  const { data, error } = await supabase().from('app_instances').select('data').eq('uid', uid);
  fail('listAppInstances', error);
  return (data || []).map(r => r.data);
}

// Background jobs (schedules, replies, goal reviews) touch the shared database only on the
// production server: a local dev server must never run, or charge for, real users' agents.
const remoteJobs = () => process.env.NODE_ENV === 'production' || process.env.REMOTE_JOBS === 'on';

/** Every instance, in full, for background jobs. Dev-file instances included. */
export async function listAllAppInstances() {
  const all = [...fsListAllAppInstances()];
  const sb = supabase();
  if (sb && remoteJobs()) {
    const { data } = await sb.from('app_instances').select('data');
    all.push(...(data || []).map(r => r.data));
  }
  return all;
}

/**
 * Just some top-level fields of every instance (plus instanceId and uid), for a
 * background job that only needs to decide what to load: the scheduler reads
 * agents and time zones every minute without pulling every app's data rows.
 */
export async function listAllInstanceFields(fields) {
  const pick = (i) => ({ instanceId: i.instanceId, uid: i.uid, ...Object.fromEntries(fields.map(f => [f, i[f]])) });
  const all = fsListAllAppInstances().map(pick);
  const sb = supabase();
  if (sb && remoteJobs()) {
    const { data, error } = await sb.from('app_instances').select(['instance_id', 'uid', ...fields.map(f => `${f}:data->${f}`)].join(', '));
    if (error) throw new Error(`[appStore] listAllInstanceFields: ${error.message}`);
    all.push(...(data || []).map(r => ({ instanceId: r.instance_id, uid: r.uid, ...Object.fromEntries(fields.map(f => [f, r[f] ?? null])) })));
  }
  return all;
}

export async function getAppInstance(instanceId) {
  const local = fsGetAppInstance(instanceId);
  if (local) return local;
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.from('app_instances').select('data').eq('instance_id', instanceId).maybeSingle();
  return data?.data || null;
}

export async function putAppInstance(inst) {
  const stamped = { ...inst, updatedAt: new Date().toISOString() };
  if (useFs(inst.uid)) return fsPutAppInstance(stamped);
  const { error } = await supabase().from('app_instances').upsert({
    instance_id: stamped.instanceId, uid: stamped.uid, app_id: stamped.appId,
    data: stamped, updated_at: stamped.updatedAt,
  }, { onConflict: 'instance_id' });
  fail('putAppInstance', error);
  return stamped;
}

export async function deleteAppInstance(inst) {
  if (useFs(inst.uid)) return fsDeleteAppInstance(inst.instanceId);
  const sb = supabase();
  await sb.from('app_outputs').delete().eq('instance_id', inst.instanceId);
  const { error } = await sb.from('app_instances').delete().eq('instance_id', inst.instanceId);
  fail('deleteAppInstance', error);
}

// ── Outputs ───────────────────────────────────────────────────────────────────

export async function listAppOutputs(inst, limit = 60) {
  let rows;
  if (useFs(inst.uid)) rows = fsListAppOutputs(inst.instanceId);
  else {
    const { data, error } = await supabase().from('app_outputs').select('data')
      .eq('instance_id', inst.instanceId).order('created_at', { ascending: false }).limit(limit);
    fail('listAppOutputs', error);
    rows = (data || []).map(r => r.data);
  }
  // A run lives in the server process; if the process restarted mid-run, the
  // output would say "running" forever. The engine caps runs at 2 minutes, so
  // anything still running after 5 was interrupted — say so, and persist it.
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const o of rows) {
    if (o.status === 'running' && new Date(o.createdAt).getTime() < cutoff) {
      o.status = 'failed';
      o.error = 'This run was interrupted before it finished. Try again.';
      o.finishedAt = new Date().toISOString();
      await putAppOutput(o).catch(() => {});
    }
  }
  return rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, limit);
}

/**
 * Per app: how many results and the latest one's time, for the app list. One light
 * query (two columns) instead of every app's full results with their text.
 */
export async function outputStatsByApp(uid, instanceIds) {
  const out = Object.fromEntries(instanceIds.map(id => [id, { count: 0, last: null }]));
  if (useFs(uid)) {
    for (const id of instanceIds) {
      const list = fsListAppOutputs(id);
      out[id] = { count: list.length, last: list.reduce((m, o) => (o.createdAt > (m || '') ? o.createdAt : m), null) };
    }
    return out;
  }
  const { data, error } = await supabase().from('app_outputs').select('instance_id, created_at').eq('uid', uid).order('created_at', { ascending: false }).limit(5000);
  fail('outputStatsByApp', error);
  for (const r of data || []) {
    const s = out[r.instance_id];
    if (!s) continue;
    s.count++;
    if (!s.last) s.last = r.created_at;
  }
  return out;
}

export async function getAppOutput(outputId, uid) {
  if (useFs(uid)) return fsGetAppOutput(outputId);
  const { data } = await supabase().from('app_outputs').select('data').eq('output_id', outputId).maybeSingle();
  return data?.data || null;
}

export async function putAppOutput(out) {
  if (useFs(out.uid)) return fsPutAppOutput(out);
  const { error } = await supabase().from('app_outputs').upsert({
    output_id: out.outputId, instance_id: out.instanceId, uid: out.uid,
    data: out, created_at: out.createdAt,
  }, { onConflict: 'output_id' });
  fail('putAppOutput', error);
  return out;
}

export async function deleteAppOutput(out) {
  if (useFs(out.uid)) return fsDeleteAppOutput(out.outputId);
  const { error } = await supabase().from('app_outputs').delete().eq('output_id', out.outputId);
  fail('deleteAppOutput', error);
}

/** How many agent runs this user has started since a date — for the free allowance. */
export async function countRunsSince(uid, sinceIso) {
  if (useFs(uid)) return fsListUserOutputsSince(uid, sinceIso).filter(o => o.agentKey).length;
  const { data } = await supabase().from('app_outputs').select('data').eq('uid', uid).gte('created_at', sinceIso);
  return (data || []).filter(r => r.data?.agentKey).length;
}

// ── Knowledge (uploaded file text) ────────────────────────────────────────────
// Production keeps it in the existing agent_memory table under the app's
// memory id ("app:<instance>"), which is where extractKnowledge already looks.
// Dev users keep it in the file store, like the rest of their data.

export async function putKnowledge(inst, memId, key, text) {
  if (useFs(inst.uid)) return fsPutKnowledge(memId, key, text);
  await writeMemory(memId, key, text);
}
export async function listKnowledge(inst, memId) {
  if (useFs(inst.uid)) return fsListKnowledge(memId);
  return listMemory(memId);
}
export async function deleteKnowledge(inst, memId, key) {
  if (useFs(inst.uid)) return fsDeleteKnowledge(memId, key);
  await deleteMemory(memId, key);
}
