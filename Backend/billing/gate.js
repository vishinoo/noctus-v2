/**
 * What each plan allows, enforced in front of /api/apps.
 *
 *   creditGate      middleware: opens a meter for every /api/apps request (so
 *                   its AI calls are charged to the user), refuses AI actions
 *                   when the balance is empty, and applies the plan's limits
 *                   (apps, active automations, files per app).
 *   creditAllowance whether an agent may run now; the agent runner calls it
 *                   for every run, manual or automatic.
 *   modelFor        the model a run actually uses: a premium model the plan
 *                   doesn't include runs on Auto instead (e.g. an added app
 *                   that was published with Opus).
 *   accountState    plan, balance and this month's usage, for the Billing page.
 *
 * Must not import the agent runner (it imports this file).
 */
import { verifyToken } from '../middleware/auth.js';
import { getAppInstance, listAppInstances } from '../data/appStore.js';
import { PLANS, MODEL_TIER, tierAllows, MC, MIN_TO_START_MC, ESTIMATES, TOPUP, typicalRun } from './config.js';
import { getAccount, balance, ensureMonthly, usageThisMonth } from './ledger.js';
import { withMeter, flush, currentMeter } from './meter.js';

const DEV_UID = 'dev-user-123';

/** The user's plan id, with this month's credits granted if they're due. */
export async function planOf(uid) {
  const acc = await getAccount(uid);
  const planId = acc.status === 'active' && PLANS[acc.plan] ? acc.plan : 'free';
  // Free credits renew on the first visit each month; paid plans renew when Stripe says the invoice is paid.
  if (planId === 'free') await ensureMonthly(uid).catch(e => console.warn('[credits] monthly grant failed:', e.message));
  return planId;
}

const total = (b) => b.plan + b.topup;
const outOfCredits = () => Object.assign(new Error('You’re out of credits for now. Top up or upgrade in Settings → Billing, or wait for your monthly credits.'), { status: 402, requiresPayment: true, requiresCredits: true });

/** Whether an agent may start a run now. Same shape the agent runner always used. */
export async function creditAllowance(uid) {
  // The local dev user is charged (so Billing shows real numbers) but never blocked.
  if (uid === DEV_UID) return { ok: true, freeRun: true };
  await planOf(uid);
  const b = await balance(uid);
  if (total(b) < MIN_TO_START_MC) {
    const e = outOfCredits();
    return { ok: false, error: e.message, requiresPayment: true, requiresCredits: true };
  }
  // freeRun: the app layer has done the check, so the executor's legacy
  // "card on file" gate doesn't apply to app agents.
  return { ok: true, freeRun: true, credits: Math.floor(total(b) / MC) };
}

/** The model a run should use for this user: premium models need their tier. */
export async function modelFor(uid, model) {
  const needed = MODEL_TIER[model];
  // No uid: a run outside Noctus 2 metering (the legacy agent product) keeps its model.
  if (!needed || !uid || uid === DEV_UID) return model;
  const plan = await planOf(uid);
  return tierAllows(plan, needed) ? model : null; // null → Auto
}

// Automations that are on, however they're stored (the runner's automationsOf, read-only copy).
function activeAutomations(agent) {
  if (agent?.enabled === false) return 0;
  if (Array.isArray(agent?.automations)) return agent.automations.filter(a => a && a.on !== false).length;
  const t = agent?.trigger || {};
  return (t.type === 'upload' ? 1 : 0) + (t.type === 'data' && t.when ? 1 : 0) + (t.schedule?.cron && t.schedule.on ? 1 : 0);
}

const limitError = (msg) => Object.assign(new Error(msg), { status: 403, planLimit: true });

// What each /api/apps request is, for metering and gating.
function classify(req) {
  const p = req.path.split('/').filter(Boolean);
  const m = req.method;
  if (m === 'POST' && p[0] === 'build') return { action: 'build', ai: true, newApp: true };
  if (m === 'POST' && p[0] === 'catalog' && p[2] === 'add') return { action: 'add', newApp: true };
  if (m === 'POST' && p[0] === 'indy') return { action: 'indy', ai: true, app: req.body?.instanceId };
  const app = p[0] && !['catalog', 'build', 'me', 'indy', 'market', 'mine'].includes(p[0]) ? p[0] : null;
  if (!app) return { action: 'other' };
  const rest = p.slice(1);
  if (m === 'POST' && ['commands', 'ask', 'practice'].includes(rest[0])) return { action: 'run', ai: true, app };
  if (m === 'POST' && rest[0] === 'agents' && rest[2] === 'run') return { action: 'run', app };           // the runner checks credits itself
  if (m === 'POST' && rest[0] === 'outputs' && rest[2] === 'revise') return { action: 'run', app };
  if (m === 'POST' && rest[0] === 'agents' && rest[2] === 'brief') return { action: 'edit', ai: true, app };
  if (m === 'POST' && rest[0] === 'dashboard' && rest[1] === 'edit') return { action: 'edit', ai: true, app };
  if (m === 'POST' && rest[0] === 'files') return { action: 'upload', app, upload: true };
  if (m === 'PATCH' && rest[0] === 'agents' && rest[1]) return { action: 'edit', app, agentPatch: rest[1] };
  if (m === 'PUT' && rest[0] === 'data') return { action: 'run', app };                                  // data watches may run agents
  return { action: 'other', app };
}

async function checkLimits(req, c, uid, planId) {
  const limits = PLANS[planId].limits;
  if (c.newApp) {
    const n = (await listAppInstances(uid)).length;
    if (n >= limits.apps) throw limitError(`Your ${PLANS[planId].name} plan has room for ${limits.apps} apps. Delete one, or upgrade in Settings → Billing for more.`);
  }
  if (c.upload && Number.isFinite(limits.filesPerApp)) {
    const inst = await getAppInstance(c.app).catch(() => null);
    if (inst?.uid === uid && (inst.files || []).length >= limits.filesPerApp) {
      throw limitError(`This app has ${limits.filesPerApp} files, the most your ${PLANS[planId].name} plan keeps per app. Delete some, or upgrade for more room.`);
    }
  }
  if (c.agentPatch && Number.isFinite(limits.automations)) {
    const b = req.body || {};
    const touchesAutomations = 'automations' in b || 'schedule' in b || 'trigger' in b || b.enabled === true;
    if (!touchesAutomations) return;
    const apps = await listAppInstances(uid);
    let others = 0, current = null;
    for (const inst of apps) for (const a of inst.agents || []) {
      if (inst.instanceId === c.app && a.key === c.agentPatch) current = a;
      else others += activeAutomations(a);
    }
    if (!current) return;
    const next = { ...current, ...('enabled' in b ? { enabled: b.enabled } : {}) };
    if (Array.isArray(b.automations)) next.automations = b.automations;
    if (b.schedule !== undefined && !Array.isArray(next.automations)) next.trigger = { ...(current.trigger || {}), schedule: b.schedule };
    if (b.trigger !== undefined) next.trigger = b.trigger;
    if (others + activeAutomations(next) > limits.automations && activeAutomations(next) > activeAutomations(current)) {
      throw limitError(`Your ${PLANS[planId].name} plan runs up to ${limits.automations} automations at a time. Turn one off, or upgrade in Settings → Billing.`);
    }
  }
}

/** Middleware for /api/apps: meter every request, gate the ones that cost. */
export function creditGate(req, res, next) {
  const c = classify(req);
  const run = () => withMeter({ uidOf: () => req.user?.uid, action: c.action, app: c.app || null }, () => {
    const m = currentMeter();
    res.on('finish', () => { flush(m).catch(() => {}); });
    next();
  });
  if (!c.ai && !c.newApp && !c.upload && !c.agentPatch) return run();
  // Gated: identify the user first (the route will too; this is a cheap check).
  verifyToken(req, res, async () => {
    try {
      const uid = req.user.uid;
      const planId = await planOf(uid);
      if (uid !== DEV_UID) await checkLimits(req, c, uid, planId);
      if (c.ai && uid !== DEV_UID && total(await balance(uid)) < MIN_TO_START_MC) throw outOfCredits();
      run();
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message, requiresPayment: e.requiresPayment || undefined, requiresCredits: e.requiresCredits || undefined, planLimit: e.planLimit || undefined });
    }
  });
}

/** Plan, balance, limits, usage and price estimates, for the Billing page and the UI. */
export async function accountState(uid) {
  const planId = await planOf(uid);
  const [acc, b, usage, apps] = await Promise.all([getAccount(uid), balance(uid), usageThisMonth(uid), listAppInstances(uid).catch(() => [])]);
  const plan = PLANS[planId];
  const automations = apps.reduce((n, i) => n + (i.agents || []).reduce((m, a) => m + activeAutomations(a), 0), 0);
  const fin = (x) => (Number.isFinite(x) ? x : null);
  const names = Object.fromEntries(apps.map(i => [i.instanceId, i.name]));
  const now = new Date();
  return {
    plan: { id: plan.id, name: plan.name, price: plan.price, monthlyCredits: plan.credits, rollover: plan.rollover,
      limits: { apps: fin(plan.limits.apps), automations: fin(plan.limits.automations), filesPerApp: fin(plan.limits.filesPerApp) } },
    status: acc.status, periodEnd: acc.period_end || null, hasSubscription: !!acc.stripe_subscription_id,
    balance: { plan: Math.floor(b.plan / MC * 10) / 10, topup: Math.floor(b.topup / MC * 10) / 10, total: Math.floor((b.plan + b.topup) / MC * 10) / 10 },
    renewsOn: acc.period_end || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString(),
    used: { apps: apps.length, automations },
    usage: { ...usage, byApp: Object.fromEntries(Object.entries(usage.byApp).map(([id, c]) => [names[id] || 'Deleted app', c])) },
    allowedModels: Object.entries(MODEL_TIER).filter(([, t]) => tierAllows(planId, t)).map(([m]) => m),
    estimates: { ...ESTIMATES, models: Object.fromEntries(Object.keys(MODEL_TIER).map(m => [m, typicalRun(m)])) },
    plans: Object.values(PLANS).map(p => ({ id: p.id, name: p.name, price: p.price, credits: p.credits, rollover: p.rollover, blurb: p.blurb,
      limits: { apps: fin(p.limits.apps), automations: fin(p.limits.automations), filesPerApp: fin(p.limits.filesPerApp) },
      models: p.id === 'free' ? 'Fast Auto models for everything' : p.id === 'plus' ? 'Auto, plus Claude Haiku & Sonnet' : 'Every model, incl. Claude Opus & Fable' })),
    topup: TOPUP,
  };
}
