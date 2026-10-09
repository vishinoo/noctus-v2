/**
 * The goal compiler: what someone says they want ("land a finance internship",
 * "run my restaurant's inventory", "be in the best shape of my life by the
 * 18th") compiled into the mission the whole system is built and run against.
 *
 *   outcome / deadline   the result, and when (null for an ongoing problem)
 *   objective            one measurable sentence
 *   metrics              2-4 numbers that say whether it's working, with targets
 *   constraints          time, money, rules it must respect
 *   milestones           the path: 3-7 ordered checkpoints, each with "done when"
 *   resources            what they have, what's still needed
 *   risks                what could sink it, and the counter-move
 *   jobs / lists / inputs  the system that pursues it (the builder designs from these)
 *
 * The builder compiles before designing (engine/appBuilder.js), the goal loop
 * reviews against it (engine/goalLoop.js), and the mission panel shows it as
 * the path to the goal. Apps built before it existed are compiled on their
 * first review, from their description.
 */
import { chat } from '../lib/llm.js';

const SYSTEM = `You compile what someone wants into the mission a world-class team would run to get it done. It might be a goal with a date ("internship by summer", "tournament on the 18th") or an ongoing problem ("my stock keeps running out", "I can't keep up with my clients"). Return ONE JSON object:
{"outcome": "<the result they want, one line, in their terms>",
 "deadline": "YYYY-MM-DD" | null,
 "objective": "<one measurable sentence: what success is, by when>",
 "metrics": [{"key": "<snake_case>", "label": "<e.g. Applications sent>", "target": <number>, "unit": "<e.g. apps, %, $, kg, min/week>", "direction": "up" | "down", "how": "<how it's measured from what they log or the system records>"}],
 "constraints": ["<time, money, rules, e.g. 10 hours a week alongside classes>"],
 "milestones": [{"id": "m1", "title": "<checkpoint, e.g. Target list of 40 firms>", "by": "YYYY-MM-DD" | null, "done_when": "<observable, e.g. 40 firms with a contact each in the Firms list>", "stage": "research" | "plan" | "execute" | "build" | "monitor"}],
 "resources": {"have": ["<what they already have>"], "need": ["<what the system must find or make>"]},
 "risks": [{"risk": "<what could sink it>", "counter": "<what the system does about it>"}],
 "jobs": [{"job": "<what gets done, concrete>", "stage": "research" | "plan" | "execute" | "build" | "monitor", "produces": "<the finished result: rows in a list, emails in a batch, a page, a plan on the calendar, a memo>", "when": "once" | "on request" | "daily" | "weekly" | "<when something happens>"}],
 "lists": ["<the data the system keeps, with its key fields, e.g. Workouts (date, type, minutes, effort)>"],
 "inputs": ["<what they can upload or connect, e.g. Strava export, syllabus PDF, Shopify>"]}
Rules:
- The outcome is the person's real-world result, never building or setting up the app itself: no "design the schema", "build the tracker", "launch the app", "test the workflow" milestones or metrics. For a tool ("a tracker where I can…"), the outcome is what they use it for (an internship offer), the metrics are their activity and results in it (listings tracked, emails sent, replies, offers), and the milestones are steps in their own work (first 10 listings with contacts, first outreach wave sent, first interview).
- "deadline": only a date they gave or one that's certain (an exam date they named); otherwise null. Never invent one.
- Size: a request for a tool ("a tracker where I can…") gets 2-3 milestones and 3-6 jobs; only an ambitious outcome gets the full range. Short words everywhere: titles ≤ 6 words, done_when ≤ 12 words.
- 2-4 metrics that decide it, measurable from data the system keeps (count rows, sum a field, a logged test result). Leading ones (applications sent, sessions done) and the result (offers, vertical jump). Targets realistic for the deadline.
- 3-7 milestones in order, spread to the deadline (dates from today; none past it). Each "done_when" is something the system can see in its lists or results. An ongoing problem's milestones are the system getting under control (baseline measured, first automation live, a week with no stockouts).
- 6-14 jobs: everything the objective needs, what they asked for and what an expert would add (nutrition for fitness, follow-ups for outreach, a landing page for a new business). Each is something an AI app can do with web search, uploads, lists, emails, the calendar and pages it builds. Always include the monitor job that compares reality with the plan and re-plans, and the daily "what to do today".
- Constraints and resources only from what they said or what's certainly true; never invent their budget or schedule.
- Dates are real, from today. JSON only.`;

const s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const STAGES = ['research', 'plan', 'execute', 'build', 'monitor'];
// Setting up the app itself is never part of the mission (the app already exists when it runs).
const SETUP = /\b(schema|ui mock ?up|wireframe|(design|build|create|set ?up|configure|launch|test) (the |a |your )?(tracker|app|system|dashboard|workflow|database|template)|define (the )?(tracker|fields|columns))\b/i;

function safeJson(text) {
  try { return JSON.parse(String(text || '').match(/\{[\s\S]*\}/)?.[0] || 'null'); } catch { return null; }
}

/** Keep only what's well-formed. Returns null when there's no usable mission. */
export function cleanMission(m, today) {
  if (!m || typeof m !== 'object' || !s(m.outcome, 200)) return null;
  const deadline = ISO.test(m.deadline || '') && m.deadline >= today ? m.deadline : null;
  const date = (d) => (ISO.test(d || '') && d >= today && (!deadline || d <= deadline) ? d : null);
  return {
    outcome: s(m.outcome, 200), deadline, objective: s(m.objective, 240),
    metrics: (Array.isArray(m.metrics) ? m.metrics : []).slice(0, 4).filter(x => x?.label && Number.isFinite(Number(x.target)) && Number(x.target) > 0 && !SETUP.test(x.label))
      .map((x, i) => ({ key: s(x.key, 40).toLowerCase().replace(/[^a-z0-9_]/g, '_') || `metric_${i + 1}`, label: s(x.label, 50), target: Number(x.target), unit: s(x.unit, 16), direction: x.direction === 'down' ? 'down' : 'up', how: s(x.how, 160) })),
    constraints: (Array.isArray(m.constraints) ? m.constraints : []).slice(0, 5).map(x => s(x, 140)).filter(Boolean),
    milestones: (Array.isArray(m.milestones) ? m.milestones : []).filter(x => x?.title && !SETUP.test(x.title)).slice(0, 7)
      .map((x, i) => ({ id: `m${i + 1}`, title: s(x.title, 80), by: date(x.by), done_when: s(x.done_when, 180), stage: STAGES.includes(x.stage) ? x.stage : 'execute' })),
    resources: { have: (m.resources?.have || []).slice(0, 6).map(x => s(x, 100)).filter(Boolean), need: (m.resources?.need || []).slice(0, 6).map(x => s(x, 100)).filter(Boolean) },
    risks: (Array.isArray(m.risks) ? m.risks : []).slice(0, 4).filter(x => x?.risk).map(x => ({ risk: s(x.risk, 140), counter: s(x.counter, 160) })),
    jobs: (Array.isArray(m.jobs) ? m.jobs : []).slice(0, 14).map(j => ({ job: s(j?.job, 140), stage: s(j?.stage, 12), produces: s(j?.produces, 140), when: s(j?.when, 40) })).filter(j => j.job),
    lists: (Array.isArray(m.lists) ? m.lists : []).slice(0, 6).map(x => s(x, 140)),
    inputs: (Array.isArray(m.inputs) ? m.inputs : []).slice(0, 6).map(x => s(x, 80)),
  };
}

/**
 * Compile `text` (what they want, or an app's description) into a mission.
 * `context` adds what an existing app already has (its lists, agents, goal).
 * Returns null if it can't be worked out.
 */
export async function compileGoal(text, { today = new Date().toLocaleDateString('en-CA'), context = '' } = {}) {
  const r = await chat({
    system: SYSTEM,
    messages: [{ role: 'user', content: `Today is ${today}.\n\n${String(text).slice(0, 3000)}${context ? `\n\nWhat the system already has (compile the mission it serves; keep the milestones achievable with it):\n${context}` : ''}` }],
    maxTokens: 5000, reasoning: 'low',
  }).catch(() => null);
  const m = cleanMission(safeJson(r?.text), today);
  return m && { ...m, compiledAt: new Date().toISOString() };
}

/** The goal the dashboard counts down to, from a mission: { title, date?, measure? }. */
export function goalFromMission(m) {
  if (!m) return null;
  const first = m.metrics[0];
  return {
    title: s(m.outcome, 80),
    ...(m.deadline ? { date: m.deadline } : {}),
    ...(first ? { measure: s(`${first.label}: ${first.direction === 'down' ? '≤' : '≥'} ${first.target}${first.unit ? ` ${first.unit}` : ''}`, 120) } : {}),
  };
}
