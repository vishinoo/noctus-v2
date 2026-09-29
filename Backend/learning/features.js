/**
 * An app, broken into the parts the learner scores. Each part is a feature
 * key: "widget:heatmap", "widget:ring@1" (a ring one column wide),
 * "chart:area", "agent:schedule:weekly", "agent:format:quiz".
 *
 * Keys are deliberately coarse. "A heatmap in a fitness app" is something
 * many apps share and can be learned; "a heatmap of minutes over 16 weeks"
 * is not.
 *
 * The diff helpers turn a before/after pair (a dashboard save, an agent
 * patch) into the events the learner counts.
 */

/** Features of one widget: its type, its type at its size, and a chart's kind. */
export function widgetFeatures(w) {
  if (!w?.type || w.type === 'native') return [];
  const out = [`widget:${w.type}`];
  if (w.cols) out.push(`widget:${w.type}@${w.cols}`);
  if (w.type === 'chart' && w.kind) out.push(`chart:${w.kind}`);
  return out;
}

function cadence(cron) {
  const f = String(cron || '').trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [, , dom, , dow] = f;
  if (dom !== '*' && dom !== '?') return 'monthly';
  if (dow === '*' || dow === '?') return 'daily';
  if (/^1-5$/.test(dow)) return 'weekdays';
  return dow.split(',').length > 1 ? 'several-days' : 'weekly';
}

/** Features of one agent: how it's started, what it produces, where it delivers. */
export function agentFeatures(a) {
  if (!a) return [];
  const out = [`agent:trigger:${a.trigger?.type || 'command'}`];
  const c = a.trigger?.schedule?.cron && cadence(a.trigger.schedule.cron);
  if (c) out.push(`agent:schedule:${c}`);
  for (const f of a.formats || []) out.push(`agent:format:${f}`);
  if (a.deliver?.to) out.push(`agent:deliver:${a.deliver.to}`);
  // Sends its email / Slack post itself instead of waiting for the user to press Send.
  if (a.autoSend) out.push('agent:auto-send');
  for (const t of a.tools || []) out.push(`agent:tool:${String(t).toLowerCase().replace(/\s+/g, '-')}`);
  if ((a.writes || []).length) out.push('agent:writes-data');
  return out;
}

/** Every feature an app has right now. */
export function featuresOf(inst) {
  const set = new Set();
  for (const w of inst?.dashboard || []) widgetFeatures(w).forEach(f => set.add(f));
  for (const a of inst?.agents || []) agentFeatures(a).forEach(f => set.add(f));
  const cmds = (inst?.commands || []);
  if (cmds.some(c => c.effect)) set.add('command:data');
  if (cmds.some(c => c.agent)) set.add('command:agent');
  return [...set].sort();
}

/** What changed between two dashboards: widgets added, removed or resized. */
export function diffDashboards(before = [], after = []) {
  const byId = new Map((before || []).map(w => [w.id, w]));
  const afterIds = new Set((after || []).map(w => w.id));
  const events = [];
  for (const w of after || []) {
    const was = byId.get(w.id);
    if (!was) events.push({ type: 'widget.added', target: `widget:${w.type}`, data: { cols: w.cols || null, widgetId: w.id } });
    else if ((was.cols || 0) !== (w.cols || 0)) events.push({ type: 'widget.resized', target: `widget:${w.type}`, data: { from: was.cols || null, to: w.cols || null, widgetId: w.id } });
    else if (JSON.stringify({ ...was, cols: 0 }) !== JSON.stringify({ ...w, cols: 0 })) events.push({ type: 'widget.changed', target: `widget:${w.type}`, data: { widgetId: w.id } });
  }
  for (const w of before || []) if (!afterIds.has(w.id)) events.push({ type: 'widget.removed', target: `widget:${w.type}`, data: { cols: w.cols || null, widgetId: w.id } });
  // Same widgets in a new order.
  const order = (l) => (l || []).map(w => w.id).filter(id => byId.has(id) && afterIds.has(id)).join(',');
  if (!events.some(e => e.type !== 'widget.changed') && order(before) !== order(after)) events.push({ type: 'dashboard.reordered', target: 'dashboard', data: {} });
  return events;
}

// Agent settings that say something about what the generator got wrong.
const AGENT_FIELDS = ['instructions', 'model', 'schedule', 'trigger', 'autoSend', 'tools', 'formats', 'reads', 'writes', 'deliver', 'name', 'role'];

/** What changed between two versions of an app's agents. */
export function diffAgents(before = [], after = []) {
  const byKey = new Map((before || []).map(a => [a.key, a]));
  const afterKeys = new Set((after || []).map(a => a.key));
  const events = [];
  for (const a of after || []) {
    const was = byKey.get(a.key);
    const target = `agent:trigger:${a.trigger?.type || 'command'}`;
    if (!was) { events.push({ type: 'agent.added', target, data: { agentKey: a.key, features: agentFeatures(a) } }); continue; }
    if (was.enabled !== false && a.enabled === false) events.push({ type: 'agent.disabled', target, data: { agentKey: a.key, features: agentFeatures(was) } });
    if (was.enabled === false && a.enabled !== false) events.push({ type: 'agent.enabled', target, data: { agentKey: a.key } });
    // 'trigger' is how it starts (command / upload / data and its condition); its schedule is compared on its own.
    const pick = (x, f) => f === 'schedule' ? x.trigger?.schedule || null : f === 'trigger' ? { type: x.trigger?.type || 'command', when: x.trigger?.when || null } : x[f];
    const changed = AGENT_FIELDS.filter(f => JSON.stringify(pick(was, f) ?? null) !== JSON.stringify(pick(a, f) ?? null));
    if (changed.length) {
      const data = { agentKey: a.key, fields: changed, features: agentFeatures(was) };
      // How much the instructions moved (0 = same, 1 = rewritten), and what was added:
      // app configuration, not the user's own data, so a short excerpt is kept for the rule drafter.
      if (changed.includes('instructions')) {
        data.rewrite = rewriteRatio(was.instructions, a.instructions);
        data.addedText = addedSentences(was.instructions, a.instructions).slice(0, 400);
      }
      events.push({ type: 'agent.edited', target, data });
    }
  }
  for (const a of before || []) if (!afterKeys.has(a.key)) events.push({ type: 'agent.removed', target: `agent:trigger:${a.trigger?.type || 'command'}`, data: { agentKey: a.key, features: agentFeatures(a) } });
  return events;
}

const words = (s) => String(s || '').toLowerCase().match(/[a-z0-9']+/g) || [];
/** Share of the new text's words that weren't in the old text. */
export function rewriteRatio(a, b) {
  const old = new Set(words(a));
  const nw = words(b);
  if (!nw.length) return old.size ? 1 : 0;
  return Math.round((nw.filter(w => !old.has(w)).length / nw.length) * 100) / 100;
}
function addedSentences(a, b) {
  const old = new Set(String(a || '').split(/(?<=[.!?])\s+/).map(s => s.trim().toLowerCase()));
  return String(b || '').split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s && !old.has(s.toLowerCase())).join(' ');
}
