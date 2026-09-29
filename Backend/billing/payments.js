/**
 * Paying for Noctus 2: Stripe Checkout for Plus and Pro, one-off credit
 * top-ups, plan changes, the customer portal, and the webhook events that
 * turn payments into credits.
 *
 * Prices are found by Stripe lookup key, which includes the amount
 * (noctus_plus_monthly_600, noctus_pro_monthly_1500, noctus_credits_1600_500),
 * and created on first use if they don't exist yet, so no price ids need
 * configuring and a price change never keeps charging the old amount. Set STRIPE_PRICE_PLUS / STRIPE_PRICE_PRO /
 * STRIPE_PRICE_TOPUP to use prices you made in the dashboard instead.
 *
 * Credits are only ever granted from Stripe's word (a paid invoice, a paid
 * checkout), each once: grants are keyed by the invoice or session id.
 */
import Stripe from 'stripe';
import { PLANS, TOPUP, MC } from './config.js';
import { getAccount, putAccount, accountByCustomer, renew, grant } from './ledger.js';

export function getStripe() {
  return process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
}
const notConfigured = () => Object.assign(new Error('Payments aren’t set up on this server yet.'), { status: 503, expose: true });

const PRICES = {
  // The amount is part of each lookup key: Stripe prices can't be edited, so a new price
  // (a new key) is created when ours changes, instead of silently charging the old one.
  plus:  { env: 'STRIPE_PRICE_PLUS',  lookup: `noctus_plus_monthly_${PLANS.plus.price * 100}`,  name: 'Noctus Plus',  cents: PLANS.plus.price * 100, recurring: true },
  pro:   { env: 'STRIPE_PRICE_PRO',   lookup: `noctus_pro_monthly_${PLANS.pro.price * 100}`,   name: 'Noctus Pro',   cents: PLANS.pro.price * 100, recurring: true },
  topup: { env: 'STRIPE_PRICE_TOPUP', lookup: `noctus_credits_${TOPUP.credits}_${TOPUP.price * 100}`, name: `${TOPUP.credits.toLocaleString()} Noctus credits`, cents: TOPUP.price * 100, recurring: false },
};

async function priceId(stripe, key) {
  const p = PRICES[key];
  if (process.env[p.env]) return process.env[p.env];
  const found = await stripe.prices.list({ lookup_keys: [p.lookup], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const product = await stripe.products.create({ name: p.name, metadata: { noctus: key } });
  const price = await stripe.prices.create({
    product: product.id, currency: 'usd', unit_amount: p.cents, lookup_key: p.lookup,
    ...(p.recurring ? { recurring: { interval: 'month' } } : {}),
  });
  return price.id;
}

const appUrl = (path) => `${process.env.FRONTEND_URL || 'http://localhost:5173'}${path}`;

/** Start (or change) a Plus / Pro subscription. Returns { url } to send the browser to, or { changed }. */
export async function subscribe(uid, email, planId) {
  const stripe = getStripe();
  if (!stripe) throw notConfigured();
  if (!['plus', 'pro'].includes(planId)) throw Object.assign(new Error('Pick Plus or Pro.'), { status: 400 });
  const acc = await getAccount(uid);
  const price = await priceId(stripe, planId);

  // Already subscribed: switch the plan in place. Stripe bills or credits the
  // difference right away, and the paid invoice grants the new credits.
  if (acc.stripe_subscription_id && acc.status === 'active' && acc.plan !== 'free') {
    if (acc.plan === planId) return { changed: false };
    const sub = await stripe.subscriptions.retrieve(acc.stripe_subscription_id);
    await stripe.subscriptions.update(sub.id, {
      items: [{ id: sub.items.data[0].id, price }],
      proration_behavior: 'always_invoice',
      metadata: { uid, kind: 'noctus_plan', plan: planId },
    });
    await putAccount(uid, { plan: planId });
    return { changed: true };
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [{ price, quantity: 1 }],
    ...(acc.stripe_customer_id ? { customer: acc.stripe_customer_id } : { customer_email: email }),
    allow_promotion_codes: true,
    success_url: appUrl(`/settings?section=billing&paid=${planId}`),
    cancel_url: appUrl('/settings?section=billing'),
    metadata: { uid, kind: 'noctus_plan', plan: planId },
    subscription_data: { metadata: { uid, kind: 'noctus_plan', plan: planId } },
  });
  return { url: session.url };
}

/** Buy a credit top-up (one-off). Returns { url }. */
export async function buyTopup(uid, email, packs = 1) {
  const stripe = getStripe();
  if (!stripe) throw notConfigured();
  const qty = Math.min(Math.max(Math.round(Number(packs) || 1), 1), 20);
  const acc = await getAccount(uid);
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    line_items: [{ price: await priceId(stripe, 'topup'), quantity: qty }],
    ...(acc.stripe_customer_id ? { customer: acc.stripe_customer_id } : { customer_email: email, customer_creation: 'always' }),
    success_url: appUrl('/settings?section=billing&topup=1'),
    cancel_url: appUrl('/settings?section=billing'),
    metadata: { uid, kind: 'noctus_topup', packs: String(qty) },
  });
  return { url: session.url };
}

/** Stripe's customer portal: card, invoices, cancel. Returns { url }. */
export async function portal(uid) {
  const stripe = getStripe();
  if (!stripe) throw notConfigured();
  const acc = await getAccount(uid);
  if (!acc.stripe_customer_id) throw Object.assign(new Error('There’s no billing account yet. Choose a plan first.'), { status: 400, expose: true });
  const s = await stripe.billingPortal.sessions.create({ customer: acc.stripe_customer_id, return_url: appUrl('/settings?section=billing') });
  return { url: s.url };
}

// ── Webhook ───────────────────────────────────────────────────────────────────

const subIdOf = (invoice) => invoice.subscription || invoice.parent?.subscription_details?.subscription || null;
const metaOf = (invoice) => invoice.subscription_details?.metadata || invoice.parent?.subscription_details?.metadata || invoice.lines?.data?.[0]?.metadata || {};

async function planFromPrice(stripe, priceIdSeen) {
  for (const key of ['plus', 'pro']) if (priceIdSeen === await priceId(stripe, key).catch(() => null)) return key;
  return null;
}

/**
 * Handle a Stripe event if it's about Noctus 2 plans or credits. Returns true
 * when handled (the legacy handler then leaves it alone).
 */
export async function handleStripeEvent(event, stripe = getStripe()) {
  const o = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed': {
      const kind = o.metadata?.kind;
      if (kind === 'noctus_plan') {
        await putAccount(o.metadata.uid, { plan: o.metadata.plan, status: 'active', stripe_customer_id: o.customer, stripe_subscription_id: o.subscription });
        return true;
      }
      if (kind === 'noctus_topup') {
        if (o.payment_status !== 'paid') return true;
        const packs = Math.max(1, Number(o.metadata.packs) || 1);
        if (o.customer) await putAccount(o.metadata.uid, { stripe_customer_id: o.customer });
        await grant(o.metadata.uid, packs * TOPUP.credits * MC, { bucket: 'topup', kind: 'topup', ref: `topup:${o.id}`, meta: { packs } });
        return true;
      }
      return false;
    }
    case 'invoice.paid': {
      const subId = subIdOf(o);
      if (!subId) return false;
      let meta = metaOf(o);
      if (meta.kind !== 'noctus_plan' && stripe) meta = (await stripe.subscriptions.retrieve(subId)).metadata || {};
      if (meta.kind !== 'noctus_plan') return false;
      const acc = (await accountByCustomer(o.customer)) || { uid: meta.uid };
      const uid = acc.uid || meta.uid;
      const planId = meta.plan || acc.plan;
      const periodEnd = o.lines?.data?.[0]?.period?.end ? new Date(o.lines.data[0].period.end * 1000).toISOString() : null;
      await putAccount(uid, { plan: planId, status: 'active', stripe_customer_id: o.customer, stripe_subscription_id: subId, ...(periodEnd ? { period_end: periodEnd } : {}) });
      if (o.billing_reason === 'subscription_update') {
        // An upgrade mid-period: the prorated charge buys the difference now.
        const was = o.lines?.data?.find(l => l.amount < 0);
        const from = was ? await planFromPrice(stripe, was.price?.id || was.pricing?.price_details?.price) : null;
        const diff = (PLANS[planId]?.credits || 0) - (PLANS[from]?.credits || 0);
        if (o.amount_paid > 0 && diff > 0) await grant(uid, diff * MC, { bucket: 'plan', ref: `upgrade:${o.id}`, meta: { from, to: planId } });
        return true;
      }
      await renew(uid, planId, `invoice:${o.id}`, { invoice: o.id });
      return true;
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      if (o.metadata?.kind !== 'noctus_plan') return false;
      const ended = event.type === 'customer.subscription.deleted' || ['canceled', 'incomplete_expired', 'unpaid'].includes(o.status);
      await putAccount(o.metadata.uid, ended
        ? { plan: 'free', status: 'active', stripe_subscription_id: null, period_end: null }
        : { plan: o.metadata.plan || undefined, status: o.status === 'past_due' ? 'past_due' : 'active', period_end: o.current_period_end ? new Date(o.current_period_end * 1000).toISOString() : undefined });
      return true;
    }
    default:
      return false;
  }
}
