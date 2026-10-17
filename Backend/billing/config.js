/**
 * Pricing, in one place (spec: docs/superpowers/specs/2026-09-26-credits-pricing-design.md).
 *
 * Credits are charged from the real tokens each AI call uses:
 *   cost in USD = tokens × the model's price per million
 *   credits     = cost ÷ CREDIT_USD
 * To reprice, change CREDIT_USD or a plan's price/credits. Nothing else.
 *
 * Amounts in the ledger are millicredits (1 credit = 1000 mc), so a 0.4-credit
 * Indy message is charged exactly.
 */

// What one credit is worth in provider cost. Credits are sold at about 1.5× this, so every
// plan stays profitable even when a user spends every credit (after Stripe's 2.9% + 30¢).
export const CREDIT_USD = 0.002;
export const MC = 1000; // millicredits per credit

// USD per million tokens: [input, output, cached input].
export const MODEL_PRICES = {
  'groq:openai/gpt-oss-120b': [0.15, 0.60, 0.075],
  'groq:openai/gpt-oss-20b':  [0.075, 0.30, 0.0375],
  'claude-haiku-4-5':         [1, 5, 0.1],
  'claude-haiku-4-5-20251001':[1, 5, 0.1],
  'claude-sonnet-5':          [2, 10, 0.2],
  'claude-sonnet-4-6':        [3, 15, 0.3],
  'claude-opus-5-5':          [4, 20, 0.2],
  'claude-opus-5':            [5, 25, 0.5],
  'claude-opus-4-8':          [5, 25, 0.5],
  'claude-fable-5-1':         [10, 50, 0.25],
  'claude-fable-5':           [10, 50, 1],
};
// Gemini serves deep agent runs that don't fit Groq's per-minute budget, on
// purpose, so it's charged at its own price. 'Latest' Flash models are priced
// conservatively (the alias moves to newer, dearer models).
export const GEMINI_PRICES = {
  'gemini:gemini-2.5-flash': [0.30, 2.50, 0.075],
  'gemini:gemini-2.5-flash-lite': [0.10, 0.40, 0.025],
  // Expert agents (data/apps/workflows.js tier 'expert'). 'Latest' Pro moves to newer models: priced high.
  'gemini:gemini-pro-latest': [2.5, 15, 0.6],
};
export const GEMINI_DEFAULT = [0.75, 3.75, 0.19];
// Occasional backups (Cerebras, Together, OpenAI mini, and Gemini behind the chat
// features when Groq is busy) are billed at the default rate: reliability is ours.
export const DEFAULT_PRICE = MODEL_PRICES['groq:openai/gpt-oss-120b'];

// Premium models by the tier that unlocks them. Anything not listed is "Auto".
export const MODEL_TIER = {
  'claude-haiku-4-5': 'plus', 'claude-haiku-4-5-20251001': 'plus', 'claude-sonnet-5': 'plus', 'claude-sonnet-4-6': 'plus',
  'gemini-pro': 'plus',   // expert agents run on Gemini Pro from Plus up
  'claude-opus-5-5': 'pro', 'claude-opus-5': 'pro', 'claude-opus-4-8': 'pro', 'claude-fable-5-1': 'pro', 'claude-fable-5': 'pro',
};

const TIER_RANK = { free: 0, plus: 1, pro: 2 };
export const tierAllows = (plan, needed) => (TIER_RANK[plan] ?? 0) >= (TIER_RANK[needed] ?? 0);

/**
 * The plans. `credits` renew each billing month; `rollover` is how many months
 * of unused plan credits carry over. Top-up credits never expire.
 */
export const PLANS = {
  free: {
    id: 'free', name: 'Free', price: 0, credits: 75, rollover: 0,
    limits: { apps: 5, automations: 3, filesPerApp: 25 },
    blurb: 'Build and run your first apps.',
  },
  plus: {
    id: 'plus', name: 'Plus', price: 6, credits: 2000, rollover: 1,
    limits: { apps: 25, automations: 25, filesPerApp: 250 },
    blurb: 'For people who run their week on Noctus.',
  },
  pro: {
    id: 'pro', name: 'Pro', price: 15, credits: 5000, rollover: 1,
    limits: { apps: Infinity, automations: Infinity, filesPerApp: 2000 },
    blurb: 'Heavy automation and the most capable models.',
  },
};

// $5 rather than $3: Stripe's fixed 30¢ took most of a $3 top-up's margin.
export const TOPUP = { credits: 1600, price: 5 };

// Estimates for the UI ("about N credits"), in credits, from measured runs
// (Groq runs at medium reasoning: 0.2–1.25, typically ~1.2).
export const ESTIMATES = { build: 1.5, run: 1.2, heavyRun: 4, indy: 0.4, upload: 0.2, edit: 1.2 };
// A run on a premium model, in credits (typical: ~5k in, ~1.5k out).
export const typicalRun = (model) => {
  const [i, o] = MODEL_PRICES[model] || DEFAULT_PRICE;
  return Math.round(((5000 * i + 1500 * o) / 1e6 / CREDIT_USD) * 10) / 10;
};
// The least balance that lets an action start (half a credit): enough for any
// ordinary call, so nobody is blocked by rounding.
export const MIN_TO_START_MC = 500;
