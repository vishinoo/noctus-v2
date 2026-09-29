/**
 * Putting what was learned to work.
 *
 *   briefFor(uid, description)  a few lines the app builder reads before it
 *                               designs a new app: approved rules, then the
 *                               strongest winners and losers for that kind
 *                               of app, then the person's own habits.
 *   losersAt(kind, uid)         widget types to leave out of a GENERATED
 *                               dashboard for this kind (dashboard.js uses it;
 *                               a dashboard the user edits is never touched).
 *
 * Verdicts are cached in memory (refreshed after every learning run and at
 * startup) so both calls are instant and never block a build.
 */
import { LEARNING as L } from './config.js';
import { loadScores, listRules } from './store.js';
import { kindOf } from './kinds.js';
import { labelOf } from './labels.js';

let cache = { scores: [], rules: [], at: 0 };

export async function refreshCache() {
  const [scores, rules] = await Promise.all([loadScores(), listRules()]);
  cache = { scores, rules, at: Date.now() };
  return cache;
}

/** Verdicts for one kind: global, with the person's own overriding once they have enough apps. */
function verdicts(kind, uid) {
  const global = new Map(cache.scores.filter(s => s.scope === 'global' && s.kind === kind).map(s => [s.feature, s]));
  if (uid) for (const s of cache.scores) {
    if (s.scope === `u:${uid}` && s.kind === kind && s.n >= L.minAppsPersonal) global.set(s.feature, { ...s, personal: true });
  }
  const known = [...global.values()].filter(s => s.n >= (s.personal ? L.minAppsPersonal : L.minApps));
  return {
    winners: known.filter(s => s.lift >= L.minLift).sort((a, b) => b.lift - a.lift),
    losers: known.filter(s => s.lift <= -L.minLift).sort((a, b) => a.lift - b.lift),
  };
}

// Only features that are a design choice the builder makes, not an incidental detail.
// Widget sizes are left to sizeFor() (and the dashboard cleaner), not the brief's win/lose lists.
const DESIGNABLE = /^(widget:[a-z]+$|chart:|agent:(schedule|format|deliver|trigger):|agent:auto-send$)/;

/** The brief for the app builder. '' when nothing has been learned yet. */
export async function briefFor(uid, description) {
  try {
    if (!cache.at) await refreshCache();
    const kind = kindOf({ prompt: description });
    const approved = cache.rules.filter(r => r.status === 'approved' && (r.kind === kind || r.kind === 'all')).map(r => r.text);
    const { winners, losers } = verdicts(kind, uid);
    const explore = Math.random() < L.exploreRate;
    const fmt = (s) => `${labelOf(s.feature)} (${s.personal ? 'this person' : `${s.n} ${kind} apps`}, ${s.lift > 0 ? '+' : ''}${Math.round(s.lift * 100)}%)`;
    const win = winners.filter(s => DESIGNABLE.test(s.feature)).slice(0, L.briefTop).map(fmt);
    const lose = explore ? [] : losers.filter(s => DESIGNABLE.test(s.feature)).slice(0, L.briefTop).map(fmt);
    // Sizes that have clearly worked better for this kind (from resizes and scores).
    const types = [...new Set(cache.scores.filter(s => s.kind === kind && /^widget:[a-z]+@/.test(s.feature)).map(s => s.feature.slice(7).split('@')[0]))];
    const sizes = types.map(t => [t, sizeFor(kind, t, uid)]).filter(([, c]) => c).map(([t, c]) => `${labelOf(`widget:${t}`)} at ${c} column${c === 1 ? '' : 's'} ("cols": ${c})`);
    if (!approved.length && !win.length && !lose.length && !sizes.length) return '';
    return [
      '',
      '',
      `What Noctus has learned from how people use ${kind === 'other' ? 'apps like this' : `${kind} apps`} (follow it unless the description says otherwise):`,
      ...approved.map(t => `- Rule: ${t}`),
      ...(win.length ? [`- People keep coming back to apps with: ${win.join('; ')}.`] : []),
      ...(lose.length ? [`- Usually removed or ignored: ${lose.join('; ')}. Leave these out unless asked for.`] : []),
      ...(sizes.length ? [`- Sizes that fit best: ${sizes.join('; ')}.`] : []),
    ].join('\n');
  } catch (e) {
    console.warn('[learning] brief:', e.message);
    return '';
  }
}

/** Widget types to drop from a generated dashboard for this kind (none while exploring). */
export function losersAt(kind, uid) {
  if (!L.dropLosersAtBuild || !cache.at || Math.random() < L.exploreRate) return new Set();
  const approvedAvoid = cache.rules.filter(r => r.status === 'approved' && r.polarity === 'avoid' && (r.kind === kind || r.kind === 'all') && /^widget:[a-z]+$/.test(r.feature));
  const { losers } = verdicts(kind, uid);
  return new Set([
    ...approvedAvoid.map(r => r.feature.slice(7)),
    ...losers.filter(s => /^widget:[a-z]+$/.test(s.feature)).map(s => s.feature.slice(7)),
  ]);
}

/**
 * The width (1-4 columns) that works best for a widget type in this kind of
 * app, when the evidence is clear; else null. Resizes feed this: a ring
 * widened from 1 to 2 in most fitness apps makes 2 the size fitness apps get.
 */
export function sizeFor(kind, type, uid) {
  if (!cache.at) return null;
  // Most direct evidence: people keep resizing it to the same width.
  const resized = cache.scores.filter(s => s.scope === 'global' && s.kind === kind && s.feature.startsWith(`widget:${type}@`)
    && s.n >= L.friction.minApps && s.data?.frictionRate >= L.friction.minRate && Object.keys(s.data?.resizedTo || {}).length)
    .sort((a, b) => b.data.frictionRate - a.data.frictionRate)[0];
  if (resized) {
    const [to] = Object.entries(resized.data.resizedTo).sort((a, b) => b[1] - a[1])[0];
    return Number(to) || null;
  }
  const sized = cache.scores.filter(s => s.kind === kind && s.feature.startsWith(`widget:${type}@`)
    && (s.scope === 'global' ? s.n >= L.minApps : s.scope === `u:${uid}` && s.n >= L.minAppsPersonal));
  if (sized.length < 2) return null;
  // The person's own verdicts first, then the best mean.
  sized.sort((a, b) => (b.scope !== 'global') - (a.scope !== 'global') || b.mean - a.mean);
  const [best, next] = sized;
  return best.mean - next.mean >= L.minLift / 2 ? Number(best.feature.split('@')[1]) || null : null;
}

/**
 * Is this dashboard being generated right now (not edited by a person)?
 * A brand-new instance has createdAt === updatedAt and no dashboard yet;
 * saving one stamps a later updatedAt, so a stored app never matches.
 */
export function isBeingGenerated(inst) {
  return !!inst && !Array.isArray(inst.dashboard) && !!inst.createdAt && inst.createdAt === inst.updatedAt;
}
