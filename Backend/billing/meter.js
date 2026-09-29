/**
 * The meter: who pays for an AI call, and how much.
 *
 * A meter is opened around each user action (a request to /api/apps, a
 * scheduled run) with AsyncLocalStorage, so every AI call made anywhere inside
 * it, however deep, is charged to the right person without passing anything
 * through the call chain. Call sites report what the provider said it used:
 *
 *   recordUsage({ provider: 'groq', model: 'openai/gpt-oss-120b', usage })
 *
 * `usage` is the provider's usage object (OpenAI-style prompt/completion
 * tokens, or Anthropic's input/output tokens). Calls outside any meter
 * (admin tools, the learning job) aren't charged.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { MODEL_PRICES, DEFAULT_PRICE, GEMINI_PRICES, GEMINI_DEFAULT, CREDIT_USD, MC } from './config.js';
import { spend } from './ledger.js';

const als = new AsyncLocalStorage();

/** Run `fn` with a meter open. `ctx`: { uid | uidOf(), action, app }. */
export function withMeter(ctx, fn) {
  return als.run({ ...ctx, pending: 0, calls: [], timer: null }, fn);
}
export const currentMeter = () => als.getStore() || null;

const uidOf = (m) => (typeof m.uidOf === 'function' ? m.uidOf() : m.uid) || null;
/** Whose action is running right now (null outside a meter). */
export const meterUid = () => { const m = currentMeter(); return m ? uidOf(m) : null; };

/** Tokens → millicredits. Fallback providers are priced at the default rate. */
export function costOf({ provider, model, usage }) {
  const key = provider === 'groq' ? `groq:${model}` : provider === 'anthropic' ? model : null;
  const [inP, outP, cachedP] = provider === 'gemini' ? (GEMINI_PRICES[`gemini:${model}`] || GEMINI_DEFAULT)
    : (key && MODEL_PRICES[key]) || DEFAULT_PRICE;
  const input = Number(usage?.prompt_tokens ?? usage?.input_tokens ?? 0);
  const output = Number(usage?.completion_tokens ?? usage?.output_tokens ?? 0);
  const cached = Number(usage?.prompt_tokens_details?.cached_tokens ?? usage?.cache_read_input_tokens ?? 0);
  const usd = ((Math.max(0, input - cached) * inP) + (cached * cachedP) + (output * outP)) / 1e6;
  return Math.max(1, Math.round((usd / CREDIT_USD) * MC)); // at least 1 mc, so every call registers
}

/** Charge the open meter for one AI call. Safe to call with no meter or no usage. */
export function recordUsage({ provider, model, usage }) {
  const m = currentMeter();
  if (!m || !usage) return 0;
  const mc = costOf({ provider, model, usage });
  m.pending += mc;
  m.calls.push({ provider, model, mc });
  // Calls in one action are written together, shortly after the last one.
  clearTimeout(m.timer);
  m.timer = setTimeout(() => flush(m), 1500);
  m.timer.unref?.();
  return mc;
}

/** Write what the meter has collected to the ledger. */
export async function flush(m = currentMeter()) {
  if (!m || !m.pending) return;
  const uid = uidOf(m);
  if (!uid) return;
  const mc = m.pending, calls = m.calls.splice(0);
  m.pending = 0;
  clearTimeout(m.timer);
  const models = [...new Set(calls.map(c => c.model))].slice(0, 4);
  await spend(uid, mc, { action: m.action || 'other', app: m.app || null, calls: calls.length, models })
    .catch(e => console.warn('[credits] spend failed:', e.message));
}
