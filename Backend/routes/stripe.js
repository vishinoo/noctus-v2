import Stripe from 'stripe';
import { upsertUser, setSubscription } from '../data/store.js';
import { handleStripeEvent } from '../billing/payments.js';

export async function stripeWebhook(req, res) {
  if (!process.env.STRIPE_SECRET_KEY) return res.json({ received: true });

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const sig = req.headers['stripe-signature'];

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).json({ error: `Webhook error: ${err.message}` });
  }

  // Noctus 2 plans and credit top-ups are handled by billing/payments.js.
  try {
    if (await handleStripeEvent(event, stripe)) return res.json({ received: true });
  } catch (err) {
    console.error('[stripe] credits event failed:', err.message);
    return res.status(500).json({ error: 'Credits event failed' });
  }

  const data = event.data.object;

  switch (event.type) {
    case 'checkout.session.completed': {
      const uid = data.metadata?.uid;
      if (!uid) break;

      if (data.mode === 'setup') {
        // Card-on-file setup (no plan change, no charge) — set as the
        // customer's default payment method and mark the account as billable.
        try {
          const setupIntent = await stripe.setupIntents.retrieve(data.setup_intent);
          if (setupIntent.payment_method) {
            await stripe.customers.update(data.customer, {
              invoice_settings: { default_payment_method: setupIntent.payment_method },
            });
          }
        } catch (e) {
          console.error('[webhooks] Failed to set default payment method:', e.message);
        }
        await setSubscription(uid, { stripeCustomerId: data.customer, hasPaymentMethod: true });
        break;
      }

      const planId = data.metadata?.planId;
      if (data.subscription) {
        // Tag the Stripe subscription with uid so future events (update/cancel) can look it up
        await stripe.subscriptions.update(data.subscription, { metadata: { uid, planId } });
        await setSubscription(uid, {
          planId,
          status: 'active',
          stripeCustomerId:     data.customer,
          stripeSubscriptionId: data.subscription,
          startedAt:            new Date().toISOString(),
          hasPaymentMethod:     true, // subscription checkout always collects a card
        });
        await upsertUser(uid, { plan: planId });
      }
      break;
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      // uid is stored in subscription metadata during checkout.session.completed
      const uid = data.metadata?.uid;
      if (uid) {
        const isDeleted = event.type === 'customer.subscription.deleted' || ['canceled', 'incomplete_expired'].includes(data.status);
        const status = isDeleted ? 'cancelled' : data.status;
        const patch = {
          status,
          currentPeriodEnd: data.current_period_end,
          cancelAtPeriodEnd: data.cancel_at_period_end,
        };
        // Subscription is actually gone (period-end cancel finalized, or an
        // immediate cancel Stripe-side) — drop back to Free and clear any
        // scheduled downgrade, since there's nothing left to apply it to.
        if (isDeleted) {
          patch.planId = 'free';
          patch.pendingPlanId = null;
          patch.pendingPlanEffectiveAt = null;
          await upsertUser(uid, { plan: 'free' });
        }
        await setSubscription(uid, patch);
        console.log(`[webhooks] Subscription ${data.id} updated for uid=${uid}: status=${status}`);
      }
      break;
    }
  }

  res.json({ received: true });
}
