/**
 * One place to ask a model for a chat completion.
 *
 * Providers are tried in cost order and the first one that answers wins, so a
 * missing or rate-limited key degrades to the next rather than failing the
 * request. Extracted from routes/indy.js when workers needed the same cascade —
 * two copies of this drifting apart is exactly how one surface quietly ends up
 * on a different model than the other.
 *
 * Returns '' when no provider is configured or every one of them failed; the
 * caller decides whether that is a 503 or a fallback reply.
 */
import OpenAI from 'openai';
import { recordUsage } from '../billing/meter.js';

const OPENAI_COMPATIBLE = [
  { env: 'GROQ_API_KEY',     name: 'groq',     baseURL: 'https://api.groq.com/openai/v1',
    model: () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b' },
  // Gemini's OpenAI-compatible endpoint: the fallback when Groq is rate-limited or down.
  { env: 'GEMINI_API_KEY',   name: 'gemini',   baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: () => process.env.GEMINI_MODEL || 'gemini-2.5-flash' },
  { env: 'CEREBRAS_API_KEY', name: 'cerebras', baseURL: 'https://api.cerebras.ai/v1',
    model: () => 'llama-3.3-70b' },
  { env: 'TOGETHER_API_KEY', name: 'together', baseURL: 'https://api.together.xyz/v1',
    model: () => 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo' },
];

// Models that think before answering take `reasoning_effort`. Their thinking
// counts against max_tokens, so a long answer (an app spec) needs it low.
const REASONS = (model) => /gpt-oss|gemini-2\.5|o\d/.test(model);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const isRateLimit = (e) => e?.status === 429 || e?.status === 413 && /rate|tokens per minute|TPM/i.test(e.message || '');
// "Please try again in 7.4s" / Retry-After, capped so a request never hangs.
function waitFor(e) {
  const hinted = Number(e?.headers?.['retry-after']) || Number(/try again in ([\d.]+)s/i.exec(e?.message || '')?.[1]);
  return Math.min(Math.max(hinted || 8, 1), 20) * 1000;
}

// A provider whose DAILY allowance is used up ("tokens per day… try again in
// 25m30s") can't answer until it resets: waiting 20s and retrying only delays
// the fallback. It's skipped until the time it names (or an hour).
const exhausted = new Map();   // provider name → ms timestamp it can be tried again
const isDaily = (e) => e?.status === 429 && /per day|TPD|RPD|daily/i.test(e.message || '');
function dailyReset(e) {
  const m = /try again in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i.exec(e?.message || '');
  const ms = m ? ((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000 : 0;
  return Date.now() + (ms > 0 ? ms : 3600 * 1000);
}

export function hasProvider() {
  return OPENAI_COMPATIBLE.some(p => process.env[p.env]) || !!process.env.ANTHROPIC_API_KEY;
}

/**
 * Ask for a completion and say how it went: { text, finish, provider, error }.
 * finish is the provider's reason ('stop', or 'length' when the answer was
 * cut off by maxTokens). error is 'none' (no provider configured),
 * 'rate_limited' or 'failed' when no provider produced text.
 *
 * reasoning: 'low' | 'medium' | 'high', for models that think first.
 * small: a short task (sorting, matching, labelling): Groq's half-price model.
 *
 * The attempt that produced the answer is charged to the current user
 * (Backend/billing/meter.js); cut-off or failed attempts are not.
 */
export async function chat({ system, messages, maxTokens = 800, reasoning, small = false }) {
  let error = hasProvider() ? 'failed' : 'none';
  let lastCut = null;
  for (const p of OPENAI_COMPATIBLE) {
    if (!process.env[p.env]) continue;
    const model = small && p.name === 'groq' ? 'openai/gpt-oss-20b' : p.model();
    if ((exhausted.get(`${p.name}:${model}`) || 0) > Date.now()) { error = 'rate_limited'; continue; }
    const client = new OpenAI({ apiKey: process.env[p.env], baseURL: p.baseURL });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await client.chat.completions.create({
          model, max_tokens: maxTokens,
          ...(reasoning && REASONS(model) ? { reasoning_effort: reasoning } : {}),
          messages: [{ role: 'system', content: system }, ...messages],
        });
        const c = resp.choices[0];
        const text = c?.message?.content || '';
        if (text && c.finish_reason !== 'length') {
          recordUsage({ provider: p.name === 'groq' ? 'groq' : 'fallback', model, usage: resp.usage });
          return { text, finish: c.finish_reason || 'stop', provider: p.name };
        }
        // Cut off: keep it in case nothing better comes, but try the next provider.
        if (text) lastCut = { text, finish: 'length', provider: p.name };
        break;
      } catch (e) {
        console.warn(`[llm] ${p.name} error:`, e.message);
        // Bigger than the provider's per-request limit ("Request too large… Limit 8000,
        // Requested 8233"): waiting can't fix it, so the next provider gets it now.
        if (e?.status === 413 && /too large/i.test(e.message || '')) break;
        if (isDaily(e)) {
          exhausted.set(`${p.name}:${model}`, dailyReset(e));
          console.warn(`[llm] ${p.name} ${model} is out for the day; skipping it until ${new Date(exhausted.get(`${p.name}:${model}`)).toLocaleTimeString()}`);
          error = 'rate_limited';
          break;
        }
        if (isRateLimit(e)) {
          error = 'rate_limited';
          // One wait-and-retry on the same provider, then move on.
          if (attempt === 0) { await sleep(waitFor(e)); continue; }
        }
        break;
      }
    }
  }

  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      const msg = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: maxTokens,
        system,
        messages,
      });
      const text = msg.content[0]?.text || '';
      if (text) recordUsage({ provider: 'fallback', model: 'claude-haiku-4-5', usage: msg.usage });
      if (text) return { text, finish: msg.stop_reason === 'max_tokens' ? 'length' : 'stop', provider: 'anthropic' };
    } catch (e) {
      console.warn('[llm] anthropic error:', e.message);
      if (e?.status === 429) error = 'rate_limited';
    }
  }

  return lastCut || { text: '', finish: null, provider: null, error };
}

/** The text of a completion, or '' when every provider failed (see chat() for why). */
export async function completeChat(opts) {
  return (await chat(opts)).text;
}

/**
 * Pull the action block off a reply.
 *
 * Prefers a ```json / ```actions fence; falls back to a bare trailing JSON
 * array or object. Plain ``` fences are left alone — they are usually real
 * code the model is showing the user — and a bare blob only counts if every
 * entry has a string `type`, so JSON quoted mid-reply is never eaten.
 */
export function parseActions(reply) {
  const fence = reply.match(/```(?:actions|json)\n?([\s\S]*?)```/);
  if (fence) {
    const text = reply.replace(/```(?:actions|json)\n?[\s\S]*?```/, '').trim();
    const parsed = toActions(fence[1]);
    return parsed ? { text, actions: parsed } : { text, actions: [] };
  }

  // Unfenced fallback. Models drop the fence often enough that relying on it
  // means the action is silently lost AND the raw JSON is shown to the user as
  // if it were prose. Only a trailing block is considered, and only if it
  // parses to genuine action objects — so JSON the model is deliberately
  // showing mid-reply is left alone.
  const bare = reply.match(/(\[\s*\{[\s\S]*\}\s*\]|\{[\s\S]*\})\s*$/);
  if (bare) {
    const parsed = toActions(bare[1]);
    if (parsed) return { text: reply.slice(0, bare.index).trim(), actions: parsed };
  }

  return { text: reply.trim(), actions: [] };
}

/** Parse a JSON blob into action objects, or null if it isn't one. */
function toActions(raw) {
  try {
    const parsed = JSON.parse(String(raw).trim());
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const ok = list.length > 0 && list.every(a => a && typeof a.type === 'string');
    return ok ? list : null;
  } catch {
    return null;
  }
}
