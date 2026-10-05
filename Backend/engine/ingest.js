/**
 * Results land in the app's lists. An agent that researched trails, firms,
 * sponsors or leads, or wrote a plan, without a noctus-data block (it wasn't
 * set to write that list, or the block got lost) still has its records filed:
 * one quick pass reads the finished result and returns the rows that belong in
 * the app's lists, which the runner then merges like any agent's rows
 * (engine/appRunner.js finishOutput → applyAgentRows).
 *
 * Only when the result looks like records (a numbered or bulleted list, a
 * table, several dated lines) and only into lists whose fields the records
 * actually fill. Never invents: a value not in the text stays blank.
 */
import { chat } from '../lib/llm.js';

const SYSTEM = `You file the results of an AI agent's work into the app's lists. You get the result and the app's lists (fields, allowed options). Return ONE JSON object:
{"rows": {"<list key>": [ { "<field>": <value> } ]}, "replace": ["<list key whose rows are a whole new version of a plan, else omit>"]}
Rules:
- Only records the result actually contains (each trail, firm, person, session, item it names), into the list they clearly belong to. Usually one list.
- Use the list's real field names; values exactly as in the text (numbers as numbers, dates YYYY-MM-DD, options from the allowed list). Leave a field out when the text doesn't give it. Never invent.
- New finds get the list's first status (e.g. New, To do, Planned) when it has a status field.
- A result that's only advice, an answer or an email has no records: {"rows": {}}.
JSON only.`;

const looksLikeRecords = (t) => (String(t).match(/^\s*(?:[-*•]|\d+[.)]|\|)\s+\S/gm) || []).length >= 3;

/** { rows: { list: [row…] }, replace? } or null. */
export async function ingestRows(inst, agent, text) {
  if (!looksLikeRecords(text)) return null;
  const lists = Object.entries(inst.collections || {});
  if (!lists.length) return null;
  const brief = lists.map(([k, c]) => `- ${k} "${c.label}": ${c.fields.map(f => `${f}${c.options?.[f] ? ` [${c.options[f].slice(0, 8).join('/')}]` : ''}`).join(', ')} (${(inst.data?.[k] || []).length} rows now)`).join('\n');
  const r = await chat({
    system: SYSTEM, messages: [{ role: 'user', content: `Agent: ${agent.name} (${agent.role})\n\nLists:\n${brief}\n\nResult:\n${String(text).slice(0, 9000)}` }],
    maxTokens: 4000, reasoning: 'low',
  }).catch(() => null);
  let p = null;
  try { p = JSON.parse(String(r?.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { p = null; }
  if (!p?.rows || typeof p.rows !== 'object') return null;
  const out = {};
  for (const [k, list] of Object.entries(p.rows)) {
    const c = inst.collections?.[k];
    if (!c || !Array.isArray(list)) continue;
    const clean = list.slice(0, 50).filter(x => x && typeof x === 'object').map(x => Object.fromEntries(c.fields.map(f => {
      const v = x[f];
      return [f, typeof v === 'number' ? v : v === undefined || v === null ? '' : String(v).slice(0, 300)];
    }))).filter(x => String(x[c.fields[0]] ?? '').trim());
    if (clean.length) out[k] = clean;
  }
  if (!Object.keys(out).length) return null;
  const replace = (Array.isArray(p.replace) ? p.replace : []).filter(k => out[k]);
  if (replace.length) out.__replace = replace;
  return out;
}
