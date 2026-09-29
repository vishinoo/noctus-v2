# Credits and pricing: design

Date: 2026-09-26 · Status: built (see "As built" at the end, which supersedes the Architecture section)

## Goal

Charge for Noctus 2 by what it actually costs to run. Users get as much control and usability as possible on the cheapest tiers, and Noctus never loses money on usage. Start at minimal profit; prices can rise later by changing one number.

## Decisions (agreed)

- **Metering:** credits are charged from the **real tokens** each AI call uses. Before each action the UI shows an **estimate** ("about 1 credit", "about 13 credits on Sonnet").
- **Tiers:** Free / Plus $6 / Pro $15 per month, plus credit top-ups on every tier (repriced 2026-09-28, see below).

## Unit

**1 credit = $0.002 of provider cost.** A typical agent run or app build on the default model costs about 1 credit.

Credits sell at about 1.5× cost (1.25× until the 2026-09-28 repricing):
- Plus: 2,000 credits for $6 ($0.003 each)
- Pro: 5,000 credits for $15
- Top-up: 1,600 credits for $5

The conversion rate (`CREDIT_USD`) and the per-model price table live in one config file, so repricing is a one-line change.

Ledger amounts are stored in **millicredits** (integers), so small calls (an Indy message is about 0.4 credits) are charged exactly, with no rounding drift.

## Measured costs (for reference)

Default model Groq `gpt-oss-120b` ($0.15 in / $0.60 out per million tokens). Fallback Gemini Flash (about $0.30 / $2.50).

| Action | Tokens | Groq cost | Credits |
|---|---|---|---|
| App build | ~3.2k → 2.4k | $0.002 | ~1 |
| Agent run, typical | ~5k → 1.5k | $0.0018 after the reasoning fix below | ~1 |
| Agent run, heavy | ~25k → 3k | $0.0056 | ~3 |
| Indy message | ~3k → 0.5k | $0.0008 | ~0.4 |
| Upload sort / match | ~1.5k → tiny | $0.0003 | ~0.15 |
| Premium run (Haiku / Sonnet / Opus 5.5 / Fable 5.1) | typical | $0.013 / $0.025 / $0.05 / $0.13 | ~6 / 13 / 25 / 65 |

**Fixed costs:** about $75 a month (Supabase Pro $25, Railway about $40, email and domain about $10), plus Stripe fees of 2.9% + 30¢ per payment.

**Break-even (after the 2026-09-28 repricing):** about 22 paying users (roughly 440 active users at 5% conversion), assuming:
- paid users use half their credits,
- free users average 30 credits,
- the paid mix is 80% Plus / 20% Pro.

## Repricing (2026-09-28)

At 1.25× cost, Plus kept only $0.55 (11%) when a user spent every credit, because Stripe's fixed 30¢ takes 9% of a $5 payment. And with heavy use, free users' credits outran what paid users brought in. The repricing:

- Free 100 → 75 credits.
- Plus $5 → $6 (still 2,000 credits).
- Pro 6,000 → 5,000 credits (still $15).
- Top-up $3 / 1,000 → $5 / 1,600.

That sells credits at 1.5× cost. Every plan now keeps a margin even at 100% use (Plus $1.53, Pro $4.27), and typical break-even falls from about 35 to about 22 paying users. Stripe lookup keys now include the amount (`noctus_plus_monthly_600`…), so the new prices are created automatically.

The biggest lever on how much users get for their money is where agent runs go. A deep run is about 2 credits on Groq, 7 on Gemini 2.5 Flash, and 11.6 on Gemini flash-latest. A paid Groq plan with a higher `GROQ_TPM` gives roughly 6× more work for the same credits, at the same margin.

## Tiers

| | Free | Plus $6 | Pro $15 |
|---|---|---|---|
| Credits a month | 75 | 2,000 | 5,000 |
| Models | Auto (Groq, Gemini fallback) | + Claude Haiku 4.5, Sonnet 5 | + Claude Opus 5.5, Fable 5.1 |
| Apps | 5 | 25 | Unlimited |
| Active automations (schedules, data triggers, upload triggers) | 3 | 25 | Unlimited |
| Knowledge files per app | 25 | 250 | 2,000 |
| Unused credits carry over | No | 1 month | 1 month |

**Free on every tier:**
- building apps and all widgets
- integrations, and auto-send email / Slack
- publishing, public profiles and following
- Indy
- the learning system

These cost almost nothing, and they're what keep users.

## Pricing rules

- **Real cost, fallback absorbed.** A call is priced by its model's per-token rates. Occasional backups (Cerebras, Together, OpenAI mini, and Gemini behind chat features when Groq is busy) are billed at the Groq rate: reliability is Noctus's problem, not the user's.
- **Gemini in agent runs is charged at its own price** (changed 2026-09-28). Deep agent runs that don't fit Groq's per-minute budget go to Gemini on purpose, at about 7–12 credits a run versus about 2 on Groq. Raising `GROQ_TPM` on a paid Groq plan keeps them on Groq.
- **Failed calls are free.** An error, a refusal, or an unusable build retry costs nothing. Only the attempt that produced the result is charged.
- **Check, then charge as you go.** An action starts only if the balance is at least half a credit; each AI call is charged as it completes. A run already underway can finish even if it takes the plan bucket slightly below zero; the next action is refused until there are credits again.
- **Automations never overdraw.** A scheduled or data-triggered run that can't be covered is skipped. The app shows "paused: out of credits", and the owner is told once, not on every run.
- **Free credits need activity.** Free credits renew monthly only for accounts active that month. New accounts get the first 100 at signup.
- **Abuse guard.** A limit on signups from the same IP or device fingerprint, so free credits can't be farmed.

## Architecture

**New:**
- `Backend/billing/credits.js`:
  - price table and `CREDIT_USD`
  - `costOf({ provider, model, inputTokens, outputTokens, cachedTokens })` → millicredits
  - `estimate(action, ctx)` → millicredits
- `Backend/billing/ledger.js`, over a `credit_ledger` table:
  - operations: `balance(uid)`, `hold(uid, mc, ref)`, `settle(holdId, mc)`, `release(holdId)`, `grant(uid, mc, reason)`
  - one row per movement; the balance is the sum
  - Supabase in production, JSON file in dev
- `Backend/billing/plans.js`: the Free / Plus / Pro definitions and their limits (apps, automations, knowledge files, models), read by the gates.
- Migration `db/migrations/2026-09-26_credits.sql`: `credit_ledger` (uid, delta_mc, kind: grant | hold | settle | release | topup, ref, meta jsonb, created_at) and `credit_holds`.

**Metering hooks (one place each):**
- `lib/llm.js` `chat()` already returns the provider. It will also return token usage from the provider's `usage` field. `completeChat` is unchanged.
- `engine/integrations.js` `runAiNode` returns usage the same way.
- An async-local metering context wraps each user-facing entry point: agent run, build, Indy, upload, dashboard/agent edit. Every AI call inside the request adds to that context's meter, so nested calls are counted without threading a parameter through every function.

**Gates:**
- **Model choice:** Settings only offers the models your tier allows.
- **Counts:** creating an app or an automation checks the plan limits and returns a clear message with an Upgrade link.
- **Balance:** checked by `hold`.

**Stripe:**
- Reuse `routes/billing.js` checkout and webhook with the new plans (Plus, Pro) and a one-off Checkout for top-ups.
- The webhook grants credits (`grant`) on `invoice.paid` and `checkout.session.completed`.

**UI:**
- Credit balance in the sidebar footer.
- "About N credits" next to Run / Build / premium model choices.
- Settings → Billing shows plan, balance, this month's usage by app and by action, top-up buttons, and the upgrade path.

## Cost optimizations shipped with this

1. Agent runs use `reasoning_effort: 'low'`. Today they pay for 1–2k hidden reasoning tokens a run, so this saves about 40%.
2. Short tasks (sorting, matching, labelling) use `gpt-oss-20b`, at half the price.
3. Stable system prompts first, variable content last, so Groq's prompt cache (half-price input) applies.
4. Production Groq on the pay-as-you-go plan (the free plan's daily limit was hit on 2026-09-25).
5. Later, not in this spec: batch pricing for overnight scheduled runs (50% off).

## Testing

- Unit-level scripts for:
  - `costOf` on known token counts per model
  - hold → settle / release arithmetic
  - no double-charge on retries
  - fallback charged at the Groq rate
- End-to-end on the dev server:
  - a run lowers the balance by the settled amount
  - a run with too few credits is blocked with a clear message
  - an automation out of credits is skipped and flagged once
  - a Stripe test-mode checkout grants credits via the webhook

## Out of scope

- Team or shared credit pools.
- Annual plans.
- Per-app credit limits.
- Moving existing users of the old $29 / $79 / $199 plans: none exist on Noctus 2 yet.

## As built (2026-09-28)

This supersedes the Architecture section above.

- **`Backend/billing/config.js`:** `CREDIT_USD`, model prices (Groq, Claude, Gemini), plans and their limits, the top-up, and estimates.
- **`Backend/billing/ledger.js`:**
  - `credit_accounts` (plan and Stripe ids) and `credit_ledger` (millicredits, `plan` or `topup` bucket, idempotent `ref`).
  - Operations: `balance`, `grant`, `spend` (plan credits first), `renew` (Free resets; paid plans keep one month), `ensureMonthly` (Free, on first use each month), `usageThisMonth`.
  - There are no holds.
- **`Backend/billing/meter.js`:**
  - `withMeter` uses AsyncLocalStorage.
  - `recordUsage` is called from `lib/llm.js` `chat()`, and from `engine/integrations.js` `callOpenAICompat` and its Anthropic calls.
  - `costOf` converts tokens to millicredits.
- **`Backend/billing/gate.js`:**
  - `creditGate` middleware on `/api/apps`: meters every request; returns 402 for AI actions when out of credits and 403 for plan limits (new apps, enabling automations, files per app).
  - `creditAllowance`: called by the agent runner's `checkAllowance` for every run.
  - `modelFor`: a premium model the plan doesn't include runs on Auto.
  - `accountState`: the data behind the Billing page.
- **`Backend/billing/payments.js`:**
  - Stripe Checkout (Plus and Pro subscriptions, top-ups), in-place plan changes, the customer portal, and `handleStripeEvent`, called first by `routes/stripe.js`.
  - Prices are found or created by lookup key: `noctus_plus_monthly`, `noctus_pro_monthly`, `noctus_credits_1000`.
- **`Backend/routes/credits.js`:** `GET /`, `POST /subscribe`, `POST /topup`, `POST /portal` under `/api/credits`.
- **Scheduler:** scheduled runs are metered to the owner and skipped, logged once a day, when out of credits.
- **Frontend:**
  - Settings → Billing (`BillingPanel.jsx`).
  - Sidebar credit bar: text colour; red below 10%; Add credits and Upgrade when empty.
  - Build page cost note, and "See plans" on credit or limit errors.
- **Not built yet:**
  - the signup abuse guard
  - greying out models the plan doesn't allow in the node editor's model picker (the server already runs them on Auto)
