/**
 * Plans, credits and payments (Backend/routes/credits.js). A small shared
 * store so the sidebar balance and the Billing page stay in step.
 */
import { create } from 'zustand';
import api from '../../lib/api.js';

async function call(p) {
  try { return (await p).data; }
  catch (err) { throw new Error(err.response?.data?.error || err.message || 'Something went wrong.'); }
}

export const creditsApi = {
  state:     ()         => call(api.get('/credits')),
  subscribe: (plan)     => call(api.post('/credits/subscribe', { plan })),
  topup:     (packs)    => call(api.post('/credits/topup', { packs })),
  portal:    ()         => call(api.post('/credits/portal')),
};

/** The account state, fetched once and refreshed after anything that spends or buys. */
export const useCredits = create((set) => ({
  state: null,
  refresh: async () => { try { set({ state: await creditsApi.state() }); } catch { /* signed out, or offline */ } },
}));

export const fmtCredits = (n) => (n == null ? '—' : n >= 100 ? Math.floor(n).toLocaleString() : (Math.round(n * 10) / 10).toLocaleString());
