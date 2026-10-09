/**
 * The goal loop on the dashboard, under the goal's countdown: where things
 * stand, what's holding them back, the one thing to do today, and what Noctus
 * is doing about it (Backend/engine/goalLoop.js, engine/worker.js).
 *
 *   Noctus changed your plan   a change it made to the rows, with Keep / Undo
 *   I need one measurement     a number it needs, answered in place (adds the row)
 *   Current state · Trajectory · Bottleneck
 *   Today's mission            Start (its command) or Let Noctus do it (a worker)
 *   Noctus is doing            automations, and workers with their steps
 *   Evidence                   why it believes all this
 *
 * It re-reads the loop when the app's data changes (a log triggers a review on
 * the server) and while a review or a worker is running.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Icon } from '../lib/icons.jsx';
import { appsApi, timeAgo } from '../lib/appsApi.js';
import { sendToApp } from '../lib/v2store.js';

const TRAJ = {
  on_track: ['On track', 'gr'], at_risk: ['At risk', 'am'], off_track: ['Off track', 'rd'], unknown: ['Not enough data yet', 'h0'],
};

function Ask({ a, id, onDone, more = 0 }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (body) => {
    setBusy(true);
    try { const r = await appsApi.answerAsk(id, a.id, body); onDone(r); if (!body.dismiss) toast.success('Logged. Noctus is re-reading your plan.'); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  };
  return (
    <form className="ml-ask" onSubmit={e => { e.preventDefault(); if (v.trim()) send({ value: v.trim() }); }}>
      <span className="mi"><Icon name="target" size={15} /></span>
      <div className="grow">
        <div className="mt"><span className="mk">Noctus needs</span>{a.prompt}{more > 0 && <span className="mo"> · {more} more after this</span>}</div>
        {a.why && <div className="mw">{a.why}</div>}
      </div>
      <input className="field" value={v} onChange={e => setV(e.target.value)} placeholder="Result" aria-label={a.prompt} />
      <button className="btn acc sm" disabled={busy || !v.trim()}>Save</button>
      <button type="button" className="btn g sm" disabled={busy} onClick={() => send({ dismiss: true })}>Skip</button>
    </form>
  );
}

/** A metric at a glance: a ring for progress, or ticks when the target is a small count (3 of 5). */
function Metric({ x }) {
  const pct = Math.max(0, Math.min(100, x.pct ?? 0));
  const n = (v) => (v === null || v === undefined ? '—' : `${x.unit === '$' ? '$' : ''}${Number(v).toLocaleString(undefined, { maximumFractionDigits: 1, notation: Math.abs(v) >= 10000 ? 'compact' : 'standard' })}`);
  const ticks = x.direction !== 'down' && Number.isInteger(x.target) && x.target > 0 && x.target <= 10 && (x.current === null || Number.isInteger(x.current));
  const unit = x.unit && x.unit !== '$' ? ` ${x.unit}` : '';
  return (
    <div className={`mx${pct >= 100 ? ' hit' : ''}${!x.measured ? ' off' : ''}`} title={`${x.label}: ${n(x.current)}${unit} of ${n(x.target)}${unit}${x.measured ? ` · ${x.basis}` : ` · not measured yet: ${x.basis}`}`}>
      {ticks ? (
        <div className="mx-ticks">{Array.from({ length: x.target }, (_, i) => <i key={i} className={i < (x.current || 0) ? 'on' : ''} />)}</div>
      ) : (
        <svg className="mx-ring" viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r="18" className="bg" />
          <circle cx="22" cy="22" r="18" className="fg" strokeDasharray={`${(pct / 100) * 113.1} 113.1`} transform="rotate(-90 22 22)" />
          <text x="22" y="25.5" textAnchor="middle">{x.current === null ? '—' : `${pct}%`}</text>
        </svg>
      )}
      <div className="mx-l">{x.label}</div>
      <div className="mx-v">{n(x.current)}<span> / {n(x.target)}{unit}</span></div>
    </div>
  );
}

/** Today's steps as ticks you can check off (kept for the day on this device). */
function useTicks(id, title) {
  const key = `noctus.ticks.${id}.${new Date().toLocaleDateString('en-CA')}.${String(title || '').slice(0, 40)}`;
  const [on, setOn] = useState(() => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } });
  const toggle = (i) => setOn(prev => { const next = prev.includes(i) ? prev.filter(x => x !== i) : [...prev, i]; try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } return next; });
  return [on, toggle];
}

export default function MissionPanel({ inst, run, onOpen }) {
  const id = inst.instanceId;
  const [loop, setLoop] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState('');
  const [showEvidence, setShowEvidence] = useState(false);
  const [ticks, tick] = useTicks(id, loop?.state?.next?.title);
  const seen = useRef({ reviewedAt: null, jobs: '' });

  const applyView = (view) => view && sendToApp({ type: 'view', view, keepMode: true });

  const load = useCallback(async () => {
    try {
      const r = await appsApi.loop(id);
      const prev = seen.current;
      // A review that changed the plan, or a worker that finished, changed the rows: redraw the app.
      const finished = r.jobs.filter(j => j.status !== 'running').map(j => j.id).join();
      const planChanged = prev.reviewedAt && r.loop.reviewedAt !== prev.reviewedAt && r.loop.changes[0]?.status === 'new' && r.loop.changes[0].at > prev.reviewedAt;
      if (planChanged || (prev.jobs && finished !== prev.jobs)) applyView(await appsApi.get(id).catch(() => null));
      seen.current = { reviewedAt: r.loop.reviewedAt || null, jobs: finished };
      setLoop(r.loop); setJobs(r.jobs);
    } catch { /* keeps what it had */ }
  }, [id]);

  // Re-read when the data changes (a log starts a review on the server), and keep
  // watching while a review or a worker runs.
  const dataKey = JSON.stringify(Object.values(inst.data || {}).map(r => r?.length || 0)) + (inst.updatedAt || '');
  useEffect(() => { load(); const t = setTimeout(load, 7000); return () => clearTimeout(t); }, [load, dataKey]);
  const active = loop?.reviewing || jobs.some(j => j.status === 'running');
  useEffect(() => { const t = setInterval(load, active ? 3000 : 45000); return () => clearInterval(t); }, [load, active]);

  const review = async () => {
    setBusy('review');
    try { const r = await appsApi.reviewLoop(id); setLoop(r.loop); setJobs(r.jobs); seen.current.reviewedAt = r.loop.reviewedAt; applyView(r.view); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(''); }
  };
  const decide = async (c, keep) => {
    setBusy(c.id);
    try { const r = await appsApi.decideChange(id, c.id, keep); setLoop(r.loop); applyView(r.view); if (!keep) toast.success(`Undone${r.restored?.length ? `: ${r.restored.join(', ')} put back` : ''}`); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(''); }
  };
  const delegate = async (next) => {
    setBusy('job');
    try { const { job } = await appsApi.startJob(id, { title: next.title, task: next.delegate }); setJobs(j => [job, ...j]); toast.success('Noctus is on it'); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(''); }
  };

  if (!loop) return <div className="mission loading"><span className="spin" />Reading where things stand…</div>;
  const s = loop.state;
  const change = loop.changes.find(c => c.status === 'new');
  const asks = loop.asks.filter(a => a.status === 'open');
  const [trajLabel, trajTone] = TRAJ[s?.trajectory?.status] || TRAJ.unknown;

  if (!s) {
    return (
      <div className="mission empty">
        {loop.reviewing ? <><span className="spin" />Noctus is reading your goal and building today’s mission…</>
          : <><span>Noctus hasn’t reviewed this goal yet.</span><button className="btn acc sm" onClick={review} disabled={!!busy}>{busy === 'review' ? 'Reviewing…' : 'Review now'}</button></>}
      </div>
    );
  }

  const metrics = (s.metrics || []).filter(m => m.label);
  const path = s.milestones || [];
  const m = loop.mission;
  const activeAt = path.findIndex(p => p.status !== 'done');

  return (
    <div className="mission">
      {m?.objective && <div className="ml-obj" title={m.objective}><Icon name="target" size={13} /><span>{m.objective}</span></div>}
      {change && (
        <div className="ml-change">
          <Icon name="bolt" size={14} />
          <div className="grow" title={[change.why, change.summary].filter(Boolean).join(' · ')}><b>Plan changed:</b> {change.title}</div>
          <button className="btn acc sm" disabled={busy === change.id} onClick={() => decide(change, true)}>Keep</button>
          <button className="btn g sm" disabled={busy === change.id} onClick={() => decide(change, false)}>Undo</button>
        </div>
      )}
      {/* One measurement at a time: the next shows once this one is answered or skipped. */}
      {asks[0] && <Ask key={asks[0].id} a={asks[0]} id={id} more={asks.length - 1} onDone={(r) => { setLoop(r.loop); applyView(r.view); }} />}

      {/* The path: how the goal gets reached, and where it stands. */}
      {path.length > 0 && (
        <section className="ml-path" aria-label="Path to the goal">
          {path.map((p, i) => (
            <div key={p.id} className={`ms ${p.status}`} title={[p.done_when && `Done when: ${p.done_when}`, p.note].filter(Boolean).join('\n')}>
              <div className="mk"><span className="n">{p.status === 'done' ? <Icon name="check" size={11} /> : p.status === 'blocked' ? '!' : i + 1}</span>{i < path.length - 1 && <i />}</div>
              <div className="mt">{p.title}</div>
              <div className="mm">{p.by ? new Date(`${p.by}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}{i === activeAt && p.progress > 0 ? `${p.by ? ' · ' : ''}${p.progress}%` : ''}</div>
              {i === activeAt && p.progress > 0 && <div className="mb"><i style={{ width: `${p.progress}%` }} /></div>}
            </div>
          ))}
        </section>
      )}

      <div className="ml-grid">
        {metrics.length > 0 ? (
          <section className="ml-sec metrics2">
            {metrics.map(x => <Metric key={x.key} x={x} />)}
          </section>
        ) : s.assessment.length > 0 && (
          <section className="ml-sec metrics2">
            {s.assessment.map(a => <Metric key={a.label} x={{ key: a.label, label: a.label, current: a.score, target: 10, pct: a.score === null ? null : a.score * 10, measured: a.score !== null, basis: a.note || '' }} />)}
          </section>
        )}

        {s.next && (
          <section className="ml-sec today">
            <h5>Today{s.next.duration ? <span className="dur">{s.next.duration}</span> : null}</h5>
            <div className="nt" title={s.next.why ? `Why: ${s.next.why}` : undefined}>{s.next.title}</div>
            {s.next.steps.length > 0 && (
              <div className="ticks">{s.next.steps.map((x, i) => (
                <label key={i} className={ticks.includes(i) ? 'on' : ''}><input type="checkbox" checked={ticks.includes(i)} onChange={() => tick(i)} /><span>{x}</span></label>
              ))}</div>
            )}
            <div className="na">
              {s.next.command && <button className="btn acc sm" onClick={() => run(s.next.command)}><Icon name="play" />Start</button>}
              {s.next.delegate && <button className={`btn ${s.next.command ? 'g' : 'acc'} sm`} disabled={busy === 'job'} onClick={() => delegate(s.next)} title={s.next.delegate}><Icon name="bot" />{busy === 'job' ? 'Starting…' : 'Let Noctus do it'}</button>}
            </div>
          </section>
        )}
      </div>

      <div className="ml-foot">
        <span className={`tag ${trajTone}`} title={s.trajectory.summary}>{trajLabel}</span>
        {s.bottleneck && <span className="bn" title={s.bottleneck.why}>Holding you back: <b>{s.bottleneck.title}</b></span>}
        <span className="grow" />
        {s.evidence.length > 0 && <button className="linkbtn" onClick={() => setShowEvidence(v => v === 'ev' ? false : 'ev')}>Why</button>}
        <button className="btn g icon sm" onClick={review} disabled={!!busy || loop.reviewing} title={loop.reviewing ? 'Reviewing…' : `Reviewed ${timeAgo(loop.reviewedAt)}. Review now`} aria-label="Review now">{loop.reviewing || busy === 'review' ? <span className="spin" /> : <Icon name="refresh" />}</button>
      </div>
      {showEvidence === 'ev' && <ul className="ml-ev">{s.evidence.map((e, i) => <li key={i}>{e.text}</li>)}</ul>}
    </div>
  );
}
