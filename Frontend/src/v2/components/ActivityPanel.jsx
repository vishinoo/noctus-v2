/**
 * The app's activity, in one place beside the dashboard: what Noctus is
 * working on (background jobs with their steps, agent runs), what it made
 * (results), and what runs next by itself. One line each; details open on
 * click. Replaces the separate "What Noctus is doing" panel and results list.
 */
import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Icon, outputIcon } from '../lib/icons.jsx';
import { appsApi, timeAgo } from '../lib/appsApi.js';
import { Panel } from '../layouts/index.jsx';


function Job({ j, id, onOpen, onChange }) {
  const [open, setOpen] = useState(false);
  const done = j.steps.filter(s => s.status === 'done' || s.status === 'verified').length;
  const live = j.status === 'running' || j.status === 'waiting';
  return (
    <div className={`act-job ${j.status}`}>
      <button className="orow" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        {j.status === 'running' ? <span className="spin" /> : <span className="oic"><Icon name={j.status === 'waiting' ? 'clock' : j.status === 'done' ? 'check' : 'alert'} /></span>}
        <div className="grow">
          <div className="t">{j.title}</div>
          <div className="m">{j.status === 'waiting' ? 'Waiting for the AI' : j.status === 'running' ? (j.steps.length ? `${done} of ${j.steps.length} steps` : 'Planning') : `${j.status === 'done' ? 'Done' : j.status === 'partial' ? 'Partly done' : 'Didn’t finish'} · ${timeAgo(j.finishedAt || j.createdAt)}`}</div>
          {live && j.steps.length > 0 && <div className="act-bar"><i style={{ width: `${(done / j.steps.length) * 100}%` }} /></div>}
        </div>
      </button>
      {open && (
        <div className="act-steps">
          {j.steps.map((s, i) => (
            <div key={i} className={`act-step ${s.status}${s.outputId ? ' clk' : ''}`} onClick={s.outputId ? () => onOpen(s.outputId) : undefined} title={s.evidence || s.note || ''}>
              <i className={`dot ${s.status}`} />{s.title}
            </div>
          ))}
          {j.reply && !live && <p>{j.reply}</p>}
          {live && <button className="btn g sm" onClick={async () => { await appsApi.cancelJob(id, j.id).catch(() => {}); onChange(); }}>Stop</button>}
        </div>
      )}
    </div>
  );
}

export default function ActivityPanel({ inst, outputs, onOpen, fresh }) {
  const id = inst.instanceId;
  const [jobs, setJobs] = useState([]);
  const [autopilot, setAutopilot] = useState(inst.loop?.autopilot !== false);
  const load = useCallback(() => appsApi.loop(id).then(r => { setJobs(r.jobs || []); setAutopilot(r.loop?.autopilot !== false); }).catch(() => {}), [id]);
  useEffect(() => { load(); }, [load, outputs.length]);
  const busy = jobs.some(j => j.status === 'running' || j.status === 'waiting') || outputs.some(o => o.status === 'running');
  useEffect(() => { const t = setInterval(load, busy ? 3000 : 30000); return () => clearInterval(t); }, [load, busy]);

  const liveJobs = jobs.filter(j => j.status === 'running' || j.status === 'waiting');
  const doneJobs = jobs.filter(j => !liveJobs.includes(j)).slice(0, 2);
  const next = (inst.agents || []).filter(a => a.enabled !== false).flatMap(a => (a.automations || []).filter(x => x.on !== false && x.type === 'schedule').map(x => ({ a, when: x.label }))).slice(0, 3);
  const toggle = async (on) => { setAutopilot(on); try { await appsApi.setLoop(id, { autopilot: on }); } catch (e) { toast.error(e.message); setAutopilot(!on); } };

  return (
    <Panel title="Activity" right={<small>{outputs.filter(o => o.status === 'done').length}</small>}>
      <div className="pb act">
        {liveJobs.map(j => <Job key={j.id} j={j} id={id} onOpen={onOpen} onChange={load} />)}
        {outputs.slice(0, 30).map(o => (
          <div key={o.outputId} className={`orow${o.status === 'failed' ? ' failed' : ''}${fresh.has(o.outputId) ? ' new' : ''}`} onClick={() => onOpen(o.outputId)}>
            {o.status === 'running' ? <span className="spin" /> : <span className="oic"><Icon name={o.status === 'failed' ? 'alert' : outputIcon(o.type)} /></span>}
            <div className="grow">
              <div className="t">{o.status === 'running' ? `${o.agentName || 'An agent'} is working…` : o.title}</div>
              <div className="m">{o.status === 'failed' ? 'Failed' : o.status === 'waiting' ? 'Needs your approval' : o.type} · {timeAgo(o.createdAt)}</div>
            </div>
          </div>
        ))}
        {doneJobs.map(j => <Job key={j.id} j={j} id={id} onOpen={onOpen} onChange={load} />)}
        {!outputs.length && !jobs.length && <div className="empty">Nothing yet. What Noctus makes shows up here.</div>}
        {(next.length > 0 || inst.goal) && (
          <div className="act-next">
            {next.map(({ a, when }, i) => <div key={i} className="act-n"><Icon name="clock" size={12} /><span>{when}</span><b>{a.name}</b></div>)}
            {inst.goal && (
              <label className="act-ap" title="When the daily review finds work Noctus can do itself, it starts it">
                <input type="checkbox" checked={autopilot} onChange={e => toggle(e.target.checked)} />Autopilot
              </label>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
