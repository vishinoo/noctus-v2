/**
 * Widget interactions for the learning loop: which parts of a dashboard
 * people actually use. Everything else (edits, logs, runs) is recorded on
 * the server. Only the widget's type, id and what kind of action it was
 * are sent, never what was typed.
 *
 * Batched: sent every few seconds, and when the page is hidden.
 */
import api from '../../lib/api.js';

let queue = [];
let timer = null;
const seen = new Map(); // `${instanceId}:${widgetId}:${action}` → ms, so a burst of clicks is one use

function send() {
  clearTimeout(timer); timer = null;
  if (!queue.length) return;
  const events = queue.splice(0, 100);
  api.post('/learning/events', { events }).catch(() => { /* learning is best-effort */ });
}

/** Record that a widget was used. action: click | submit | run | edit | open | move. */
export function trackWidget(instanceId, widget, action = 'click') {
  if (!instanceId || !widget?.id || !widget?.type) return;
  const key = `${instanceId}:${widget.id}:${action}`;
  const now = Date.now();
  if (now - (seen.get(key) || 0) < 60_000) return;
  seen.set(key, now);
  queue.push({ type: 'widget.used', instanceId, widgetId: widget.id, target: `widget:${widget.type}`, action });
  if (queue.length >= 20) send();
  else if (!timer) timer = setTimeout(send, 5000);
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(); });
}
