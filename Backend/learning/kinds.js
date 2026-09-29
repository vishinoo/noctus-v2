/**
 * What kind of app an instance is: "fitness", "study", "finance"… Learning
 * pools evidence per kind, so the list is short and fixed. "Marathon
 * trainer", "gym log" and "running coach" must land in one bucket or no
 * bucket ever gets enough apps to learn from.
 *
 * kindOf() is synchronous (keywords over the app's name, tagline, prompt and
 * collections) so the dashboard cleaner can use it at build time. When the
 * keywords can't tell, classifyKind() asks the model once and the answer is
 * stored on the instance as `appKind`.
 */
import { completeChat } from '../lib/llm.js';

export const KINDS = {
  fitness:      /\b(run|runs|running|marathon|gym|workout|training|train|lift|lifting|strength|cardio|cycling|swim|athlet\w*|sport\w*|fitness|exercise|pace|reps|yoga|climb\w*|hike|steps)\b/,
  health:       /\b(sleep|diet|meal|nutrition|calorie\w*|weight|habit\w*|medic\w*|symptom\w*|mood|therapy|meditat\w*|water|health|wellness|period|cycle)\b/,
  study:        /\b(stud\w*|course\w*|class\w*|lecture\w*|exam\w*|homework|assignment\w*|syllabus|semester|quiz\w*|school|university|college|grade\w*|revision)\b/,
  finance:      /\b(stock\w*|portfolio|ticker\w*|invest\w*|budget\w*|expense\w*|spending|finance\w*|financial|earnings|dividend\w*|crypto|tax\w*|savings|bank\w*|valuation)\b/,
  career:       /\b(job\w*|resume|cv|interview\w*|application\w*|recruit\w*|hiring|career|offer\w*|linkedin)\b/,
  research:     /\b(research|paper\w*|literature|citation\w*|thesis|journal\w*|study design|sources|academic)\b/,
  startup:      /\b(startup|founder\w*|investor\w*|fundrais\w*|pitch|mrr|arr|churn|runway|saas|customers?|pipeline|deal\w*|sales|crm|leads?)\b/,
  business:     /\b(client\w*|invoice\w*|inventory|restaurant|shop|store|orders?|supplier\w*|landscap\w*|contractor|freelanc\w*|agency|bookings?|appointments?)\b/,
  productivity: /\b(task\w*|todo|to-do|inbox|email\w*|calendar|meeting\w*|notes?|project\w*|plan\w*|schedule\w*|goal\w*|routine)\b/,
  home:         /\b(home|house|garden\w*|chores?|recipe\w*|cook\w*|grocer\w*|pet\w*|family|kids?|travel|trip\w*|wedding|moving)\b/,
  creative:     /\b(writ\w*|novel|blog\w*|content|youtube|video\w*|podcast\w*|music|design\w*|art|photo\w*|social media|posts?)\b/,
  code:         /\b(code|repo\w*|pull request\w*|prs?|bug\w*|deploy\w*|engineer\w*|github|api)\b/,
};
export const KIND_LIST = [...Object.keys(KINDS), 'other'];

// Built-in apps already say what they are.
const BY_CATEGORY = { study: 'study', finance: 'finance', research: 'research', startup: 'startup', career: 'career', code: 'code', productivity: 'productivity' };

function textOf(inst) {
  const cols = Object.values(inst.collections || {}).map(c => `${c.label} ${(c.fields || []).join(' ')}`).join(' ');
  return `${inst.name || ''} ${inst.tagline || ''} ${inst.prompt || ''} ${cols}`.toLowerCase().replace(/_/g, ' ');
}

/** The instance's kind from its stored label, its category, or keywords. */
export function kindOf(inst) {
  if (!inst) return 'other';
  if (KIND_LIST.includes(inst.appKind)) return inst.appKind;
  const cat = BY_CATEGORY[String(inst.category || '').toLowerCase()];
  if (cat) return cat;
  const t = textOf(inst);
  // Most keyword hits wins; ties go to the kind listed first (more specific kinds lead the list).
  let best = 'other', bestHits = 0;
  for (const [kind, re] of Object.entries(KINDS)) {
    const hits = (t.match(new RegExp(re.source, 'g')) || []).length;
    if (hits > bestHits) { best = kind; bestHits = hits; }
  }
  return best;
}

/** Like kindOf, but asks the model once when the keywords found nothing. */
export async function classifyKind(inst) {
  const guess = kindOf(inst);
  if (guess !== 'other' || KIND_LIST.includes(inst.appKind)) return guess;
  const reply = await completeChat({
    system: `You label what kind of personal app something is. Reply with exactly one word from: ${KIND_LIST.join(', ')}.`,
    messages: [{ role: 'user', content: textOf(inst).slice(0, 1500) }],
    maxTokens: 200, small: true,
  }).catch(() => '');
  const said = String(reply).toLowerCase();
  return KIND_LIST.find(k => new RegExp(`\\b${k}\\b`).test(said)) || 'other';
}
