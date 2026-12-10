/**
 * Grove's ledger, asked for from the Mac.
 *
 * Grove's phone and Mac share one Supabase Realtime broadcast channel named
 * by a secret in this account's own metadata (grove_link). The Mac keeps the
 * ledger sealed; this joins the same channel as "web", asks for it, and waits
 * a few seconds for the answer. Nothing is stored server-side, and the copy
 * held here lives only as long as the tab (and sessionStorage, so a reload
 * does not have to ask again within ten minutes).
 */
import { supabase } from '../../lib/supabase.js';

const CACHE = 'noctus.grove.ledger';
const FRESH_MS = 10 * 60_000;

export class LinkError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function cachedLedger() {
  try {
    const c = JSON.parse(sessionStorage.getItem(CACHE) || 'null');
    return c && Date.now() - c.got < FRESH_MS ? c : null;
  } catch { return null; }
}

export async function fetchLedger({ wait = 6000, force = false } = {}) {
  if (!force) { const c = cachedLedger(); if (c) return c; }
  const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  const user = data?.user;
  if (!user) throw new LinkError('signed-out', 'Sign in with the same Google account as Grove.');
  const secret = String(user.user_metadata?.grove_link || '');
  if (secret.length < 32) throw new LinkError('no-link', 'This account has no Grove yet. Sign in to Grove on your Mac with this account.');

  const channel = supabase.channel(`grove-link-${secret}`, { config: { broadcast: { self: false, ack: false } } });
  const id = Math.random().toString(36).slice(2);
  try {
    const answer = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new LinkError('no-mac', 'Your Mac did not answer. Open Grove on your Mac and try again.')), wait);
      channel.on('broadcast', { event: 'msg' }, ({ payload }) => {
        if (payload?.from === 'mac' && payload?.t === 'life' && payload?.id === id) { clearTimeout(timer); resolve(payload); }
      });
      channel.subscribe((state) => {
        if (state === 'SUBSCRIBED') channel.send({ type: 'broadcast', event: 'msg', payload: { from: 'web', t: 'lifeget', id } });
        else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') { clearTimeout(timer); reject(new LinkError('offline', 'Could not reach the link. Check your connection.')); }
      });
    });
    if (!answer.snapshot) throw new LinkError('empty', 'Your Mac has no memory from Grove yet. Open Grove on your phone once while the Mac is on.');
    const ledger = JSON.parse(answer.snapshot);
    const out = { ledger, phone: !!answer.phone, got: Date.now() };
    try { sessionStorage.setItem(CACHE, JSON.stringify(out)); } catch { /* too large for storage: fine, just ask again */ }
    return out;
  } finally {
    supabase.removeChannel(channel);
  }
}
