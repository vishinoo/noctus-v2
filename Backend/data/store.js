import { supabase } from '../lib/supabase.js';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { MARKETPLACE_SEED } from './agents.js';
import {
  fsGetUser, fsUpsertUser,
  fsGetUserAgents, fsGetAgentInstance, fsInstallAgent, fsUpdateAgentInstance, fsDeleteAgentInstance,
  fsLogExecution, fsGetExecutionLogs, fsGetActiveRuns,
  fsGetMarketplaceAgents, fsAddMarketplaceAgent,
  fsGetSubscription, fsSetSubscription,
  fsGetAllAgentInstances,
  fsDeleteUser,
} from './fileStore.js';

export { BUILTIN_AGENTS, BUILTIN_AGENTS_BY_ID, SPARKS } from './agents.js';

// ── In-memory phone index (not worth persisting) ───────────────────────────────
const phoneIndex = new Map();

// Dev bypass user never exists in Supabase — always use file storage for it
const DEV_UID = 'dev-user-123';
const useFs = (uid) => !supabase() || uid === DEV_UID;

// ── User row mappers ──────────────────────────────────────────────────────────

function userToDb(uid, data) {
  const row = { uid };
  if (data.email           !== undefined) row.email              = data.email;
  if (data.name            !== undefined) row.name               = data.name;
  if (data.avatar          !== undefined) row.avatar             = data.avatar;
  if (data.plan            !== undefined) row.plan               = data.plan;
  if (data.onboardingComplete !== undefined) row.onboarding_complete = data.onboardingComplete;
  if (data.createdAt       !== undefined) row.created_at         = data.createdAt;
  row.updated_at = new Date().toISOString();

  // Onboarding fields packed into JSONB
  const onboardingKeys = ['companyName', 'companyDescription', 'industry', 'integrations', 'selectedAgentIds', 'redeemedPromo', 'trialExpiry', 'trialPlan', 'firstName', 'role', 'handle', 'bio'];
  const hasOnboarding = onboardingKeys.some(k => data[k] !== undefined);
  if (hasOnboarding) {
    const existing = data._existingOnboardingData || {};
    const merged = { ...existing };
    for (const k of onboardingKeys) {
      if (data[k] !== undefined) merged[k] = data[k];
    }
    row.onboarding_data = merged;
  }
  return row;
}

function userFromDb(row) {
  if (!row) return null;
  const ob = row.onboarding_data || {};
  return {
    uid:                row.uid,
    email:              row.email,
    name:               row.name,
    avatar:             row.avatar,
    plan:               row.plan,
    onboardingComplete: row.onboarding_complete ?? false,
    onboardingData:     ob,
    // Flatten onboarding fields so callers can read companyName etc. directly
    ...ob,
    createdAt:  row.created_at,
    updatedAt:  row.updated_at,
  };
}

// ── Agent row mappers ─────────────────────────────────────────────────────────

function agentFromDb(row) {
  if (!row) return null;
  return {
    instanceId:       row.instance_id,
    uid:              row.uid,
    agentId:          row.agent_id,
    title:            row.title,
    icon:             row.icon,
    status:           row.status,
    bindings:         row.bindings         || {},
    workflow:         row.workflow         || { nodes: [], edges: [] },
    requiredBindings: row.required_bindings || [],
    kpiData:          row.kpi_data         || { executions: 0, successRate: 0, revenue: 0 },
    installedAt:      row.installed_at,
    lastRunAt:        row.last_run_at,
    webhookSecret:    row.webhook_secret   || null,
  };
}

function agentToDb(obj) {
  return {
    instance_id:       obj.instanceId,
    uid:               obj.uid,
    agent_id:          obj.agentId,
    title:             obj.title,
    icon:              obj.icon,
    status:            obj.status,
    bindings:          obj.bindings,
    workflow:          obj.workflow,
    required_bindings: obj.requiredBindings,
    kpi_data:          obj.kpiData,
    installed_at:      obj.installedAt,
    last_run_at:       obj.lastRunAt,
    webhook_secret:    obj.webhookSecret,
  };
}

// ── Execution row mappers ─────────────────────────────────────────────────────

function executionToDb(obj) {
  return {
    id:              obj.id,
    instance_id:     obj.instanceId,
    success:         obj.success,
    duration:        obj.duration,
    steps:           obj.steps,
    error:           obj.error,
    has_errors:      obj.hasErrors,
    steps_total:     obj.stepsTotal,
    steps_succeeded: obj.stepsSucceeded,
    steps_failed:    obj.stepsFailed,
    steps_skipped:   obj.stepsSkipped,
    status:          obj.status,
    timestamp:       obj.timestamp,
  };
}

function executionFromDb(row) {
  if (!row) return null;
  return {
    id:             row.id,
    instanceId:     row.instance_id,
    success:        row.success,
    duration:       row.duration,
    steps:          row.steps,
    error:          row.error,
    hasErrors:      row.has_errors,
    stepsTotal:     row.steps_total,
    stepsSucceeded: row.steps_succeeded,
    stepsFailed:    row.steps_failed,
    stepsSkipped:   row.steps_skipped,
    status:         row.status,
    timestamp:      row.timestamp,
  };
}

// ── Subscription row mappers ──────────────────────────────────────────────────

function subFromDb(row) {
  if (!row) return null;
  return {
    uid:                  row.uid,
    planId:               row.plan_id,
    status:               row.status,
    stripeCustomerId:     row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    startedAt:            row.started_at,
    currentPeriodEnd:     row.current_period_end,
    cancelAtPeriodEnd:    row.cancel_at_period_end,
    hasPaymentMethod:     row.has_payment_method || false,
    pendingPlanId:            row.pending_plan_id || null,
    pendingPlanEffectiveAt:   row.pending_plan_effective_at || null,
  };
}

function subToDb(uid, obj) {
  const row = { uid };
  if (obj.planId               !== undefined) row.plan_id               = obj.planId;
  if (obj.status               !== undefined) row.status                = obj.status;
  if (obj.stripeCustomerId     !== undefined) row.stripe_customer_id    = obj.stripeCustomerId;
  if (obj.stripeSubscriptionId !== undefined) row.stripe_subscription_id = obj.stripeSubscriptionId;
  if (obj.startedAt            !== undefined) row.started_at            = obj.startedAt;
  if (obj.currentPeriodEnd     !== undefined) row.current_period_end    = obj.currentPeriodEnd;
  if (obj.cancelAtPeriodEnd    !== undefined) row.cancel_at_period_end  = obj.cancelAtPeriodEnd;
  if (obj.hasPaymentMethod     !== undefined) row.has_payment_method    = obj.hasPaymentMethod;
  if (obj.pendingPlanId            !== undefined) row.pending_plan_id              = obj.pendingPlanId;
  if (obj.pendingPlanEffectiveAt   !== undefined) row.pending_plan_effective_at    = obj.pendingPlanEffectiveAt;
  return row;
}

// ── Marketplace row mappers ───────────────────────────────────────────────────

function marketplaceFromDb(row) {
  if (!row) return null;
  return {
    id:           row.id,
    title:        row.title,
    description:  row.description,
    category:     row.category,
    price:        row.price,
    tags:         row.tags,
    workflow:     row.workflow,
    author:       row.author,
    authorUid:    row.author_uid,
    authorAvatar: row.author_avatar,
    internalOnly: row.internal_only,
    verified:     row.verified,
    likes:        row.likes,
    installs:     row.installs,
    icon:         row.icon,
    image:        row.image,
    createdAt:    row.created_at,
  };
}

function marketplaceToDb(obj) {
  return {
    id:           obj.id,
    title:        obj.title,
    description:  obj.description,
    category:     obj.category,
    price:        obj.price,
    tags:         obj.tags,
    workflow:     obj.workflow,
    author:       obj.author,
    author_uid:   obj.authorUid,
    author_avatar: obj.authorAvatar,
    internal_only: obj.internalOnly || false,
    verified:     obj.verified,
    likes:        obj.likes,
    installs:     obj.installs,
    icon:         obj.icon,
    image:        obj.image,
    created_at:   obj.createdAt,
  };
}

// ── Users ─────────────────────────────────────────────────────────────────────

export async function getUser(uid) {
  const sb = supabase();
  if (!sb) return fsGetUser(uid);
  const { data, error } = await sb.from('users').select('*').eq('uid', uid).single();
  // PGRST116 = no row found, expected for brand-new users. Anything else
  // (e.g. a missing column) is a real problem masquerading as "user not found",
  // which previously caused new-user onboarding to silently reset on every login.
  if (error && error.code !== 'PGRST116') console.error('[store] getUser failed:', error.message);
  return userFromDb(data);
}

export async function getUserByEmail(email) {
  if (!supabase()) return null;
  const { data, error } = await supabase().from('users').select('*').eq('email', email).single();
  if (error && error.code !== 'PGRST116') console.error('[store] getUserByEmail failed:', error.message);
  return userFromDb(data);
}

export async function upsertUser(uid, data) {
  const sb = supabase();
  if (!sb) {
    return fsUpsertUser(uid, data);
  }
  // Fetch existing row so we can merge onboarding_data JSONB correctly
  const existing = await getUser(uid);
  const rowData = { ...data, _existingOnboardingData: existing?.onboardingData };
  const row = userToDb(uid, rowData);
  const { data: upserted, error } = await sb.from('users').upsert(row, { onConflict: 'uid' }).select().single();
  if (error) console.error('[store] upsertUser failed — write did NOT persist:', error.message);
  return userFromDb(upserted) || { ...existing, ...data, uid };
}

export async function getEffectivePlan(uid) {
  const user = await getUser(uid);
  if (!user) return 'free';
  const plan = user.plan || 'free';
  if (user.trialPlan && user.trialPlan !== 'free' && user.trialExpiry) {
    const exp = Date.parse(user.trialExpiry);
    if (Number.isNaN(exp) || exp < Date.now()) {
      if (plan === user.trialPlan) {
        await upsertUser(uid, { plan: 'free', trialPlan: null, trialExpiry: null }).catch(() => {});
        return 'free';
      }
      await upsertUser(uid, { trialPlan: null, trialExpiry: null }).catch(() => {});
    }
  }
  return plan;
}

// ── Agent instances ───────────────────────────────────────────────────────────

export async function getUserAgents(uid) {
  if (useFs(uid)) return fsGetUserAgents(uid) || [];
  const sb = supabase();
  const { data } = await sb.from('user_agents').select('*').eq('uid', uid);
  return (data || []).map(agentFromDb);
}

export async function getAgentInstance(instanceId) {
  const fsResult = fsGetAgentInstance(instanceId);
  if (fsResult) return fsResult; // fileStore objects already camelCase
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.from('user_agents').select('*').eq('instance_id', instanceId).single();
  return agentFromDb(data);
}

export async function installAgent(uid, template) {
  const instance = {
    instanceId:       uuidv4(),
    uid,
    agentId:          template.id,
    title:            template.title,
    icon:             template.icon,
    status:           'pending_setup',
    bindings:         {},
    installedAt:      new Date().toISOString(),
    kpiData:          { executions: 0, successRate: 0, revenue: 0 },
    workflow:         template.workflow || { nodes: [], edges: [] },
    requiredBindings: template.requiredBindings || [],
    webhookSecret:    crypto.randomBytes(24).toString('hex'),
  };
  if (useFs(uid)) {
    fsInstallAgent(instance);
  } else {
    const sb = supabase();
    await sb.from('user_agents').insert(agentToDb(instance));
  }
  return instance;
}

export async function updateAgentInstance(instanceId, data) {
  if (fsGetAgentInstance(instanceId)) {
    fsUpdateAgentInstance(instanceId, data);
    return;
  }
  const sb = supabase();
  if (!sb) return;
  const fieldMap = {
    status:           'status',
    bindings:         'bindings',
    workflow:         'workflow',
    kpiData:          'kpi_data',
    requiredBindings: 'required_bindings',
    title:            'title',
    icon:             'icon',
    lastRunAt:        'last_run_at',
  };
  const dbUpdate = {};
  for (const [key, val] of Object.entries(data)) {
    dbUpdate[fieldMap[key] || key] = val;
  }
  await sb.from('user_agents').update(dbUpdate).eq('instance_id', instanceId);
}

// Same effect as calling updateAgentInstance(id, { status }) once per id,
// but as a single query in Supabase mode instead of N sequential round
// trips — used by reEvaluateAgentStatuses, which can touch every agent a
// user owns on a single credential connect/disconnect. Checks where the
// first id actually lives (matching updateAgentInstance's own per-instance
// check) rather than whether Supabase is configured at all — the dev-bypass
// user's instances live in the file store even when Supabase is configured
// for everyone else, and instanceIds here always belong to one uid so they
// share the same store.
export async function batchUpdateAgentStatus(instanceIds, status) {
  if (!instanceIds.length) return;
  if (fsGetAgentInstance(instanceIds[0])) {
    for (const id of instanceIds) fsUpdateAgentInstance(id, { status });
    return;
  }
  const sb = supabase();
  if (!sb) return;
  await sb.from('user_agents').update({ status }).in('instance_id', instanceIds);
}

export async function deleteAgentInstance(instanceId) {
  if (fsGetAgentInstance(instanceId)) {
    fsDeleteAgentInstance(instanceId);
    return;
  }
  const sb = supabase();
  if (!sb) return;
  await sb.from('user_agents').delete().eq('instance_id', instanceId);
}

// ── Execution logs ────────────────────────────────────────────────────────────

// A run writes its row twice: startExecution() when it begins, logExecution()
// when it settles. Both go through the same upsert keyed on the executor's
// executionId, so the row moves 'running' -> 'success'/'failed'/'awaiting_approval'
// in place instead of accumulating one row per phase.
//
// The id is the executor's executionId (exec_<ts>_<rand>), not a fresh uuid —
// that's what lets the second write find the first one. Rows written before
// this change kept a uuid id and simply never get updated again, which is
// correct: they were already final when they were written.
async function upsertExecution(instanceId, entry, uid) {
  const resolvedUid = uid || fsGetAgentInstance(instanceId)?.uid;
  if (useFs(resolvedUid)) {
    fsLogExecution(instanceId, entry);
  } else {
    const sb = supabase();
    if (sb) await sb.from('executions').upsert(executionToDb(entry), { onConflict: 'id' });
  }
  return entry;
}

/** Mark a run in-flight the moment it starts, so the dashboard can see it. */
export async function startExecution(instanceId, executionId, uid) {
  return upsertExecution(instanceId, {
    id: executionId, instanceId, status: 'running',
    timestamp: new Date().toISOString(),
    stepsTotal: 0, stepsSucceeded: 0, stepsFailed: 0, stepsSkipped: 0,
  }, uid);
}

// uid is optional but required for correct fileStore routing when Supabase is configured
export async function logExecution(instanceId, result, uid) {
  const status = result.status
    || (result.awaitingApproval ? 'awaiting_approval' : result.success ? 'success' : 'failed');
  const entry = {
    id: result.executionId || uuidv4(),
    instanceId, timestamp: new Date().toISOString(),
    ...result, status,
  };
  return upsertExecution(instanceId, entry, uid);
}

/**
 * Every unfinished run belonging to a user, newest first. This is the durable
 * replacement for the client-side `runningAgents` map, which only ever existed
 * in the tab that started the run and vanished on refresh.
 */
export async function getActiveRuns(uid) {
  // A 'running' row is only ever written by a live process. If that process
  // dies mid-run nothing ever settles the row, so anything still marked
  // running past the executor's own hard timeout is stale by definition and
  // must not sit in the dashboard's Active Work band forever.
  // 'awaiting_approval' is excluded from this — those legitimately persist
  // until the user answers or the approval expires.
  const staleAfter = (parseInt(process.env.AGENT_TIMEOUT_MS) || 120_000) * 2;
  const fresh = r => r.status !== 'running' || (Date.now() - new Date(r.timestamp).getTime()) < staleAfter;

  if (useFs(uid)) return fsGetActiveRuns(uid).filter(fresh);
  const sb = supabase();
  if (!sb) return [];
  const { data: agentRows } = await sb
    .from('user_agents')
    .select('instance_id, title, icon')
    .eq('uid', uid);
  if (!agentRows?.length) return [];
  const agentMap = new Map(agentRows.map(r => [r.instance_id, { title: r.title, icon: r.icon || '\u{1F916}' }]));
  const { data } = await sb
    .from('executions')
    .select('*')
    .in('instance_id', agentRows.map(r => r.instance_id))
    .in('status', ['running', 'awaiting_approval'])
    .order('timestamp', { ascending: false })
    .limit(50);
  return (data || []).map(row => ({
    ...executionFromDb(row),
    agentTitle: agentMap.get(row.instance_id)?.title || 'Agent',
    agentIcon:  agentMap.get(row.instance_id)?.icon  || '\u{1F916}',
  })).filter(fresh);
}

export async function getExecutionLogs(instanceId, limit = 50) {
  // Resolve uid from the agent instance to pick the correct storage backend
  const agentUid = fsGetAgentInstance(instanceId)?.uid;
  if (useFs(agentUid)) {
    return fsGetExecutionLogs(instanceId, limit);
  }
  const sb = supabase();
  if (!sb) return fsGetExecutionLogs(instanceId, limit);
  const { data } = await sb
    .from('executions')
    .select('*')
    .eq('instance_id', instanceId)
    .order('timestamp', { ascending: false })
    .limit(limit);
  return (data || []).map(executionFromDb);
}

export async function getRecentActivity(uid, limit = 15) {
  if (useFs(uid)) {
    const agents = fsGetUserAgents(uid);
    const all = [];
    for (const a of agents) {
      const logs = fsGetExecutionLogs(a.instanceId, 50).reverse();
      for (const l of logs) all.push({ ...l, agentTitle: a.title, agentIcon: a.icon || '🤖' });
    }
    return all.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, limit);
  }
  const sb = supabase();
  if (!sb) return [];
  const { data: agentRows } = await sb
    .from('user_agents')
    .select('instance_id, title, icon')
    .eq('uid', uid);
  if (!agentRows || agentRows.length === 0) return [];
  const instanceIds = agentRows.map(r => r.instance_id);
  const agentMap = new Map(agentRows.map(r => [r.instance_id, { title: r.title, icon: r.icon || '🤖' }]));
  const { data } = await sb
    .from('executions')
    .select('*')
    .in('instance_id', instanceIds)
    .order('timestamp', { ascending: false })
    .limit(limit);
  return (data || []).map(row => ({
    ...executionFromDb(row),
    agentTitle: agentMap.get(row.instance_id)?.title || 'Agent',
    agentIcon:  agentMap.get(row.instance_id)?.icon  || '🤖',
  }));
}

// ── Subscriptions ─────────────────────────────────────────────────────────────

export async function getSubscription(uid) {
  const sb = supabase();
  if (!sb) return fsGetSubscription(uid);
  const { data } = await sb.from('subscriptions').select('*').eq('uid', uid).single();
  return subFromDb(data);
}

export async function setSubscription(uid, data) {
  const sb = supabase();
  if (!sb) {
    fsSetSubscription(uid, data);
    return fsGetSubscription(uid);
  }
  await sb.from('subscriptions').upsert(subToDb(uid, data), { onConflict: 'uid' });
  return getSubscription(uid);
}

// ── Marketplace ───────────────────────────────────────────────────────────────

export async function getMarketplaceAgents() {
  const sb = supabase();
  if (!sb) return fsGetMarketplaceAgents();
  const { data } = await sb.from('marketplace_agents').select('*').order('created_at', { ascending: false });
  return (data || []).map(marketplaceFromDb);
}

export async function addMarketplaceAgent(agent) {
  const sb = supabase();
  if (!sb) return fsAddMarketplaceAgent(agent);
  await sb.from('marketplace_agents').insert(marketplaceToDb(agent));
  return agent;
}

// ── Phone index ───────────────────────────────────────────────────────────────

export async function getUserByTwilioNumber(fromNumber) {
  const sb = supabase();
  if (!sb) {
    // Only fall back to the dev-bypass user when that bypass is explicitly
    // enabled — an unconfigured Supabase client should not silently route
    // every unmapped inbound call/SMS to a real, payment-gate-exempt account.
    const devFallback = process.env.DEV_AUTH_BYPASS === 'true' ? 'dev-user-123' : null;
    return phoneIndex.get(fromNumber) || devFallback;
  }
  const { data } = await sb.from('phone_index').select('uid').eq('phone_number', fromNumber).single();
  return data?.uid || null;
}

export async function setPhoneIndex(uid, fromNumber) {
  const sb = supabase();
  if (!sb) { phoneIndex.set(fromNumber, uid); return; }
  await sb.from('phone_index').upsert(
    { uid, phone_number: fromNumber, updated_at: new Date().toISOString() },
    { onConflict: 'uid' }
  );
}

// ── Account deletion ──────────────────────────────────────────────────────────

export async function deleteUser(uid) {
  const sb = supabase();
  if (!sb) {
    fsDeleteUser(uid);
    return;
  }
// Cascade delete in order of foreign-key dependency. Most child tables
  // reference users(uid) on delete cascade, but a few (usage_logs,
  // company_profiles) have no FK/cascade defined and would silently survive
  // account deletion. Explicitly delete those, and also explicitly clear
  // user_agents, subscriptions, credentials and contacts so no sensitive
  // rows survive regardless of schema drift.
  await sb.from('usage_logs').delete().eq('uid', uid);
  await sb.from('company_profiles').delete().eq('uid', uid);
  await sb.from('user_agents').delete().eq('uid', uid);
  await sb.from('subscriptions').delete().eq('uid', uid);
  await sb.from('credentials').delete().eq('uid', uid);
  await sb.from('contacts').delete().eq('uid', uid);
  await sb.from('users').delete().eq('uid', uid);
}

// ── Trigger-type lookup ───────────────────────────────────────────────────────

export async function getActiveAgentsByTriggerType(triggerType) {
  const sb = supabase();
  let instances;
  if (!sb) {
    instances = fsGetAllAgentInstances().filter(a => a.status === 'active');
  } else {
    const { data } = await sb.from('user_agents').select('*').eq('status', 'active');
    instances = (data || []).map(agentFromDb);
  }
  return instances.filter(instance => {
    const triggerNode = instance.workflow?.nodes?.find(n => n.type === 'trigger');
    if (!triggerNode) return false;
    if (triggerNode.triggerType) return triggerNode.triggerType === triggerType;
    console.warn(`[store] Agent "${instance.title}" missing triggerType — using label fallback.`);
    return triggerNode.label?.toLowerCase().includes(triggerType.replace(/_/g, ' ').toLowerCase());
  });
}
