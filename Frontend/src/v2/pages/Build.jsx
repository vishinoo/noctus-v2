/**
 * The build moment. /build?prompt=… describes a new app; /build?add=<appId>
 * adds one from the catalogue. The request runs while the steps tick through,
 * and the steps never finish ahead of the server — the last one only completes
 * when the app actually exists.
 *
 * The request and the ticking are separate effects on purpose: the request
 * must go out once, but the timer has to survive React re-running effects
 * (StrictMode mounts twice in development, and cleared the only timer).
 */
import toast from 'react-hot-toast';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '../lib/icons.jsx';
import { appsApi } from '../lib/appsApi.js';
import { useV2 } from '../lib/v2store.js';

const DESCRIBE_STEPS = ['Reading your description', 'Choosing a foundation', 'Writing the agents', 'Setting up commands and uploads', 'Connecting the tools it needs'];
// A typical build takes 5-10 seconds; the steps are paced to that and the
// last one holds until the app exists.
const STEP_MS = 1800;
// After this long, say why it's taking a while (usually the AI's rate limit).
const SLOW_MS = 12000;

export default function Build() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const prompt = params.get('prompt');
  const addId = params.get('add');
  const refreshMyApps = useV2(s => s.refreshMyApps);
  const [steps, setSteps] = useState(prompt ? DESCRIBE_STEPS : ['Copying the app', 'Setting up its agents', 'Preparing uploads and commands']);
  const [at, setAt] = useState(0);
  const [title, setTitle] = useState(prompt ? 'Building your app' : 'Adding the app');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);
  const [slow, setSlow] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (addId) appsApi.listing(addId).then(({ app }) => {
      setTitle(`Adding ${app.name}`);
      setSteps(['Copying the app', ...app.agents.map(a => `Setting up ${a.name}`), 'Preparing uploads and commands']);
    }).catch(() => {});

    const req = prompt ? appsApi.build(prompt) : appsApi.add(addId);
    req.then(async (res) => {
      setAt(999);
      await refreshMyApps();
      // A template whose agents need your details (an address, a name) opens on them, with the list.
      const needs = (res.instance.agents || []).flatMap(a => (a.facts || []).filter(f => !f.value).map(f => f.label));
      if (addId && needs.length) toast(`To make it yours, fill in: ${[...new Set(needs)].join(', ')}`, { icon: '✏️', duration: 8000 });
      setTimeout(() => navigate(`/apps/${res.instance.instanceId}${addId && needs.length ? '?settings=agents' : ''}`, { replace: true }), 450);
    }).catch(err => setError(err)).finally(() => setBusy(false));
  }, [prompt, addId, navigate, refreshMyApps]);

  // The steps tick along while the request is out; this effect can be torn
  // down and re-run safely, which the one above cannot.
  useEffect(() => {
    if (!busy) return;
    const tick = setInterval(() => setAt(i => (i >= 999 ? i : i + 1)), STEP_MS);
    const late = setTimeout(() => setSlow(true), SLOW_MS);
    return () => { clearInterval(tick); clearTimeout(late); };
  }, [busy]);

  if (!prompt && !addId) return <div className="build"><h2>Nothing to build.</h2></div>;
  // Hold on the last step until the server answers.
  const shownAt = at >= 999 ? steps.length : Math.min(at, steps.length - 1);
  return (
    <div className="build">
      <div className="k">{prompt ? 'Build App' : '+ Add'}</div>
      <h2>{title}</h2>
      {prompt && <p className="muted" style={{ margin: '-8px 0 16px', fontSize: 13 }}>&ldquo;{prompt.length > 160 ? prompt.slice(0, 160) + '…' : prompt}&rdquo; <span className="dim">· uses about 1.5 credits</span></p>}
      <div className="card" style={{ padding: '6px 0' }}>
        {steps.map((s, i) => (
          <div key={s} className={`bstep${i < shownAt ? ' done' : i === shownAt && !error ? ' run' : ''}`}>
            <span className="ck"><Icon name="check" /></span>{s}
          </div>
        ))}
      </div>
      {busy && slow && !error && (
        <p className="bnote muted" role="status">Still working. The AI is busy right now, so this can take up to half a minute.</p>
      )}
      {error && (
        <div className="card" style={{ padding: 14, marginTop: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
          <span className="tag rd">{error.planLimit ? 'Plan limit' : error.requiresCredits ? 'Out of credits' : 'Couldn’t build it'}</span><span className="muted" style={{ flex: 1 }}>{error.message}</span>
          {(error.requiresCredits || error.planLimit) && <button className="btn acc sm" onClick={() => navigate('/settings?section=billing')}>See plans</button>}
          <button className="btn g sm" onClick={() => navigate('/home')}>Back</button>
        </div>
      )}
    </div>
  );
}
