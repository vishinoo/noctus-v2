/**
 * The learner: from raw events to verdicts the generator can use.
 *
 *   1. Score every app old enough to judge (0..1): retention, consistency and
 *      engagement, blended by LEARNING.weights.
 *   2. Credit every feature the app was GENERATED with with that score (a
 *      fractional success: alpha += score, beta += 1 - score), per kind of app
 *      and across all kinds, and per person.
 *   3. Add direct evidence: a widget the user removed is a failure for that
 *      widget type, one they added or kept using is a success, a resize says
 *      which size fits, an agent switched off is a failure.
 *   4. Shrink small samples toward the kind-wide (or all-apps) average, and
 *      compare with the kind's average app: that difference is the lift.
 *   5. Propose generator rules for strong, well-evidenced patterns and flag
 *      features people keep editing (friction), for review.
 *
 * It recomputes everything from the event log each run, so changing a
 * number in config.js and re-running is always consistent.
 */
import { LEARNING as L } from './config.js';
import { listEvents, saveResults, proposeRules } from './store.js';
import { labelOf } from './labels.js';
import { refreshCache } from './brief.js';

const DAY = 86400000;
const dayOf = (iso) => String(iso).slice(0, 10);
// Actions that mean the app did its job, not just that it was looked at.
// Agents that start on their own (schedules, data watches) aren't counted: they're the app working, not the person using it.
const ACTIONS = new Set(['command.run', 'agent.ran', 'output.acted', 'rows.added', 'rows.edited', 'file.uploaded', 'practice.run', 'data.refreshed']);
const PASSIVE = new Set(['app.built', 'app.deleted']);

/** One app's score from its events. Returns null while it's too young to judge. */
export function scoreApp(app, now = Date.now()) {
  const born = Date.parse(app.bornAt);
  const end = app.deletedAt ? Date.parse(app.deletedAt) : now;
  const age = (now - born) / DAY;
  if (age < L.minAppAgeDays) return null;
  const active = new Set(), actionsByDay = {};
  for (const e of app.events) {
    if (PASSIVE.has(e.type)) continue;
    const d = dayOf(e.created_at);
    active.add(d);
    const isAction = ACTIONS.has(e.type) || (e.type === 'widget.used' && ['submit', 'run', 'edit'].includes(e.data?.action));
    if (isAction) actionsByDay[d] = (actionsByDay[d] || 0) + (e.data?.count && e.type.startsWith('rows.') ? Math.min(e.data.count, 5) : 1);
  }
  const days = [...active].map(d => (Date.parse(d) - born) / DAY);

  // Retention: came back during the week after each checkpoint the app has lived to.
  const checkpoints = L.retentionDays.filter(k => age >= k);
  const retention = checkpoints.length
    ? checkpoints.filter(k => days.some(x => x >= k && x < k + 7)).length / checkpoints.length : 0;

  // Consistency: active days in the app's last two weeks (before deletion, if deleted).
  const from = end - 14 * DAY;
  const recent = [...active].filter(d => { const t = Date.parse(d); return t >= from && t <= end; }).length;
  const consistency = Math.min(1, recent / L.consistentDays);

  // Engagement: meaningful actions per active day.
  const actions = Object.values(actionsByDay).reduce((a, b) => a + b, 0);
  const engagement = Math.min(1, actions / Math.max(active.size, 1) / L.engagedActionsPerDay);

  let score = L.weights.retention * retention + L.weights.consistency * consistency + L.weights.engagement * engagement;
  const total = L.weights.retention + L.weights.consistency + L.weights.engagement;
  score /= total || 1;
  // Deleted within its first week: whatever happened, it didn't work.
  if (app.deletedAt && (Date.parse(app.deletedAt) - born) / DAY < 7) score = Math.min(score, 0.05);
  const r2 = (x) => Math.round(x * 1000) / 1000;
  return { score: r2(score), parts: { retention: r2(retention), consistency: r2(consistency), engagement: r2(engagement), activeDays: active.size, actions, ageDays: Math.round(age), deleted: !!app.deletedAt } };
}

/** Group events into apps: who owns it, its kind, when it was born, what it was generated with. */
function appsFrom(events) {
  const apps = new Map();
  for (const e of events) {
    if (!e.instance_id) continue;
    let a = apps.get(e.instance_id);
    if (!a) apps.set(e.instance_id, a = { instanceId: e.instance_id, uid: e.uid, kind: e.kind || 'other', bornAt: e.created_at, features: null, events: [], deletedAt: null });
    a.events.push(e);
    if (e.kind) a.kind = e.kind;
    if (e.type === 'app.built') { a.bornAt = e.created_at; a.features = e.data?.features || a.features; }
    // Apps from before the learning loop existed: judge what they had when first seen.
    if (!a.features && e.data?.features) a.features = e.data.features;
    if (e.type === 'app.deleted') a.deletedAt = e.created_at;
  }
  return [...apps.values()].filter(a => a.features);
}

function acc(map, scope, kind, feature) {
  const k = `${scope}|${kind}|${feature}`;
  let r = map.get(k);
  if (!r) map.set(k, r = { scope, kind, feature, alpha: 0, beta: 0, apps: new Set(), removed: 0, added: 0, used: 0, disabled: 0, resizedTo: {}, frictionApps: new Set(), rewrites: [] });
  return r;
}

/** Run the learner over the event log. Returns a summary of what it found. */
export async function learn({ now = Date.now() } = {}) {
  const events = await listEvents(new Date(now - L.windowDays * DAY).toISOString());
  const apps = appsFrom(events);
  const rows = new Map();
  const appScores = [];
  const baseline = {}; // kind → { sum, n }

  for (const app of apps) {
    const s = scoreApp(app, now);
    // Everyone's evidence counts toward 'all' and the app's kind; the owner's also toward their own scope.
    const targets = (feature) => [acc(rows, 'global', app.kind, feature), acc(rows, 'global', 'all', feature), acc(rows, `u:${app.uid}`, app.kind, feature)];
    if (s) {
      appScores.push({ instance_id: app.instanceId, uid: app.uid, kind: app.kind, score: s.score, parts: s.parts, updated_at: new Date(now).toISOString() });
      for (const k of [app.kind, 'all']) { baseline[k] ||= { sum: 0, n: 0 }; baseline[k].sum += s.score; baseline[k].n++; }
      for (const f of app.features) for (const r of targets(f)) { r.alpha += s.score; r.beta += 1 - s.score; r.apps.add(app.instanceId); }
    }

    // Direct evidence, counted whether or not the app is old enough to score.
    const usedDays = new Map(); // widgetId → { type, days }
    for (const e of app.events) {
      const t = e.target;
      const d = L.direct;
      if (e.type === 'widget.removed' && e.data?.source !== 'command') {
        for (const f of [t, e.data?.cols ? `${t}@${e.data.cols}` : null].filter(Boolean)) for (const r of targets(f)) { r.beta += d.removed; r.removed++; }
      } else if (e.type === 'widget.added') {
        for (const f of [t, e.data?.cols ? `${t}@${e.data.cols}` : null].filter(Boolean)) for (const r of targets(f)) { r.alpha += d.added; r.added++; }
      } else if (e.type === 'widget.resized' && e.data?.from && e.data?.to) {
        for (const r of targets(`${t}@${e.data.from}`)) { r.beta += d.removed / 2; r.resizedTo[e.data.to] = (r.resizedTo[e.data.to] || 0) + 1; r.frictionApps.add(app.instanceId); }
        for (const r of targets(`${t}@${e.data.to}`)) r.alpha += d.added / 2;
        for (const r of targets(t)) r.frictionApps.add(app.instanceId);
      } else if (e.type === 'widget.changed') {
        for (const r of targets(t)) r.frictionApps.add(app.instanceId);
      } else if (e.type === 'agent.disabled' || e.type === 'agent.removed') {
        for (const f of e.data?.features || []) for (const r of targets(f)) { r.beta += d.disabled; r.disabled++; }
      } else if (e.type === 'agent.added') {
        for (const f of e.data?.features || []) for (const r of targets(f)) { r.alpha += d.added; r.added++; }
      } else if (e.type === 'agent.edited') {
        // A heavy rewrite of the instructions (or any change to how it runs) is friction for what it was.
        const heavy = (e.data?.rewrite ?? 0) >= 0.3 || (e.data?.fields || []).some(f => ['schedule', 'formats', 'tools', 'deliver'].includes(f));
        if (heavy) for (const f of e.data?.features || []) for (const r of targets(f)) {
          r.frictionApps.add(app.instanceId);
          if (e.data?.addedText && r.rewrites.length < 20) r.rewrites.push(e.data.addedText);
        }
      } else if (e.type === 'widget.used' && e.data?.widgetId) {
        const u = usedDays.get(e.data.widgetId) || { type: t, days: new Set() };
        u.days.add(dayOf(e.created_at));
        usedDays.set(e.data.widgetId, u);
      }
    }
    for (const u of usedDays.values()) {
      if (u.days.size >= L.direct.usedDays) for (const r of targets(u.type)) { r.alpha += L.direct.usedOften; r.used++; }
    }
  }

  // Verdicts: shrink toward the feature's all-apps mean (if well known) or the kind's average.
  const base = (kind) => baseline[kind]?.n ? baseline[kind].sum / baseline[kind].n : baseline.all?.n ? baseline.all.sum / baseline.all.n : 0.5;
  const all = [...rows.values()];
  const globalAll = new Map(all.filter(r => r.scope === 'global' && r.kind === 'all').map(r => [r.feature, r]));
  const meanOf = (r, prior) => (r.alpha + L.priorStrength * prior) / (r.alpha + r.beta + L.priorStrength);
  const scores = all.map(r => {
    const g = globalAll.get(r.feature);
    const prior = r.kind !== 'all' && g && g.apps.size >= L.minApps ? meanOf(g, base('all')) : base(r.kind);
    const mean = meanOf(r, prior);
    const round = (x) => Math.round(x * 1000) / 1000;
    return {
      scope: r.scope, kind: r.kind, feature: r.feature,
      alpha: round(r.alpha), beta: round(r.beta), n: r.apps.size,
      mean: round(mean), lift: round(mean - base(r.kind)),
      data: {
        removed: r.removed, added: r.added, used: r.used, disabled: r.disabled, resizedTo: r.resizedTo,
        frictionApps: r.frictionApps.size, frictionRate: r.apps.size ? round(r.frictionApps.size / r.apps.size) : 0,
        rewrites: r.rewrites.slice(0, 8),
      },
      updated_at: new Date(now).toISOString(),
    };
  });

  const proposed = rulesFrom(scores);
  await saveResults({ appScores, scores });
  const added = await proposeRules(proposed);
  await refreshCache();
  return {
    events: events.length, apps: apps.length, scoredApps: appScores.length, features: scores.filter(s => s.scope === 'global').length,
    newRules: added,
    baselines: Object.fromEntries(Object.entries(baseline).map(([k, v]) => [k, { apps: v.n, average: Math.round((v.sum / v.n) * 1000) / 1000 }])),
  };
}

/**
 * Patterns strong enough to put in front of a reviewer as generator rules.
 * One rule per real pattern: a kind-specific rule wins over an all-apps one,
 * and a widget's size variant ("ring 1 column wide") only gets its own rule
 * when it's a size problem (people resize it), not a restatement of the
 * widget type's verdict.
 */
function rulesFrom(scores) {
  const out = [];
  const global = scores.filter(s => s.scope === 'global');
  const strong = (s) => s.n >= L.rule.minApps && Math.abs(s.lift) >= L.rule.minLift;
  const byKey = new Map(global.map(s => [`${s.kind}|${s.feature}`, s]));
  // Features some single kind already has its own verdict on.
  const perKind = new Set(global.filter(s => s.kind !== 'all' && strong(s)).map(s => `${s.feature}|${s.lift > 0}`));
  for (const s of global) {
    const where = s.kind === 'all' ? 'all apps' : `${s.kind} apps`;
    const ev = { n: s.n, mean: s.mean, lift: s.lift, removed: s.data.removed, added: s.data.added, frictionRate: s.data.frictionRate };
    const pct = `${s.lift > 0 ? '+' : ''}${Math.round(s.lift * 100)}%`;
    const sized = /^widget:[a-z]+@\d$/.test(s.feature);
    const resizes = Object.entries(s.data.resizedTo || {}).sort((a, b) => b[1] - a[1]);
    const isFriction = s.n >= L.friction.minApps && s.data.frictionRate >= L.friction.minRate;

    if (strong(s) && !(s.kind === 'all' && perKind.has(`${s.feature}|${s.lift > 0}`))) {
      const base = sized && byKey.get(`${s.kind}|${s.feature.split('@')[0]}`);
      // A size variant that just repeats its type's verdict, or whose problem is its size, isn't its own rule.
      const repeatsType = base && Math.abs(base.lift - s.lift) < L.minLift;
      if (!(sized && (repeatsType || resizes.length))) {
        const polarity = s.lift > 0 ? 'prefer' : 'avoid';
        out.push({
          id: `${s.kind}:${s.feature}:${polarity}`, kind: s.kind, feature: s.feature, polarity, evidence: ev, status: 'proposed',
          text: polarity === 'prefer'
            ? `For ${where}, include ${labelOf(s.feature)}. Apps with it score ${pct} vs. the average (${s.n} apps).`
            : `For ${where}, avoid ${labelOf(s.feature)} unless the user asks for it. Apps with it score ${pct} vs. the average (${s.n} apps)${s.data.removed ? `; removed ${s.data.removed} times` : ''}.`,
        });
      }
    }
    if (isFriction && !(s.kind === 'all' && global.some(k => k.kind !== 'all' && k.feature === s.feature && k.n >= L.friction.minApps && k.data.frictionRate >= L.friction.minRate))) {
      // Resizes are reported on the size variant; the plain type only gets a rule for other edits.
      if (!sized && s.feature.startsWith('widget:') && global.some(k => k.kind === s.kind && k.feature.startsWith(`${s.feature}@`) && Object.keys(k.data.resizedTo || {}).length)) continue;
      out.push({
        id: `${s.kind}:${s.feature}:friction`, kind: s.kind, feature: s.feature, polarity: 'friction', evidence: { ...ev, resizedTo: s.data.resizedTo, rewrites: s.data.rewrites }, status: 'proposed',
        text: resizes.length
          ? `In ${where}, ${labelOf(s.feature)} is resized in ${Math.round(s.data.frictionRate * 100)}% of apps, most often to ${resizes[0][0]} column${resizes[0][0] === '1' ? '' : 's'}. Generate it at that size.`
          : `In ${where}, people change ${labelOf(s.feature)} in ${Math.round(s.data.frictionRate * 100)}% of apps. Make it easier to adjust, or generate it closer to what they change it to.`,
      });
    }
  }
  return out;
}
