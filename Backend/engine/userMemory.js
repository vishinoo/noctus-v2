/**
 * What Noctus knows about the person, across every app: their name, what they
 * study or do, where, what they're aiming for, their experience and skills,
 * how they like to work. One memory per user, read by every agent run (so a
 * cold email sounds like them and cites their real background) and built up
 * as they go:
 *
 *   rememberFrom(uid, text, source)  facts pulled from what they tell Indy or
 *                                    the ask box, and from a resume or bio
 *                                    they upload (one quick AI pass)
 *   setFact / deleteFact             the Memory section of Settings, and the
 *                                    "Tell Noctus about you" form
 *   aboutUser(uid)                   the facts as one block for an agent
 *   needsAboutYou(uid, agent)        what's missing before an agent that
 *                                    writes as the user (outreach, cover
 *                                    letters, applications) may run
 *
 * Stored in the existing agent_memory table under "user:<uid>" (no
 * migration); the local dev user keeps it in a JSON file.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import { chat } from '../lib/llm.js';
import { supabase } from '../lib/supabase.js';
import { writeMemory, listMemory } from '../data/memory.js';

const DEV_UID = 'dev-user-123';
const FILE = join(dirname(fileURLToPath(import.meta.url)), '../data/user-memory-dev.json');
const useFs = (uid) => !supabase() || uid === DEV_UID;
const MAX = 60;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// ── storage ───────────────────────────────────────────────────────────────────

function fsAll() { try { return existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}; } catch { return {}; } }

export async function getFacts(uid) {
  if (!uid) return [];
  if (useFs(uid)) return fsAll()[uid] || [];
  const rows = await listMemory(`user:${uid}`).catch(() => []);
  const v = rows.find(r => r.key === 'facts')?.value;
  return Array.isArray(v) ? v : [];
}

async function saveFacts(uid, facts) {
  const list = facts.slice(-MAX);
  if (useFs(uid)) { const all = fsAll(); all[uid] = list; writeFileSync(FILE, JSON.stringify(all, null, 2)); return list; }
  await writeMemory(`user:${uid}`, 'facts', list);
  return list;
}

/** Add or update facts by label ("School" replaces the old School). */
export async function mergeFacts(uid, facts, source = 'you') {
  const now = new Date().toISOString();
  const list = await getFacts(uid);
  for (const f of facts) {
    const label = clip(f.label, 40), value = clip(f.value, 400);
    if (!label || !value) continue;
    const hit = list.find(x => norm(x.label) === norm(label));
    if (hit) Object.assign(hit, { value, source, at: now });
    else list.push({ id: uuidv4().slice(0, 8), label, value, source, at: now });
  }
  return saveFacts(uid, list);
}

export async function deleteFact(uid, id) {
  return saveFacts(uid, (await getFacts(uid)).filter(f => f.id !== id));
}

// ── learning from what they say and upload ────────────────────────────────────

const EXTRACT = `You keep a short memory of a person for the AI assistant that works for them. From what they wrote (or their resume), pull out durable facts about THEM that would help write as them and plan for them: name, school, program, year, graduation date, current role or company, location, what they're aiming for (roles, industries, goals), experience and projects (one line each), skills, achievements, how they like to work, constraints (hours, budget). Return ONE JSON object: {"facts": [{"label": "<2-4 words, e.g. School, Target roles, Experience: RBC internship>", "value": "<the fact, ≤ 25 words>"}]}. Only facts they state about themselves; nothing about other people, nothing temporary ("tired today"), nothing already in "Known". Usually empty for a plain request. JSON only.`;

/** Learn what's worth remembering from something they wrote. Never throws; returns how many facts changed. */
export async function rememberFrom(uid, text, source = 'you') {
  const t = String(text || '').trim();
  // A plain command ("draft the emails") rarely says anything about them: skip the call.
  if (!uid || t.length < 25 || (source !== 'resume' && !/\b(i|i'm|im|my|me|i've|ive)\b/i.test(t))) return 0;
  try {
    const known = (await getFacts(uid)).map(f => `${f.label}: ${f.value}`).join('\n');
    const r = await chat({ system: EXTRACT, messages: [{ role: 'user', content: `Known:\n${known || '(nothing yet)'}\n\n${source === 'resume' ? 'Their resume' : 'What they wrote'}:\n${t.slice(0, source === 'resume' ? 9000 : 2000)}` }], maxTokens: 1500, reasoning: 'low', small: true });
    const facts = JSON.parse(String(r.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null')?.facts;
    if (!Array.isArray(facts) || !facts.length) return 0;
    await mergeFacts(uid, facts.slice(0, 15), source);
    return facts.length;
  } catch { return 0; }
}

// ── for agents ────────────────────────────────────────────────────────────────

/** The facts as one block an agent reads ("About the user"), or ''. */
export async function aboutUser(uid) {
  const facts = await getFacts(uid).catch(() => []);
  return facts.length ? facts.map(f => `${f.label}: ${f.value}`).join('\n') : '';
}

// Agents that write as the user, to people: they need to know who's writing.
const WRITES_AS_USER = /\b(cold|outreach|network|introduc|cover letter|application|apply|pitch|follow[- ]?up|reach out|linkedin message|recruiter|email (to|the)|draft(s|ing)? (an? )?(email|message|note))/i;

export const BASICS = [
  { label: 'Name', ask: 'Your name', test: /^(name|full name|your name)$/i },
  { label: 'Background', ask: 'What you study or do (school, program, year, or job)', test: /school|program|university|college|major|degree|education|stud(y|ies)|role|job|company|work|experience|background|year/i },
  { label: 'Looking for', ask: 'What you’re looking for', test: /target|looking|goal|aim|seeking|interest|career|want/i },
];

/** The basics still missing before `agent` may write on the user's behalf ([] when fine or not needed). */
export async function needsAboutYou(uid, agent) {
  // Only agents that write messages as them (email output, or a writer/drafter by name or role):
  // a research agent that mentions outreach in its brief doesn't need to know who they are.
  const writes = (agent.formats || []).includes('email') || /\b(writ(e|er|es|ing)|draft(s|er|ing)?|cover letter|pitch(es)?)\b/i.test(`${agent.name} ${agent.role}`);
  if (!writes || !WRITES_AS_USER.test(`${agent.name} ${agent.role} ${agent.brief || ''} ${(agent.formats || []).join(' ')} email`)) return [];
  const facts = await getFacts(uid).catch(() => []);
  return BASICS.filter(b => !facts.some(f => b.test.test(f.label))).map(({ label, ask }) => ({ label, ask }));
}
