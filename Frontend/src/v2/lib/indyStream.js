/**
 * Indy's live run: POST /api/apps/indy/run answers with one JSON event per
 * line as Indy works (thinking, the task list, each task's progress, new app
 * views, the reply). axios can't read a response as it arrives, so this uses
 * fetch with the same sign-in as lib/api.js.
 */
import { supabase } from '../../lib/supabase.js';

const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } };

export async function runIndy(body, onEvent) {
  const { data: { session } } = await supabase.auth.getSession();
  const auth = session?.access_token ? `Bearer ${session.access_token}` : import.meta.env.DEV ? 'Bearer dev-token' : null;
  const res = await fetch('/api/apps/indy/run', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
    body: JSON.stringify({ ...body, timezone: tz() }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw Object.assign(new Error(j.error || `Request failed with status code ${res.status}`), {
      status: res.status, requiresCredits: !!j.requiresCredits, planLimit: !!j.planLimit,
    });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', ended = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e.type === 'end') ended = true;
      else onEvent(e);
    }
  }
  // Cut off before the end (the server restarted mid-run).
  if (!ended) throw Object.assign(new Error('Indy was interrupted.'), { status: 0, partial: true });
}
