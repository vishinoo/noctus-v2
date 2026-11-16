/**
 * One shared poller per app for GET /apps/:id/loop (the goal loop and the
 * background jobs). The mission panel and the Activity feed both read it, so
 * an open app makes one request per tick instead of one per panel. It polls
 * every 3 seconds while something runs (a review, a job), every 30 seconds
 * otherwise, and not at all while the tab is hidden.
 */
import { useEffect, useState } from 'react';
import { appsApi } from './appsApi.js';

const feeds = new Map();   // instanceId → { data, listeners: Set, timer, inflight }

const busyOf = (d) => !!(d?.loop?.reviewing || d?.jobs?.some(j => j.status === 'running' || j.status === 'waiting'));

function schedule(id) {
  const f = feeds.get(id);
  if (!f || !f.listeners.size) return;
  clearTimeout(f.timer);
  f.timer = setTimeout(() => refreshLoop(id), busyOf(f.data) ? 3000 : 30000);
}

/** Fetch now (coalesced: callers at the same moment share one request). */
export function refreshLoop(id) {
  const f = feeds.get(id);
  if (!f) return Promise.resolve(null);
  if (typeof document !== 'undefined' && document.hidden) { schedule(id); return Promise.resolve(f.data); }
  if (f.inflight) return f.inflight;
  f.inflight = appsApi.loop(id)
    .then(d => { f.data = d; f.listeners.forEach(fn => fn(d)); return d; })
    .catch(() => f.data)
    .finally(() => { f.inflight = null; schedule(id); });
  return f.inflight;
}

/** [data, refresh]: data is { loop, jobs } or null until the first answer. */
export function useLoopFeed(id) {
  const [data, setData] = useState(() => feeds.get(id)?.data || null);
  useEffect(() => {
    if (!id) return undefined;
    if (!feeds.has(id)) feeds.set(id, { data: null, listeners: new Set(), timer: null, inflight: null });
    const f = feeds.get(id);
    f.listeners.add(setData);
    if (f.data) setData(f.data);
    refreshLoop(id);
    const onVisible = () => { if (!document.hidden) refreshLoop(id); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      f.listeners.delete(setData);
      document.removeEventListener('visibilitychange', onVisible);
      if (!f.listeners.size) clearTimeout(f.timer);
    };
  }, [id]);
  return [data, () => refreshLoop(id)];
}
