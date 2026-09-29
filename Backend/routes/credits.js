/**
 * /api/credits — plans, credits and payments for Noctus 2.
 *
 *   GET  /            plan, balance, limits, this month's usage, estimates, the plan list
 *   POST /subscribe   { plan: 'plus' | 'pro' }  → { url } (Stripe Checkout) or { changed }
 *   POST /topup       { packs? }                → { url }
 *   POST /portal                                → { url } (card, invoices, cancel)
 *
 * Credits are granted by the Stripe webhook (billing/payments.js), never here.
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { accountState } from '../billing/gate.js';
import { subscribe, buyTopup, portal } from '../billing/payments.js';

export const creditRoutes = Router();

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  const status = err.status || 500;
  if (status >= 500) console.error('[credits] error:', err);
  res.status(status).json({ error: status >= 500 && !err.expose ? 'Payments hit a problem. Please try again in a minute.' : err.message });
});

creditRoutes.get('/', verifyToken, wrap(async (req, res) => {
  res.json(await accountState(req.user.uid));
}));
creditRoutes.post('/subscribe', verifyToken, wrap(async (req, res) => {
  res.json(await subscribe(req.user.uid, req.user.email, req.body?.plan));
}));
creditRoutes.post('/topup', verifyToken, wrap(async (req, res) => {
  res.json(await buyTopup(req.user.uid, req.user.email, req.body?.packs));
}));
creditRoutes.post('/portal', verifyToken, wrap(async (req, res) => {
  res.json(await portal(req.user.uid));
}));
