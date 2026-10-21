/**
 * Wiring a designed team into pipelines that run at scale. The app designer
 * decides WHO is on the team; this decides HOW they work together, in one
 * focused call (the design prompt is long, and pipeline rules get lost in it):
 *
 *   pipelines  ordered steps (research → produce for each → review/check):
 *              each step's "then" runs the next with its result; the head
 *              gets a schedule so the whole thing runs by itself
 *   volume     how much each agent does per run ("find 20 leads", "a script
 *              for every product"), added to its instructions
 *
 * Applied only when the design didn't wire anything itself; expert playbooks
 * come wired.
 */
import { chat } from '../lib/llm.js';

const SYSTEM = `You turn a team of AI agents into a system that moves a goal at scale without the user pressing buttons. You get the goal, the agents (key, name, role, the lists they write) and the lists. Return ONE JSON object:
{"pipelines": [{"steps": ["<agent key>", "<agent key>", ...], "schedule": {"cron": "<5-field cron>", "label": "<e.g. Mondays 7:00 am>", "task": "<what the first step does each run>"}}],
 "volume": {"<agent key>": "<one sentence: exactly how much it does per run and for whom, e.g. Find 20 new wholesale buyers per run; Write a script for every product in Products>"}}
Rules:
- A pipeline is 2-4 agents where each one's output is the next one's input: research/find → produce for each item → review, check or plan. Most teams have 1-2 pipelines; an agent may be in only one.
- The cadence fits the goal (daily for sales and content, weekly for research and reviews; market days for markets).
- Volume is real work per run, sized to the goal: 10-30 items found, one finished piece for every item, a full review. Never "one idea".
- Agents research, write, plan, analyse and prepare. They never spend money, publish, post or send by themselves: they prepare it ready for one-click approval ("Prepare 3 ad sets ready to launch", not "Launch 3 ad sets").
- Only agent keys that exist. JSON only.`;

function safeJson(text) {
  try { return JSON.parse(String(text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { return null; }
}

/** Wire `agents` (the builder's cleaned agents, mutated in place) into pipelines. */
export async function wirePipelines(agents, collections, goalText) {
  if (agents.length < 2 || agents.some(a => a.then?.length)) return false;
  const team = agents.map(a => `- ${a.key}: ${a.name}, ${a.role}${a.writes?.length ? ` (writes ${a.writes.join(', ')})` : ''}${a.trigger?.schedule ? ` [already runs ${a.trigger.schedule.label}]` : ''}`).join('\n');
  const lists = Object.entries(collections).map(([k, c]) => `- ${k}: ${c.label} (${c.fields.slice(0, 8).join(', ')})`).join('\n');
  const r = await chat({ system: SYSTEM, messages: [{ role: 'user', content: `Goal: ${String(goalText).slice(0, 600)}\n\nTeam:\n${team}\n\nLists:\n${lists}` }], maxTokens: 2000, reasoning: 'low' }).catch(() => null);
  const p = safeJson(r?.text);
  if (!p) return false;
  const byKey = new Map(agents.map(a => [a.key, a]));
  const used = new Set();
  for (const pl of (Array.isArray(p.pipelines) ? p.pipelines : []).slice(0, 3)) {
    const steps = (pl.steps || []).filter(k => byKey.has(k) && !used.has(k)).slice(0, 4);
    if (steps.length < 2) continue;
    steps.forEach(k => used.add(k));
    for (let i = 0; i < steps.length - 1; i++) {
      const a = byKey.get(steps[i]), next = byKey.get(steps[i + 1]);
      a.then = [{ agent: next.key, ...(a.writes?.length ? { when: 'rows' } : {}), request: `Pick up from ${a.name}: do your part for every new item it produced` }];
    }
    const head = byKey.get(steps[0]);
    if (!head.trigger?.schedule && /^\S+(\s+\S+){4}$/.test(String(pl.schedule?.cron || '').trim())) {
      head.trigger = { ...head.trigger, schedule: { cron: pl.schedule.cron.trim(), label: String(pl.schedule.label || pl.schedule.cron).slice(0, 40), task: String(pl.schedule.task || '').slice(0, 300), on: true } };
    }
  }
  for (const [k, line] of Object.entries(p.volume || {})) {
    const a = byKey.get(k);
    if (a && String(line).trim()) a.instructions = `${a.instructions}\n\nEach run: ${String(line).trim().slice(0, 240)}`.slice(0, a.tier === 'expert' ? 6000 : 2400);
  }
  return used.size > 0;
}
