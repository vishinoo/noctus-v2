/**
 * The mission an app runs against, kept current, and its metrics measured
 * from the app's own rows (not estimated by a model).
 *
 *   ensureMission(inst)   compiles a mission for an app that has none (built
 *                         before the compiler) or whose goal changed, and binds
 *                         each metric to the list it's measured from. Mutates
 *                         inst.mission; returns true when it changed.
 *   measure(inst)         every metric's current value, computed in code:
 *                         count / sum / avg / min / max / last of a list's
 *                         field, over all time or the last 7 or 30 days, with
 *                         an optional match (status = Done).
 *
 * A binding is worked out once per shape of the app's lists; when the lists
 * change (a field added, a list removed) it's worked out again.
 */
import { chat } from '../lib/llm.js';
import { compileGoal } from './goalCompiler.js';
import { quotes } from '../lib/market.js';

const BIND_V = 4;
const MISSION_V = 2;   // bump to re-bind every app's metrics after the binding logic changes
const AGGS = ['count', 'sum', 'avg', 'min', 'max', 'last', 'ratio', 'market_value'];
const WINDOWS = { all: null, '7d': 7, '30d': 30 };
const num = (v) => { if (typeof v === 'number') return v; const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };
const todayIn = (inst) => new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' });
const shapeOf = (inst) => Object.entries(inst.collections || {}).map(([k, c]) => `${k}:${c.fields.join(',')}`).join('|');
// When a row happened (added, logged, sent): never a deadline or a due date, which are in the future by design.
const FUTURE = /deadline|due|target|until|expir|end_?date|close/i;
const dateField = (col) => col.fields.find(f => !FUTURE.test(f) && /(^date$|added|created|logged|sent|applied|entry|^day$|when)/i.test(f))
  || col.fields.find(f => col.types?.[f] === 'date' && !FUTURE.test(f));

function safeJson(text) {
  try { return JSON.parse(String(text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { return null; }
}

function listsBrief(inst) {
  return Object.entries(inst.collections || {}).map(([k, c]) => {
    const rows = (inst.data?.[k] || []).filter(r => !r.__sample);
    return `- ${k} "${c.label}": fields ${c.fields.map(f => `${f}${c.types?.[f] ? ` (${c.types[f]})` : ''}${c.options?.[f] ? ` [${c.options[f].slice(0, 8).join('/')}]` : ''}`).join(', ')}; ${rows.length} rows${rows.length ? `, e.g. ${JSON.stringify(rows.at(-1)).slice(0, 200)}` : ''}`;
  }).join('\n');
}

const BIND = `You connect a goal's metrics to the app's data. For each metric, say how to compute it from ONE list. Return ONE JSON object:
{"bindings": [{"key": "<metric key>", "list": "<list KEY (the word before the label)>" | null, "agg": "count" | "sum" | "avg" | "min" | "max" | "last" | "ratio" | "market_value", "field": "<numeric field, not for count/ratio>" | null, "symbol": "<ticker field, market_value only>" | null, "match": {"<field>": "<value, or a comparison like >0, >=3, !=Done>"} | null, "window": "all" | "7d" | "30d", "scale": <number to multiply by to get the metric's unit, e.g. 0.016667 for minutes → hours, 1 if the same>}]}
Rules: count = number of rows (with match, e.g. status Applied); last = the newest row's value (a test result, a weight); ratio = the % of rows that pass "match" (win rate: {"pnl": ">0"}; completion: {"status": "Done"}); market_value = live value of holdings: "field" is the shares field and "symbol" the ticker field. Per-week metrics use "7d". Use only list keys, fields and option values that exist. A metric no list can measure gets "list": null. JSON only.`;

async function bindMetrics(inst, mission) {
  if (!mission.metrics?.length || !Object.keys(inst.collections || {}).length) return mission.metrics.map(m => ({ ...m, bind: null }));
  const r = await chat({ system: BIND, messages: [{ role: 'user', content: `Metrics:\n${mission.metrics.map(m => `- ${m.key}: ${m.label} (target ${m.target}${m.unit ? ` ${m.unit}` : ''}; ${m.how})`).join('\n')}\n\nLists:\n${listsBrief(inst)}` }], maxTokens: 2000, reasoning: 'low' }).catch(() => null);
  const out = safeJson(r?.text)?.bindings || [];
  const n = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // A list named by its key or its label; a field by its name, however it's spelled.
  const listKey = (ref) => Object.keys(inst.collections || {}).find(k => n(k) === n(ref) || n(inst.collections[k].label) === n(ref)) || null;
  const fieldOf = (col, ref) => col.fields.find(f => n(f) === n(ref)) || null;
  // Holdings: a portfolio's value is always shares × live price, from the list that holds them.
  const holdings = Object.entries(inst.collections || {}).find(([, c]) => c.fields.some(f => /^(ticker|symbol)$/i.test(f)) && c.fields.some(f => /^(shares|qty|quantity|units)$/i.test(f)));
  const valueBind = holdings && { list: holdings[0], agg: 'market_value', field: holdings[1].fields.find(f => /^(shares|qty|quantity|units)$/i.test(f)), symbol: holdings[1].fields.find(f => /^(ticker|symbol)$/i.test(f)), match: null, window: 'all' };
  return mission.metrics.map(m => {
    if (valueBind && /portfolio|holdings|market value|account value|net worth/i.test(`${m.label} ${m.key}`) && m.unit !== '%') return { ...m, bind: valueBind };
    const b = out.find(x => x?.key === m.key);
    const key = b && listKey(b.list);
    const col = key && inst.collections[key];
    if (!col || !AGGS.includes(b.agg)) return { ...m, bind: null };
    const field = fieldOf(col, b.field);
    if (!['count', 'ratio'].includes(b.agg) && !field) return { ...m, bind: null };
    const symbol = b.agg === 'market_value' ? fieldOf(col, b.symbol) || col.fields.find(f => /^(ticker|symbol)$/i.test(f)) : null;
    if (b.agg === 'market_value' && !symbol) return { ...m, bind: null };
    const match = b.match && typeof b.match === 'object' ? Object.fromEntries(Object.entries(b.match).map(([f, v]) => [fieldOf(col, f), v]).filter(([f]) => f).slice(0, 2)) : null;
    if (b.agg === 'ratio' && !(match && Object.keys(match).length)) return { ...m, bind: null };
    const scale = Number(b.scale) > 0 && Number(b.scale) !== 1 ? Number(b.scale) : null;
    return { ...m, bind: { list: key, agg: b.agg, ...(scale ? { scale } : {}), field: ['count', 'ratio'].includes(b.agg) ? null : field, ...(symbol ? { symbol } : {}), match: match && Object.keys(match).length ? match : null, window: b.window in WINDOWS ? b.window : 'all' } };
  });
}

/** Make sure `inst.mission` exists, fits the current goal, and its metrics are bound. */
export async function ensureMission(inst) {
  let changed = false;
  const g = inst.goal;
  if (!g?.title) return false;
  // Missions compiled under older rules (setup milestones, made-up deadlines) are compiled again, once.
  if (!inst.mission || inst.mission.forGoal !== g.title || (inst.mission.v || 1) < MISSION_V) {
    const prompt = inst.readme?.match(/## Built from\n> ([^\n]+)/)?.[1] || inst.tagline || '';
    const text = `${g.title}${g.date ? ` by ${g.date}` : ''}${g.measure ? ` (success: ${g.measure})` : ''}.${prompt ? ` In their words: ${prompt}` : ''}`;
    const context = `Lists:\n${listsBrief(inst)}\nAgents: ${(inst.agents || []).map(a => `${a.name} (${a.role})`).join('; ')}`;
    const m = await compileGoal(text, { today: todayIn(inst), context });
    if (!m) return false;
    // The goal they set stays the goal; the mission fills in the rest.
    inst.mission = { ...m, outcome: g.title, deadline: g.date || m.deadline, forGoal: g.title, v: MISSION_V };
    changed = true;
  }
  if (inst.mission.shape !== shapeOf(inst) || inst.mission.bindV !== BIND_V || inst.mission.metrics.some(m => m.bind === undefined)) {
    inst.mission.metrics = await bindMetrics(inst, inst.mission);
    inst.mission.shape = shapeOf(inst);
    inst.mission.bindV = BIND_V;
    changed = true;
  }
  return changed;
}

/** Does a row pass a match value: "Done", ">0", ">=3", "!=Lost"? */
function passes(v, want) {
  const m = String(want).trim().match(/^(>=|<=|!=|>|<|=)\s*(.+)$/);
  if (!m) return String(v ?? '').toLowerCase() === String(want).toLowerCase();
  const [, op, rhs] = m, a = num(v), b = num(rhs);
  if (op === '!=' || op === '=') { const eq = a !== null && b !== null ? a === b : String(v ?? '').toLowerCase() === rhs.toLowerCase(); return op === '=' ? eq : !eq; }
  if (a === null || b === null) return false;
  return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : a <= b;
}

/** Each metric now: { key, label, target, unit, direction, current, pct, measured, basis }. */
export async function measure(inst) {
  const today = todayIn(inst);
  // Live prices for metrics measured in market value.
  const bound = (inst.mission?.metrics || []).filter(m => m.bind?.agg === 'market_value' && inst.collections?.[m.bind.list]);
  const live = bound.length ? await quotes(bound.flatMap(m => (inst.data?.[m.bind.list] || []).map(r => r[m.bind.symbol]))).catch(() => ({})) : {};
  return (inst.mission?.metrics || []).map(m => {
    const base = { key: m.key, label: m.label, target: m.target, unit: m.unit, direction: m.direction };
    const b = m.bind;
    const col = b && inst.collections?.[b.list];
    if (!col) return { ...base, current: null, measured: false, basis: m.how || 'Not measured by any list yet' };
    let rows = (inst.data?.[b.list] || []).filter(r => !r.__sample);
    const df = dateField(col);
    if (df) rows = rows.filter(r => String(r[df] || '').slice(0, 10) <= today);   // the plan ahead isn't progress
    const days = WINDOWS[b.window];
    if (days && df) {
      const since = new Date(Date.parse(today) - (days - 1) * 864e5).toISOString().slice(0, 10);
      rows = rows.filter(r => String(r[df] || '').slice(0, 10) >= since);
    }
    let current = null;
    if (b.agg === 'ratio') {
      current = rows.length ? Math.round((rows.filter(r => Object.entries(b.match).every(([f, v]) => passes(r[f], v))).length / rows.length) * 1000) / 10 : null;
    } else if (b.match) rows = rows.filter(r => Object.entries(b.match).every(([f, v]) => passes(r[f], v)));
    if (b.agg === 'ratio') { /* done above */ }
    else if (b.agg === 'market_value') {
      const vals = rows.map(r => { const q = live[String(r[b.symbol] || '').trim().toUpperCase()]; const sh = num(r[b.field]); return q?.price != null && sh !== null ? q.price * sh : null; }).filter(v => v !== null);
      current = vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) * 100) / 100 : null;
    } else if (b.agg === 'count') current = rows.length;
    else {
      const ordered = df ? [...rows].sort((x, y) => String(x[df]).localeCompare(String(y[df]))) : rows;
      const vals = ordered.map(r => num(r[b.field])).filter(v => v !== null);
      if (vals.length) {
        current = b.agg === 'sum' ? vals.reduce((a, v) => a + v, 0)
          : b.agg === 'avg' ? vals.reduce((a, v) => a + v, 0) / vals.length
          : b.agg === 'min' ? Math.min(...vals) : b.agg === 'max' ? Math.max(...vals) : vals.at(-1);
        current = Math.round(current * 100) / 100;
      }
    }
    if (current !== null && b.scale) current = Math.round(current * b.scale * 100) / 100;   // minutes → hours, etc.
    const pct = current === null || !m.target ? null
      : m.direction === 'down' ? Math.max(0, Math.min(100, Math.round((m.target / Math.max(current, 1e-9)) * 100)))
      : Math.max(0, Math.min(100, Math.round((current / m.target) * 100)));
    const where = `${b.agg === 'count' ? 'rows' : b.agg === 'ratio' ? '% of rows' : b.agg === 'market_value' ? `${b.field.replace(/_/g, ' ')} × live price` : `${b.agg} of ${b.field.replace(/_/g, ' ')}`} in ${col.label}${b.match ? ` where ${Object.entries(b.match).map(([f, v]) => `${f.replace(/_/g, ' ')} ${/^[<>!=]/.test(String(v).trim()) ? String(v).trim() : `= ${v}`}`).join(', ')}` : ''}${days ? `, last ${days} days` : ''}`;
    return { ...base, current, pct, measured: true, basis: where };
  });
}
