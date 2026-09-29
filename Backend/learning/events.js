/**
 * Turning what happened into learning events.
 *
 * Event types (the learner in learn.js knows what each one means):
 *   app.built        a new app exists (built from a description, or added from the catalog)
 *                    data: { features, source }. The features it was GENERATED with are what get judged.
 *   app.opened       the owner opened it (throttled)            data: { features }
 *   app.deleted
 *   command.run      data: { command, data: true if it only changes rows }
 *   agent.ran        an agent was run by hand
 *   output.acted     an output's action was taken (send the email, add to calendar…)
 *   practice.run     a practice session (quiz, interview…) was started
 *   data.refreshed   live data was refreshed by hand (market quotes)
 *   rows.added / rows.edited / rows.removed      data: { collection, count }
 *   file.uploaded / file.moved (re-sorted by the user) / file.relinked
 *   widget.added / widget.removed / widget.resized / widget.changed / dashboard.reordered
 *   agent.added / agent.removed / agent.disabled / agent.enabled / agent.edited
 *   widget.used      from the browser: a widget was clicked, submitted, run   data: { widgetId, action }
 * Every edit event carries data.source: 'manual', 'indy' or 'command'.
 */
import { addEvents } from './store.js';
import { kindOf } from './kinds.js';
import { featuresOf, diffDashboards, diffAgents } from './features.js';
import { dashboardOf } from '../data/apps/dashboard.js';

/** Record events for one app. `events` are { type, target?, data? }. */
export function record(inst, uid, events) {
  if (!uid || !events?.length) return;
  const kind = inst ? kindOf(inst) : null;
  addEvents(events.map(e => ({ uid, instance_id: inst?.instanceId || e.instanceId || null, kind, type: e.type, target: e.target || null, data: e.data || {} })));
}

export function recordBuilt(inst, uid, source) {
  record(inst, uid, [{ type: 'app.built', target: 'app', data: { features: featuresOf(inst), source, appId: inst.appId || null } }]);
}

const lastOpen = new Map(); // instanceId → ms, so a refresh loop isn't a dozen visits
export function recordOpened(inst, uid) {
  const now = Date.now();
  if (now - (lastOpen.get(inst.instanceId) || 0) < 30 * 60 * 1000) return;
  lastOpen.set(inst.instanceId, now);
  if (lastOpen.size > 5000) lastOpen.clear();
  record(inst, uid, [{ type: 'app.opened', target: 'app', data: { features: featuresOf(inst) } }]);
}

/** Row counts that changed in each collection. */
function diffData(before = {}, after = {}) {
  const out = [];
  for (const col of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    const a = before?.[col] || [], b = after?.[col] || [];
    if (b.length > a.length) out.push({ type: 'rows.added', target: `collection:${col}`, data: { collection: col, count: b.length - a.length } });
    if (b.length < a.length) out.push({ type: 'rows.removed', target: `collection:${col}`, data: { collection: col, count: a.length - b.length } });
    const same = Math.min(a.length, b.length);
    let edited = 0;
    for (let i = 0; i < same; i++) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) edited++;
    if (edited) out.push({ type: 'rows.edited', target: `collection:${col}`, data: { collection: col, count: edited } });
  }
  return out;
}

function diffFiles(before = [], after = []) {
  const was = new Map((before || []).map(f => [f.id, f]));
  const out = [];
  for (const f of after || []) {
    const b = was.get(f.id);
    if (!b) out.push({ type: 'file.uploaded', target: `upload:${f.uploadKey}`, data: { sortedBy: f.sortedBy || null, linked: !!f.ref, ext: f.ext || null } });
    else {
      if (b.uploadKey !== f.uploadKey) out.push({ type: 'file.moved', target: `upload:${b.uploadKey}`, data: { from: b.uploadKey, to: f.uploadKey, wasSortedBy: b.sortedBy || null } });
      if ((b.ref || null) !== (f.ref || null)) out.push({ type: 'file.relinked', target: `upload:${f.uploadKey}`, data: { hadRef: !!b.ref, hasRef: !!f.ref } });
    }
  }
  return out;
}

/** Everything that differs between two versions of an app, as events. */
export function recordChanges(before, after, uid, source) {
  if (!before || !after) return;
  const events = [
    // Compare what was on screen: an app that never saved a dashboard was showing its default.
    ...diffDashboards(dashboardOf(before), dashboardOf(after)),
    ...diffAgents(before.agents, after.agents),
    ...diffData(before.data, after.data),
    ...diffFiles(before.files, after.files),
  ];
  for (const e of events) e.data = { ...e.data, source };
  record(after, uid, events);
}
