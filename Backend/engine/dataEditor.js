/**
 * Changing the app's data in plain words: "make the schedule start at 3",
 * "move chapter 7 first", "mark everything before noon done". Indy and the
 * command bar send those here, so a change to what the user sees on the
 * dashboard really changes their rows (not just a table's title).
 *
 * The model sees each list's fields, options and current rows (bounded), the
 * time right now, and returns the lists it changed in full. Only real fields
 * are kept; lists it didn't return are untouched. Watches run afterwards, so
 * the app reacts to the change like any other edit.
 */
import { chat } from '../lib/llm.js';
import { putAppInstance, listAppOutputs } from '../data/appStore.js';
import { checkWatches } from './appRunner.js';

const SYSTEM = `You edit the data of a small app for its user. You get each list (its fields, allowed options and current rows), today's date and the time now, and the user's request. Return ONE JSON object and nothing else:
{"changes": {"<list key>": [ <every row of that list after the change> ]}, "summary": "<one sentence: exactly what you changed>"}
Rules:
- Only include lists you changed, and include ALL of their rows after the change (unchanged rows too), in order.
- Do what was asked, and fix what it knocks on: "start at 3 pm" shifts every session so the first starts at 15:00 and the rest keep their lengths and order.
- Never refuse a reasonable change. Make it fit: first remove duplicate or overlapping rows left over from older versions, then shorten or merge the least important items, and if there's a deadline (the goal date) you may continue into the next day before it. Say in the summary what you trimmed or moved.
- "Use the new plan", "update mine with it" and the like mean latestResult: turn it into the rows of the matching list.
- Keep each field's format: dates YYYY-MM-DD, times as the rows already write them (e.g. 15:00), numbers as numbers, options from the allowed list.
- Never invent rows the request doesn't imply. If the request can't be done from this data, return {"changes": {}, "summary": "<why, and what would make it possible>"}.`;

/** Apply a plain-words change to the app's data. Returns { summary, changed: [list labels] }. */
export async function editData(inst, request, { latest = true } = {}) {
  const tz = inst.timezone || 'UTC';
  const lists = Object.fromEntries(Object.entries(inst.collections || {}).map(([k, c]) => [k, {
    label: c.label, fields: c.fields, types: c.types || {}, options: c.options || {}, rows: (inst.data?.[k] || []).slice(0, 120).map(({ __sample, ...r }) => r),
  }]));
  const ctx = {
    app: inst.name, today: new Date().toLocaleDateString('en-CA', { timeZone: tz }),
    now: new Date().toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }), goal: inst.goal || null, lists,
  };
  // The newest result, so "use the new plan" can read that plan.
  if (latest) {
    const last = (await listAppOutputs(inst, 10).catch(() => [])).find(o => o.status === 'done' && o.agentKey);
    if (last) ctx.latestResult = { title: last.title, from: last.agentName, text: String(last.body || '').slice(0, 7000) };
  }
  const r = await chat({ system: SYSTEM, messages: [{ role: 'user', content: `${JSON.stringify(ctx)}\n\nRequest: ${String(request).slice(0, 1500)}` }], maxTokens: 8000, reasoning: 'low' });
  let spec = null;
  try { spec = JSON.parse(String(r.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { spec = null; }
  if (!spec || typeof spec.changes !== 'object') {
    throw Object.assign(new Error(r.error === 'rate_limited' ? 'The AI is at its limit right now. Try again in a minute.' : 'I couldn’t work out that change to your data. Say which rows and what should change.'), { status: 422, expose: true });
  }
  const changed = [];
  for (const [key, rows] of Object.entries(spec.changes)) {
    const col = inst.collections?.[key];
    if (!col || !Array.isArray(rows)) continue;
    inst.data[key] = rows.slice(0, 500).filter(x => x && typeof x === 'object').map(x => Object.fromEntries(col.fields.map(f => [f, x[f] === undefined || x[f] === null ? '' : typeof x[f] === 'number' ? x[f] : String(x[f]).slice(0, 300)])));
    changed.push(col.label || key);
  }
  if (changed.length) {
    if (inst.sampleData) inst.sampleData = false;   // they're working with it now
    const saved = await putAppInstance(inst);
    await checkWatches(saved).catch(() => {});
    return { summary: String(spec.summary || `Updated ${changed.join(', ')}.`).slice(0, 300), changed, instance: saved };
  }
  return { summary: String(spec.summary || 'Nothing to change.').slice(0, 300), changed, instance: inst };
}
