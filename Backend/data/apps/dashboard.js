/**
 * An app's dashboard: a list of widgets the frontend draws as a bento grid
 * of four columns (v2/layouts/Dashboard.jsx). Each widget takes 1-4 columns
 * ("cols"), and packDashboard() closes every row so there are no holes. Built apps get one designed from the
 * user's description; Indy edits it on request; the user can reorder, resize
 * and remove widgets by hand.
 *
 * Built-in apps have hand-drawn screens. Those appear as a single `native`
 * widget, so the same spec (and the same Indy edits) work for every app:
 * widgets can sit above or below the built-in screen, or replace it.
 *
 * Widgets read the app's own data (inst.data[collection]); every widget type
 * and every field it names is checked against the app's collections here, so
 * a model can never produce a dashboard the UI can't draw.
 *
 *   kpis      items: [{ label, collection?, agg, field?, where?, format?, source? }]
 *   table     collection, columns?, rowCommand?: { label, command }, editable
 *   list      collection, primary, secondary?, badge?
 *   board     collection, groupBy, lanes?
 *   chart     collection, x, y, kind: bar | line | area
 *   donut     collection, groupBy, value?  — share of each group (count, or sum of value)
 *   heatmap   collection, date, value?  — activity per day over the last weeks
 *   ring      collection, agg, field?, goal, within?  — progress toward a goal
 *   form      collection, fields?, submit  — log a row (a daily check-in)
 *   banner    subtitle?, buttons?  — the app's header, in its colour
 *   goal      command?  — the app's goal (inst.goal): countdown, how far along, the plan button
 *   progress  collection, label, value, max?
 *   actions   buttons: [{ label, command, icon? }]
 *   latest    agent?  — the newest finished output, rendered in place
 *   outputs   agent?  — recent outputs as a list
 *   files     category?  — uploaded files, optionally one category
 *   text      markdown
 *   native    the built-in screen (built-in layouts only)
 *
 * Finance and graphs (v2/layouts/FinanceWidgets.jsx; live data from routes/finance.js):
 *   watchlist  collection, symbol, note?  — live price, day move and a sparkline per ticker
 *   positions  collection, symbol, shares, cost, costType  — holdings at live prices: value, P&L, allocation
 *   statement  collection, period, items, totals?  — line items by period with totals and change
 *   pricechart symbol? | collection + symbol field, range  — a price history with a range picker
 *   trend      collection, date, value?, agg, period, target?, cumulative?  — a metric per day/week/month vs a target
 */

import { AUTOFILL_GUIDE } from '../../autofill/index.js';
import { losersAt, sizeFor, isBeingGenerated } from '../../learning/brief.js';
import { kindOf } from '../../learning/kinds.js';

export const WIDGET_TYPES = ['banner', 'goal', 'kpis', 'table', 'list', 'board', 'chart', 'donut', 'heatmap', 'ring', 'form', 'progress', 'actions', 'latest', 'outputs', 'files', 'text', 'native', 'now', 'watchlist', 'positions', 'statement', 'pricechart', 'trend'];
export const FIELD_FORMATS = ['text', 'number', 'money', 'percent', 'date', 'time', 'status', 'url'];
const AGGS = ['count', 'sum', 'avg', 'min', 'max', 'latest'];
const ICONS = ['play', 'bulb', 'quiz', 'file', 'clip', 'cal', 'list', 'checksq', 'news', 'mail', 'search', 'chart', 'pen', 'filter', 'spark', 'refresh'];

const str = (v, n = 60) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const idOf = (i) => `w${i + 1}`;

/** The dashboard an app starts with when it has none yet. */
export function defaultDashboard(inst) {
  if (inst.layout && inst.layout !== 'generic') return [{ id: 'w1', type: 'native', cols: 4 }];
  const widgets = [{ type: 'banner', cols: 4 }];
  const agentCmds = (inst.commands || []).filter(c => c.agent);
  if (inst.goal) widgets.push({ type: 'goal', cols: 4, ...(planCommand(inst) ? { command: planCommand(inst) } : {}) });
  for (const [key, col] of Object.entries(inst.collections || {})) {
    widgets.push({ type: 'table', title: col.label || key, collection: key, cols: 3, editable: true });
  }
  if (agentCmds.length) {
    widgets.push({ type: 'actions', title: 'Run', cols: 1,
      buttons: agentCmds.slice(0, 6).map(c => ({ label: c.description || c.name, command: `${c.name} ` })) });
  }
  widgets.push({ type: 'latest', title: 'Latest result', cols: 3 }, { type: 'outputs', title: 'Recent', cols: 1 });
  return packDashboard(widgets.map((w, i) => ({ id: idOf(i), ...w })));
}

/** The agent command that plans toward the app's goal, if it has one: "/plan " etc. */
export function planCommand(inst) {
  const cmds = (inst.commands || []).filter(c => c.agent);
  const c = cmds.find(x => /plan|schedule|program|roadmap|prep/i.test(`${x.name} ${x.description}`)) || null;
  return c ? c.name : null;
}

/** A row button runs an agent on that row — never a data command, which would just re-add it. */
function okRowCommand(rc, commands) {
  const t = rc && okCommand(rc.command, commands);
  if (!t) return null;
  const c = commands.find(x => x.name.toLowerCase() === t.split(/\s+/)[0].toLowerCase());
  return c?.agent && !c.effect ? { label: str(rc.label, 24) || 'Run', command: t } : null;
}

/** Command text a widget may run: must start with one of the app's commands. */
function okCommand(cmd, commands) {
  const t = str(cmd, 160);
  if (!t.startsWith('/')) return null;
  const name = t.split(/\s+/)[0].toLowerCase();
  return commands.some(c => c.name.toLowerCase() === name) ? t : null;
}

/**
 * Validate a widget list against the app. Unknown types, missing
 * collections and unknown fields are dropped rather than trusted. Returns the
 * cleaned list (at most 16 widgets), each with a stable id.
 */
export function cleanDashboard(widgets, inst) {
  const cols = inst.collections || {};
  const commands = inst.commands || [];
  const agentKeys = new Set((inst.agents || []).map(a => a.key));
  const categories = new Set((inst.uploads || []).map(u => u.key));
  const fieldsOf = (c) => cols[c]?.fields || [];
  const hasField = (c, f) => fieldsOf(c).includes(f);
  const out = [];
  const used = new Set();

  for (const raw of (Array.isArray(widgets) ? widgets : []).slice(0, 16)) {
    if (!raw || typeof raw !== 'object' || !WIDGET_TYPES.includes(raw.type)) continue;
    const w = { type: raw.type, cols: colsOf(raw) };
    if (str(raw.title)) w.title = str(raw.title);
    const col = str(raw.collection, 40);

    switch (raw.type) {
      case 'native':
        if (!inst.layout || inst.layout === 'generic') continue;
        break;
      case 'kpis': {
        const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 5).map(k => {
          if (!k || typeof k !== 'object') return null;
          const item = { label: str(k.label, 32) || 'Total', agg: AGGS.includes(k.agg) ? k.agg : 'count' };
          if (k.source === 'files' || k.source === 'outputs') { item.source = k.source; return item; }
          const c = str(k.collection, 40);
          if (!cols[c]) return null;
          item.collection = c;
          if (item.agg !== 'count') {
            if (!hasField(c, k.field)) return null;
            item.field = k.field;
          }
          if (k.where && typeof k.where === 'object' && hasField(c, k.where.field) && String(k.where.equals ?? '').trim() && !/^(this|last|current)_/i.test(String(k.where.equals))) {
            item.where = { field: k.where.field, equals: str(String(k.where.equals ?? ''), 60) };
          }
          const days = Number(k.within?.days);
          if (k.within && hasField(c, k.within.field) && days > 0) item.within = { field: k.within.field, days: Math.min(days, 366) };
          if (FIELD_FORMATS.includes(k.format)) item.format = k.format;
          return item;
        }).filter(Boolean);
        if (!items.length) continue;
        w.items = items;
        break;
      }
      case 'banner': {
        if (str(raw.subtitle, 160)) w.subtitle = str(raw.subtitle, 160);
        const buttons = (Array.isArray(raw.buttons) ? raw.buttons : []).slice(0, 3).map(b => {
          const command = b && okCommand(b.command, commands);
          return command ? { label: str(b.label, 28) || command, command: /\s$/.test(String(b.command)) ? `${command} ` : command } : null;
        }).filter(Boolean);
        if (buttons.length) w.buttons = buttons;
        break;
      }
      case 'goal': {
        // The plan button: an agent command that plans toward the goal.
        const command = okCommand(raw.command, commands);
        if (command && commands.find(c => c.name.toLowerCase() === command.split(/\s+/)[0].toLowerCase())?.agent) w.command = command;
        break;
      }
      case 'donut':
      case 'heatmap':
      case 'ring':
      case 'form': {
        if (!cols[col]) continue;
        w.collection = col;
        const f = fieldsOf(col);
        if (raw.type === 'donut') {
          if (!f.includes(raw.groupBy)) continue;
          w.groupBy = raw.groupBy;
          if (f.includes(raw.value)) w.value = raw.value;
        }
        if (raw.type === 'heatmap') {
          if (!f.includes(raw.date)) continue;
          w.date = raw.date;
          if (f.includes(raw.value)) w.value = raw.value;
          w.weeks = Math.min(Math.max(Number(raw.weeks) || 16, 4), 26);
        }
        if (raw.type === 'ring') {
          w.agg = AGGS.includes(raw.agg) ? raw.agg : 'count';
          if (w.agg !== 'count') { if (!f.includes(raw.field)) continue; w.field = raw.field; }
          const goal = Number(raw.goal);
          if (!(goal > 0)) continue;
          w.goal = goal;
          if (str(raw.label, 40)) w.label = str(raw.label, 40);
          const days = Number(raw.within?.days);
          if (raw.within && f.includes(raw.within.field) && days > 0) w.within = { field: raw.within.field, days: Math.min(days, 366) };
        }
        if (raw.type === 'form') {
          const fields = (Array.isArray(raw.fields) ? raw.fields : []).filter(x => f.includes(x));
          if (fields.length) w.fields = fields.slice(0, 8);
          w.submit = str(raw.submit, 24) || 'Log it';
        }
        break;
      }
      case 'table':
      case 'list':
      case 'board':
      case 'chart':
      case 'progress': {
        if (!cols[col]) continue;
        w.collection = col;
        const f = fieldsOf(col);
        if (raw.type === 'table') {
          const columns = (Array.isArray(raw.columns) ? raw.columns : []).filter(x => f.includes(x));
          if (columns.length) w.columns = columns.slice(0, 7);
          w.editable = raw.editable !== false;
          if (okRowCommand(raw.rowCommand, commands)) w.rowCommand = okRowCommand(raw.rowCommand, commands);
        }
        if (raw.type === 'list') {
          w.primary = f.includes(raw.primary) ? raw.primary : f[0];
          if (f.includes(raw.secondary)) w.secondary = raw.secondary;
          if (f.includes(raw.badge)) w.badge = raw.badge;
          if (okRowCommand(raw.rowCommand, commands)) w.rowCommand = okRowCommand(raw.rowCommand, commands);
        }
        if (raw.type === 'board') {
          if (!f.includes(raw.groupBy)) continue;
          w.groupBy = raw.groupBy;
          const lanes = (Array.isArray(raw.lanes) ? raw.lanes : []).map(l => str(String(l), 30)).filter(Boolean);
          if (lanes.length) w.lanes = [...new Set(lanes)].slice(0, 6);
        }
        if (raw.type === 'chart') {
          if (!f.includes(raw.x) || !f.includes(raw.y)) continue;
          w.x = raw.x; w.y = raw.y; w.kind = ['line', 'area'].includes(raw.kind) ? raw.kind : 'bar';
        }
        if (raw.type === 'progress') {
          if (!f.includes(raw.label) || !f.includes(raw.value)) continue;
          w.label = raw.label; w.value = raw.value;
          const max = Number(raw.max);
          if (max > 0) w.max = max;
        }
        break;
      }
      case 'actions': {
        const buttons = (Array.isArray(raw.buttons) ? raw.buttons : []).slice(0, 8).map(b => {
          const command = b && okCommand(b.command, commands);
          if (!command) return null;
          // A trailing space means "put it in the command bar for the user to finish".
          const needsArg = /\s$/.test(String(b.command)) || command.split(/\s+/).length === 1 && commands.find(c => c.name === command)?.args?.startsWith('<');
          return { label: str(b.label, 32) || command, command: needsArg ? `${command.trim()} ` : command, ...(ICONS.includes(b.icon) ? { icon: b.icon } : {}) };
        }).filter(Boolean);
        if (!buttons.length) continue;
        w.buttons = buttons;
        break;
      }
      case 'watchlist':
      case 'positions': {
        if (!cols[col] || !hasField(col, raw.symbol)) continue;
        w.collection = col; w.symbol = raw.symbol;
        if (raw.type === 'watchlist') {
          if (hasField(col, raw.note)) w.note = raw.note;
        } else {
          if (!hasField(col, raw.shares) || !hasField(col, raw.cost)) continue;
          w.shares = raw.shares; w.cost = raw.cost; w.costType = raw.costType === 'total' ? 'total' : 'per_share';
        }
        if (['5d', '1mo', '3mo', '6mo', '1y'].includes(raw.range)) w.range = raw.range;
        break;
      }
      case 'statement': {
        if (!cols[col] || !hasField(col, raw.period)) continue;
        const items = (Array.isArray(raw.items) ? raw.items : []).filter(f => hasField(col, f) && f !== raw.period).slice(0, 10);
        if (!items.length) continue;
        w.collection = col; w.period = raw.period; w.items = items;
        const totals = (Array.isArray(raw.totals) ? raw.totals : []).slice(0, 3).map(t => ({
          label: str(t?.label, 32), plus: (t?.plus || []).filter(f => items.includes(f)), minus: (t?.minus || []).filter(f => items.includes(f)),
        })).filter(t => t.label && (t.plus.length || t.minus.length));
        if (totals.length) w.totals = totals;
        w.periods = Math.min(12, Math.max(2, Number(raw.periods) || 6));
        break;
      }
      case 'pricechart': {
        const sym = String(raw.symbol || '').toUpperCase().replace(/[^A-Z0-9.\-=^]/g, '').slice(0, 15);
        if (cols[col] && hasField(col, raw.field)) { w.collection = col; w.field = raw.field; }
        else if (sym) w.symbol = sym;
        else continue;
        w.range = ['5d', '1mo', '3mo', '6mo', '1y', '5y'].includes(raw.range) ? raw.range : '6mo';
        if (raw.markers && cols[raw.markers.collection] && hasField(raw.markers.collection, raw.markers.date) && hasField(raw.markers.collection, raw.markers.price)) {
          w.markers = { collection: raw.markers.collection, date: raw.markers.date, price: raw.markers.price, ...(hasField(raw.markers.collection, raw.markers.symbol) ? { symbol: raw.markers.symbol } : {}) };
        }
        break;
      }
      case 'trend': {
        if (!cols[col] || !hasField(col, raw.date)) continue;
        w.collection = col; w.date = raw.date;
        w.agg = ['sum', 'avg', 'count', 'last'].includes(raw.agg) ? raw.agg : 'sum';
        if (w.agg !== 'count') { if (!hasField(col, raw.value)) continue; w.value = raw.value; }
        w.period = ['day', 'week', 'month'].includes(raw.period) ? raw.period : 'week';
        if (Number(raw.target) > 0) w.target = Number(raw.target);
        if (raw.cumulative === true) w.cumulative = true;
        if (FIELD_FORMATS.includes(raw.format)) w.format = raw.format;
        break;
      }
      case 'latest':
      case 'outputs':
        if (agentKeys.has(raw.agent)) w.agent = raw.agent;
        break;
      case 'files':
        if (categories.has(raw.category)) w.category = raw.category;
        break;
      case 'text':
        w.markdown = str(raw.markdown, 1200);
        if (!w.markdown) continue;
        break;
    }
    // Keep ids the caller sent (so the UI can track widgets), else assign.
    let id = /^[a-z0-9-]{1,24}$/i.test(raw.id || '') && !used.has(raw.id) ? raw.id : null;
    if (!id) { let n = out.length; do { id = idOf(n++); } while (used.has(id)); }
    used.add(id);
    out.push({ id, ...w });
  }
  return packDashboard(compose(learned(out, inst), isBeingGenerated(inst), inst.playbook ? 12 : 10));
}

/**
 * What the learning loop knows about this kind of app, applied only while a
 * dashboard is being generated (never to one a person is editing): widget
 * types that are clear losers here are left out, as long as enough remain,
 * and widgets get the width that has worked best for this kind of app.
 * See Backend/learning/README.md.
 */
function learned(widgets, inst) {
  // An expert playbook's layout is the practitioner's: learning doesn't reshape it.
  if (!isBeingGenerated(inst) || inst.playbook) return widgets;
  const kind = kindOf(inst);
  const drop = losersAt(kind, inst.uid);
  const kept = widgets.filter(w => !drop.has(w.type));
  const out = kept.length >= 4 ? kept : widgets;
  for (const w of out) {
    const cols = sizeFor(kind, w.type, inst.uid);
    if (cols) w.cols = clampCols(w.type, cols);
  }
  return out;
}

// Widgets that each show a collection's rows; one of them per collection is enough.
const RECORD_VIEWS = new Set(['table', 'list', 'board']);

/**
 * House rules every dashboard follows, whatever the model or the user
 * produced: the banner leads, KPIs come straight after it, each collection's
 * rows appear in one view (a board or a table, not both plus a list), no
 * widget repeats another exactly, and there are at most ten widgets.
 */
function compose(widgets, generating = false, max = 10) {
  const seen = new Set(), rowsShown = new Set();
  const kept = widgets.filter(w => {
    const sig = JSON.stringify({ ...w, id: undefined, cols: undefined, title: undefined });
    if (seen.has(sig)) return false;
    seen.add(sig);
    if (['banner', 'kpis', 'goal'].includes(w.type)) { if (seen.has(w.type)) return false; seen.add(w.type); }
    // One view per list only while an app is being generated: a dashboard the user (or a
    // template) set up with a board AND a table of the same list keeps both when edited.
    if (generating && RECORD_VIEWS.has(w.type)) {
      if (rowsShown.has(w.collection)) return false;
      rowsShown.add(w.collection);
    }
    return true;
  });
  // The goal sits between the banner and the numbers: it's what they're for.
  const rank = (w) => w.type === 'banner' ? 0 : w.type === 'goal' ? 0.5 : w.type === 'kpis' ? 1 : 2;
  return kept.map((w, i) => [w, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([w]) => w).slice(0, max);
}

// ── Bento sizing ──────────────────────────────────────────────────────────────

/**
 * How many of the four columns each widget type may take, and what it takes
 * by default. Compact visuals (a ring, a donut, a form) sit in one column;
 * anything with rows or a timeline needs at least two; headers and boards
 * run full width.
 */
export const SIZES = {
  banner:  { min: 4, max: 4, def: 4 },
  kpis:    { min: 4, max: 4, def: 4 },
  goal:    { min: 2, max: 4, def: 4 },
  native:  { min: 4, max: 4, def: 4 },
  board:   { min: 4, max: 4, def: 4 },
  table:   { min: 2, max: 4, def: 3 },
  heatmap: { min: 2, max: 4, def: 3 },
  chart:   { min: 2, max: 4, def: 2 },
  latest:  { min: 2, max: 4, def: 2 },
  list:    { min: 1, max: 4, def: 2 },
  progress:{ min: 1, max: 4, def: 2 },
  files:   { min: 1, max: 4, def: 2 },
  actions: { min: 1, max: 4, def: 1 },
  outputs: { min: 1, max: 2, def: 1 },
  ring:    { min: 1, max: 2, def: 1 },
  donut:   { min: 1, max: 2, def: 1 },
  form:    { min: 1, max: 2, def: 1 },
  text:    { min: 1, max: 2, def: 1 },
  watchlist: { min: 2, max: 4, def: 2 },
  positions: { min: 2, max: 4, def: 4 },
  statement: { min: 2, max: 4, def: 4 },
  pricechart:{ min: 2, max: 4, def: 2 },
  trend:     { min: 2, max: 4, def: 2 },
};
const clampCols = (type, n) => { const z = SIZES[type] || { min: 1, max: 4, def: 2 }; return Math.min(z.max, Math.max(z.min, n || z.def)); };

/**
 * A widget's columns: "cols" if given, else its type's default. Dashboards
 * saved before the bento grid only have a half/full "span"; a half-width
 * widget stays at most two columns, and packing closes the rows.
 */
function colsOf(w) {
  const n = Number(w.cols);
  if (n >= 1 && n <= 4) return clampCols(w.type, Math.round(n));
  const def = clampCols(w.type, 0);
  return w.span === 1 ? clampCols(w.type, Math.min(def, 2)) : def;
}

/**
 * Close every row of the grid. Widgets flow left to right in order; when the
 * next one won't fit in what's left of a row, a small widget from just after
 * it moves up to fill the gap (as a bento grid does), and failing that the
 * row's widgets grow to fill it. So the dashboard never has an empty corner.
 */
export function packDashboard(widgets) {
  const queue = (widgets || []).map(w => ({ ...w, cols: colsOf(w) }));
  const rows = [];
  while (queue.length) {
    const row = [queue.shift()];
    let used = row[0].cols;
    while (used < 4 && queue.length) {
      // The next widget if it fits, else a small one from the next few.
      let i = queue.slice(0, 4).findIndex(w => used + w.cols <= 4);
      // Or one that can shrink into the gap (a list at two columns instead of four).
      if (i < 0) i = queue.slice(0, 4).findIndex(w => used + (SIZES[w.type]?.min ?? 1) <= 4);
      if (i < 0) break;
      const [w] = queue.splice(i, 1);
      w.cols = Math.min(w.cols, 4 - used);
      row.push(w); used += w.cols;
    }
    // Grow widgets right to left, one column at a time, up to their size limit;
    // if none can grow further, the last one goes past it rather than leave a hole.
    while (used < 4) {
      const grow = [...row].reverse().find(w => w.cols < (SIZES[w.type]?.max ?? 4)) || row[row.length - 1];
      grow.cols++; used++;
    }
    rows.push(...row);
  }
  return rows.map(({ span, ...w }) => w);
}

/**
 * Validate collections a model proposes. Existing collections keep their
 * fields (data depends on them); new fields may be added. Returns the merged
 * { collections, formats } — `formats` maps "collection.field" → display format.
 */
export function mergeCollections(existing = {}, proposed = {}, { maxFields = 10 } = {}) {
  const merged = JSON.parse(JSON.stringify(existing || {}));
  if (!proposed || typeof proposed !== 'object') return merged;
  for (const [rawKey, def] of Object.entries(proposed).slice(0, 6)) {
    const key = String(rawKey).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30);
    if (!key || !def || typeof def !== 'object') continue;
    const fields = (Array.isArray(def.fields) ? def.fields : [])
      .map(f => String(f).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30)).filter(Boolean);
    const types = {};
    for (const [f, t] of Object.entries(def.types || {})) {
      const k = String(f).toLowerCase().replace(/[^a-z0-9_]/g, '_');
      if (FIELD_FORMATS.includes(t)) types[k] = t;
    }
    if (merged[key]) {
      const add = fields.filter(f => !merged[key].fields.includes(f));
      // Never cuts fields a list already has (an expert template's tickets keep all of theirs).
      merged[key].fields = [...merged[key].fields, ...add].slice(0, Math.max(maxFields, merged[key].fields.length));
      merged[key].types = { ...(merged[key].types || {}), ...types };
      if (str(def.label, 40)) merged[key].label = str(def.label, 40);
    } else if (fields.length) {
      merged[key] = { label: str(def.label, 40) || key, fields: [...new Set(fields)].slice(0, maxFields), types };
    }
  }
  return merged;
}

/**
 * Where an edit's new widgets go. A model editing a dashboard tends to tack
 * everything on at the end, so new things land out of sight. Unless the
 * request says where ("at the bottom", "after the chart", "at the top"):
 *   - a new widget on data the dashboard already shows goes right after the
 *     last widget on that data (a chart of trades beside the trades table);
 *   - a new section (new data) goes straight after the header, KPIs and goal,
 *     where it's seen first.
 * Widgets the model placed itself (anywhere but the tail) are left alone.
 */
export function placeNew(prev = [], widgets = [], request = '') {
  if (/\b(bottom|end|last|below|under|after|before|above|top|first|beside|next to|between|move)\b/i.test(String(request))) return widgets;
  const had = new Set(prev.map(w => w.id));
  // Only the run of new widgets at the very end is "tacked on".
  let tail = widgets.length;
  while (tail > 0 && !had.has(widgets[tail - 1].id)) tail--;
  const tacked = widgets.slice(tail);
  if (!tacked.length || tail === 0) return widgets;
  let out = widgets.slice(0, tail);
  const header = (list) => { let i = 0; while (i < list.length && ['banner', 'kpis', 'goal'].includes(list[i].type)) i++; return i; };
  const fresh = [];
  for (const w of tacked) {
    const lastSame = w.collection ? out.map(x => x.collection).lastIndexOf(w.collection) : -1;
    if (lastSame >= 0 && had.has(out[lastSame].id)) out.splice(lastSame + 1, 0, w);
    else fresh.push(w);
  }
  if (fresh.length) { const at = header(out); out = [...out.slice(0, at), ...fresh, ...out.slice(at)]; }
  return out;
}

/** The app's dashboard, or its default. */
export function dashboardOf(inst) {
  return Array.isArray(inst.dashboard) && inst.dashboard.length ? packDashboard(inst.dashboard) : defaultDashboard(inst);
}

/** A compact description of the app for a model editing its dashboard. */
export function describeForModel(inst) {
  return JSON.stringify({
    name: inst.name,
    builtInScreen: inst.layout && inst.layout !== 'generic' ? inst.layout : null,
    collections: Object.fromEntries(Object.entries(inst.collections || {}).map(([k, c]) => [k, { label: c.label, fields: c.fields, types: c.types || {}, rows: (inst.data?.[k] || []).length, example: (inst.data?.[k] || [])[0] || null }])),
    commands: (inst.commands || []).map(c => ({ name: c.name, args: c.args, description: c.description })),
    agents: (inst.agents || []).map(a => ({ key: a.key, name: a.name })),
    uploadCategories: (inst.uploads || []).map(u => ({ key: u.key, label: u.label })),
    dashboard: dashboardOf(inst),
  });
}

export const WIDGET_GUIDE = `Widgets (all go in "widgets", laid out left to right as a BENTO GRID of 4 columns; give every widget "cols": 1-4):
- {"type":"goal","cols":4,"command":"/<the agent command that plans toward it>"}   ONLY when the app has a goal: a countdown to the date, how far along they are, and a button that plans the rest. Put it right after the banner.
- {"type":"kpis","items":[{"label":"Runs","collection":"<c>","agg":"count"|"sum"|"avg"|"min"|"max"|"latest","field":"<numeric field, not needed for count>","where":{"field":"<f>","equals":"<an exact value, e.g. Done>"},"within":{"field":"<date field>","days":7},"format":"number"|"money"|"percent"}, {"label":"Files","source":"files"}, {"label":"Reports","source":"outputs"}]}  (2-5 items; "within" limits to rows dated in the last N days)
- {"type":"table","title":"...","collection":"<c>","columns":["<f>",...],"rowCommand":{"label":"Analyze","command":"/cmd {field}"}}
- {"type":"list","title":"...","collection":"<c>","primary":"<f>","secondary":"<f>","badge":"<f>"}
- {"type":"board","title":"...","collection":"<c>","groupBy":"<status-like field>","lanes":["To do","Doing","Done"]}
- {"type":"banner","subtitle":"<one line>","buttons":[{"label":"...","command":"/cmd "}]}   the app's header in its own colour, with up to 3 main commands. Put it first.
- {"type":"chart","title":"...","collection":"<c>","x":"<label or date field>","y":"<numeric field>","kind":"bar"|"line"|"area"}
- {"type":"donut","title":"...","collection":"<c>","groupBy":"<category field>","value":"<numeric field to sum, optional>"}   share of each category
- {"type":"heatmap","title":"...","collection":"<c>","date":"<date field>","value":"<numeric field, optional>","weeks":16}   activity per day, like a training or study streak
- {"type":"ring","title":"...","label":"<e.g. km this week>","collection":"<c>","agg":"count"|"sum"|"avg","field":"<numeric field>","goal":<number>,"within":{"field":"<date field>","days":7}}   progress toward a goal
- {"type":"form","title":"...","collection":"<c>","fields":["<f>",...],"submit":"Log run"}   a quick form that adds a row: daily check-ins (sleep, soreness, mood), logging a workout, an expense…
- {"type":"progress","title":"...","collection":"<c>","label":"<f>","value":"<numeric field>","max":100}
- {"type":"actions","title":"...","buttons":[{"label":"...","command":"/cmd args","icon":"${ICONS.join('|')}"}]}  (end a command with a space to let the user type its argument)
- {"type":"latest","title":"...","agent":"<agent key, optional>"}   the newest result, shown in full
- {"type":"outputs","title":"...","agent":"<optional>"}   recent results as a list
- {"type":"now","title":"What Noctus is doing"}   live: what the agents are working on right now, what's waiting for the user (emails to send, steps to approve), and what runs next by itself. Give it to any app that runs on its own (schedules, follow-ups, a goal)
- {"type":"files","title":"...","category":"<upload category key, optional>"}
- {"type":"text","title":"...","markdown":"<short guidance>"}
- {"type":"native"}   the app's built-in screen (only when it has one)
Finance and graphs (use these for money, markets and anything measured over time):
- {"type":"watchlist","title":"...","collection":"<c>","symbol":"<ticker field>","note":"<f, optional>","range":"1mo"}   live price, day move and a sparkline for every ticker in the list (stocks, ETFs, crypto as BTC-USD)
- {"type":"positions","title":"Portfolio","collection":"<c>","symbol":"<ticker field>","shares":"<numeric field>","cost":"<cost field>","costType":"per_share"|"total"}   holdings at live prices: market value, P&L in $ and %, allocation, totals. For any app that holds investments
- {"type":"pricechart","title":"...","collection":"<c>","field":"<ticker field>","range":"6mo","markers":{"collection":"<trades c>","date":"<f>","price":"<f>","symbol":"<f>"}}   a price history with a range picker (pick among the list's tickers); or {"symbol":"SPY"} for one fixed ticker. Markers show the user's trades on it
- {"type":"statement","title":"P&L","collection":"<c>","period":"<month or period field>","items":["revenue","cogs","marketing",...],"totals":[{"label":"Gross profit","plus":["revenue"],"minus":["cogs"]}],"periods":6}   a financial statement: line items down, periods across, totals and change vs the previous period. For budgets, P&L, cash flow, unit economics
- {"type":"trend","title":"...","collection":"<c>","date":"<date field>","value":"<numeric field>","agg":"sum"|"avg"|"count"|"last","period":"day"|"week"|"month","target":<number, optional>,"cumulative":false,"format":"money"|"number"|"percent"}   a metric per day/week/month against a target line: weekly minutes vs goal, monthly revenue vs plan, savings to date (cumulative)
In rowCommand, {field} is replaced with that row's value; it must be an agent command (e.g. analyze this row), never a data command.
Design it like a dedicated product for this job, not a generic admin page: pick the visual that makes each thing obvious (a ring for a weekly goal, a heatmap for streaks, a donut for a mix, a board for stages, a line or area for trends), give it a form where the user logs things by hand, and use status-like fields (priority, urgency, stage) so they show in colour.
Bento layout — the whole dashboard should fit in about two screens, with no empty corners:
- Every row adds up to exactly 4 columns. Allowed sizes: banner, kpis, board, native = 4. positions, statement = 2-4 (usually 4). watchlist, pricechart, trend = 2-4 (usually 2). goal = 2-4 (usually 4). table, heatmap = 2-4 (usually 3). chart, latest = 2-4. list, progress, files, actions = 1-4. ring, donut, form, text, outputs = 1-2.
- Good rows: [banner 4] · [kpis 4] · [chart 2, ring 1, donut 1] · [table 3, actions 1] · [heatmap 3, form 1] · [latest 2, list 1, outputs 1] · [board 4].
- Lead with banner then kpis. Put the most-used thing (the main table, board or chart) in the first row below them. Pair each big widget with a small companion (a table with its actions, a heatmap with its log form, a chart with its goal ring).
- 5-9 widgets. Never two tables or two charts of the same data; never a widget that repeats another.
Only use collections, fields, commands, agents and categories that exist.

${AUTOFILL_GUIDE}`;
