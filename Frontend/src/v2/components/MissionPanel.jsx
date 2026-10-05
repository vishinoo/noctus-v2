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

function Ask({ a, id, onDone }) {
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
      <span className="mi"><Icon name="target" /></span>
      <div className="grow">
        <div className="mk">I need one measurement from you</div>
        <div className="mt">{a.prompt}</div>
        {a.why && <div className="mw">Why I’m asking: {a.why}</div>}
        <div className="mrow">
          <input className="field" value={v} onChange={e => setV(e.target.value)} placeholder="Result" aria-label={a.prompt} />
          <button className="btn acc sm" disabled={busy || !v.trim()}>Save</button>
          <button type="button" className="btn g sm" disabled={busy} onClick={() => send({ dismiss: true })}>Skip</button>
        </div>
      </div>
    </form>
  );
}

function Job({ j, id, onChange, onOpen }) {
  const [open, setOpen] = useState(j.status === 'running');
  const done = j.steps.filter(s => s.status === 'done').length;
  return (
    <div className={`ml-job ${j.status}`}>
      <button className="jh" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        {j.status === 'running' ? <span className="spin" /> : <span className={`ti ${j.status === 'done' ? 'ok' : j.status === 'partial' ? 'part' : 'bad'}`}><Icon name={j.status === 'done' ? 'check' : j.status === 'partial' ? 'alert' : 'x'} size={11} /></span>}
        <span className="grow jt">{j.title}</span>
        <span className="jm">{j.status === 'running' ? (j.steps.length ? `${done} of ${j.steps.length}` : 'Planning') : timeAgo(j.finishedAt || j.createdAt)}</span>
      </button>
      {open && (
        <div className="jb">
          {j.thinking.at(-1) && j.status === 'running' && <div className="jth"><Icon name="bulb" size={11} />{j.thinking.at(-1)}</div>}
          {j.steps.map((s, i) => (
            <div key={i} className={`js ${s.status}${s.outputId ? ' clk' : ''}`} onClick={s.outputId ? () => onOpen?.(s.outputId) : undefined}>
              {s.status === 'running' ? <span className="spin" /> : <span className={`dot ${s.status}`} />}
              <span className="grow">{s.title}{s.note && s.status !== 'running' ? <span className="jn"> · {s.note}</span> : null}</span>
            </div>
          ))}
          {j.reply && j.status !== 'running' && <div className="jr">{j.reply}</div>}
          {j.status === 'running' && <button className="btn g sm" onClick={async () => { await appsApi.cancelJob(id, j.id).catch(() => {}); onChange(); }}>Stop</button>}
        </div>
      )}
    </div>
  );
}

export default function MissionPanel({ inst, run, onOpen }) {
  const id = inst.instanceId;
  const [loop, setLoop] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState('');
  const [showEvidence, setShowEvidence] = useState(false);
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
  const autopilot = async (on) => {
    try { const r = await appsApi.setLoop(id, { autopilot: on }); setLoop(r.loop); } catch (e) { toast.error(e.message); }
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

  return (
    <div className="mission">
      {change && (
        <div className="ml-change">
          <div className="ch"><Icon name="bolt" size={13} />Noctus changed your plan<span className="when">{timeAgo(change.at)}</span></div>
          <div className="ct">{change.title}</div>
          {change.why && <div className="cw">{change.why}</div>}
          {change.summary && change.summary !== change.title && <div className="cs">{change.summary}</div>}
          <div className="ca">
            <button className="btn acc sm" disabled={busy === change.id} onClick={() => decide(change, true)}>Keep change</button>
            <button className="btn g sm" disabled={busy === change.id} onClick={() => decide(change, false)}><Icon name="back" />Undo</button>
          </div>
        </div>
      )}
      {asks.map(a => <Ask key={a.id} a={a} id={id} onDone={(r) => { setLoop(r.loop); applyView(r.view); }} />)}

      <div className="ml-grid">
        <section className="ml-sec state">
          <h5>Current state</h5>
          {s.assessment.length ? s.assessment.map(a => (
            <div key={a.label} className="as" title={a.note}>
              <div className="al"><span>{a.label}</span><b>{a.score === null ? '—' : `${a.score}/10`}</b></div>
              <div className="ab"><i style={{ width: `${a.score === null ? 0 : a.score * 10}%` }} /></div>
              {a.note && <div className="an">{a.note}</div>}
            </div>
          )) : <div className="dim">Nothing to score yet.</div>}
        </section>

        <section className="ml-sec">
          <h5>Trajectory</h5>
          <span className={`tag ${trajTone}`}>{trajLabel}</span>
          {s.trajectory.summary && <p>{s.trajectory.summary}</p>}
          {s.bottleneck && <>
            <h5 className="sp">Bottleneck</h5>
            <div className="bt">{s.bottleneck.title}</div>
            {s.bottleneck.why && <p>{s.bottleneck.why}</p>}
          </>}
        </section>

        {s.next && (
          <section className="ml-sec today">
            <h5>Today’s mission{s.next.duration ? <span className="dur">{s.next.duration}</span> : null}</h5>
            <div className="nt">{s.next.title}</div>
            {s.next.why && <p className="why">Why: {s.next.why}</p>}
            {s.next.steps.length > 0 && <ol>{s.next.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>}
            <div className="na">
              {s.next.command && <button className="btn acc sm" onClick={() => run(s.next.command)}><Icon name="play" />Start</button>}
              {s.next.delegate && <button className={`btn ${s.next.command ? 'g' : 'acc'} sm`} disabled={busy === 'job'} onClick={() => delegate(s.next)}><Icon name="bot" />{busy === 'job' ? 'Starting…' : 'Let Noctus do it'}</button>}
            </div>
          </section>
        )}

        <section className="ml-sec doing">
          <h5>Noctus is doing
            <label className="ap" title="When the daily review finds work Noctus can do itself, it starts it">
              <input type="checkbox" checked={loop.autopilot !== false} onChange={e => autopilot(e.target.checked)} />Autopilot
            </label>
          </h5>
          {jobs.filter((j, i) => j.status === 'running' || i < 3).slice(0, 4).map(j => <Job key={j.id} j={j} id={id} onChange={load} onOpen={onOpen} />)}
          {(s.auto || []).map((t, i) => <div key={i} className="au"><Icon name="clock" size={12} />{t}</div>)}
          {!jobs.length && !(s.auto || []).length && <div className="dim">Nothing runs by itself yet. Ask Indy to “add a worker that…”.</div>}
        </section>
      </div>

      <div className="ml-foot">
        {s.evidence.length > 0 && <button className="linkbtn" onClick={() => setShowEvidence(v => !v)}>{showEvidence ? 'Hide evidence' : `Why Noctus thinks this (${s.evidence.length})`}</button>}
        <span className="grow" />
        <span className="dim">{loop.reviewing ? <><span className="spin" /> Reviewing…</> : `Reviewed ${timeAgo(loop.reviewedAt)}`}</span>
        <button className="btn g sm" onClick={review} disabled={!!busy || loop.reviewing}><Icon name="refresh" />{busy === 'review' ? 'Reviewing…' : 'Review now'}</button>
      </div>
      {showEvidence && <ul className="ml-ev">{s.evidence.map((e, i) => <li key={i}>{e.text}{e.source && <span className="src"> · {e.source}</span>}</li>)}</ul>}
    </div>
  );
}
