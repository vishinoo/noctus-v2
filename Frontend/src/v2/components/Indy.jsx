/**
 * Indy — the assistant beside every screen. It works like a worker, not a
 * chatbot: one message can ask for several things, and Indy plans them, does
 * them one by one through the user's apps (commands, agents, lists, the
 * dashboard, goals), checks the results and adds steps when something is
 * still missing. The panel shows its thinking in a line or two and a live task
 * list, the way a person would narrate a job (Backend/engine/worker.js).
 *
 * Messages sent while Indy is working wait in a queue and run next.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, IndyGlyph } from '../lib/icons.jsx';
import { runIndy } from '../lib/indyStream.js';
import { useV2, sendToApp } from '../lib/v2store.js';

/**
 * What to say when a message fails. A bare transport error means the server
 * didn't answer at all, usually because it's restarting; the server's own
 * errors are already written for people.
 */
function friendlyError(err) {
  const m = String(err?.message || '');
  if (err?.partial) return 'Indy was interrupted partway through. The steps marked done are done; try again for the rest.';
  if (!err?.status || /^Request failed with status code|Network Error|Failed to fetch|timeout/i.test(m)) {
    return 'Indy couldn’t be reached just now. The server may be restarting. Try again in a moment.';
  }
  if (err.status === 429) return 'Too many messages at once. Wait a few seconds, then try again.';
  return m || 'Something went wrong on Indy’s side.';
}

// Worth trying again on its own, before any step ran: no answer at all, a
// timeout, a rate limit, or the AI being busy. Never once steps have run
// (they'd run twice), and never for credits, plan limits or rejected messages.
const retryable = (err) => !err?.partial && (!err?.status || [408, 425, 429, 500, 502, 503, 504].includes(err.status));
const RETRY_WAITS = [1500, 4000, 8000];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const uid = () => Math.random().toString(36).slice(2, 9);

const NAV = { explore: '/explore', home: '/home', apps: '/apps', billing: '/settings?section=billing', settings: '/settings', integrations: '/settings?section=integrations' };

function TaskIcon({ status }) {
  if (status === 'running') return <span className="spin" />;
  if (status === 'done' || status === 'verified') return <span className="ti ok"><Icon name="check" size={11} /></span>;
  if (status === 'blocked') return <span className="ti part"><Icon name="alert" size={11} /></span>;
  if (status === 'failed') return <span className="ti bad"><Icon name="x" size={11} /></span>;
  return <span className="ti wait" />;
}

/** One run: Indy's thinking and its task list, live. */
function Run({ m, onOpenOutput }) {
  const [showThinking, setShowThinking] = useState(false);
  const done = m.tasks.filter(t => t.status === 'done' || t.status === 'verified').length;
  const latest = m.thinking.at(-1);
  return (
    <div className="msg run">
      {latest && (
        <button className="think" onClick={() => setShowThinking(s => !s)} aria-expanded={showThinking}>
          <Icon name="bulb" size={12} />
          <span className="tt">{showThinking ? m.thinking.join(' ') : latest}</span>
          {m.thinking.length > 1 && <Icon name="down" size={11} style={{ transform: showThinking ? 'rotate(180deg)' : 'none' }} />}
        </button>
      )}
      {!latest && m.live && <div className="think"><span className="spin" /><span className="tt">Thinking…</span></div>}
      {m.tasks.length > 0 && (
        <div className="tasks">
          <div className="th">{m.live ? `Working · ${done} of ${m.tasks.length}` : `${done} of ${m.tasks.length} done`}</div>
          {m.tasks.map((t, i) => (
            <div key={i} className={`task ${t.status}${t.outputId ? ' clk' : ''}`} onClick={t.outputId ? () => onOpenOutput(t) : undefined}>
              <TaskIcon status={t.status} />
              <div className="grow">
                <div className="tl">{t.title}{t.status === 'verified' && <span className="vf">Verified</span>}{t.status === 'blocked' && <span className="vf bl">Needs you</span>}</div>
                {(t.evidence || t.note) && t.status !== 'running' && <div className="tn">{t.status === 'verified' || t.status === 'blocked' || t.status === 'failed' ? t.evidence || t.note : t.note}</div>}
              </div>
              {t.outputId && <Icon name="chev" size={12} className="go" />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Indy() {
  const navigate = useNavigate();
  const { indyOpen, setIndyOpen, indyLog, pushIndy, updateIndy, current, refreshMyApps } = useV2();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState([]);
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [indyLog, busy, indyOpen, queue]);
  useEffect(() => { if (indyOpen) inputRef.current?.focus(); }, [indyOpen]);
  const indyDraft = useV2(s => s.indyDraft);
  useEffect(() => {
    if (indyDraft == null) return;
    setText(indyDraft); useV2.setState({ indyDraft: null });
    setTimeout(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange?.(el.value.length, el.value.length); } }, 30);
  }, [indyDraft]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') setIndyOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setIndyOpen]);

  // What runs on screen: opening things, going places, building a new app.
  function act(a) {
    const here = useV2.getState().current;
    if (a.type === 'open' && here) sendToApp({ type: 'open', target: a.target, agent: a.agent });
    else if (a.type === 'build_app' && a.prompt) navigate(`/build?prompt=${encodeURIComponent(a.prompt)}`);
    else if (a.type === 'navigate') {
      if (a.to === 'app' && a.instanceId) navigate(`/apps/${a.instanceId}`);
      else if (NAV[a.to]) navigate(NAV[a.to]);
    }
  }

  const patchRun = (id, fn) => updateIndy(l => l.map(m => (m.id === id ? fn(m) : m)));

  function onEvent(id, e) {
    if (e.type === 'thinking') patchRun(id, m => ({ ...m, thinking: [...m.thinking, e.text] }));
    else if (e.type === 'plan') patchRun(id, m => ({ ...m, tasks: e.tasks.map((t, i) => ({ ...(m.tasks[i] || {}), title: t.title, status: m.tasks[i]?.status || t.status })) }));
    else if (e.type === 'task') {
      if (e.needsProfile) window.dispatchEvent(new CustomEvent('v2:needs-profile', { detail: { missing: e.needsProfile } }));
      patchRun(id, m => ({ ...m, started: true, tasks: m.tasks.map((t, i) => (i === e.i ? { ...t, status: e.status, note: e.note || t.note, evidence: e.evidence || t.evidence, outputId: e.outputId || t.outputId, instanceId: e.instanceId || t.instanceId } : t)) }));
    } else if (e.type === 'view') {
      // The open app redraws as each step changes it.
      if (e.instanceId === useV2.getState().current?.instanceId) sendToApp({ type: 'view', view: e.view, keepMode: true });
    } else if (e.type === 'client') act(e.action);
    else if (e.type === 'reply') pushIndy({ role: 'assistant', content: e.text });
    else if (e.type === 'error') throw Object.assign(new Error(e.message), { status: e.status, fromServer: true });
  }

  async function ask(message, { retry = false } = {}) {
    const q = message.trim();
    if (!q) return;
    const log = useV2.getState().indyLog;
    // History for the model: only real turns, never errors, runs or notes.
    const history = log.filter(m => m.role === 'user' || m.role === 'assistant').slice(-8);
    if (retry) updateIndy(l => l.filter(m => !(m.role === 'error' && m.retry === q)));
    else pushIndy({ role: 'user', content: q });
    setBusy(true);
    const here = useV2.getState().current;
    const id = uid();
    pushIndy({ role: 'run', id, thinking: [], tasks: [], live: true });
    try {
      for (let attempt = 0; ; attempt++) {
        let started = false;
        try {
          await runIndy({
            message: q, instanceId: here?.instanceId || null,
            history: retry ? history.slice(0, -1) : history,   // on a retry, the message itself is already the last turn
            context: here ? { where: here.where, agent: here.agent, outputId: here.outputId } : null,
          }, (e) => { if (e.type === 'task') started = true; onEvent(id, e); });
          break;
        } catch (err) {
          if (started) err.partial = true;
          if (attempt >= RETRY_WAITS.length || !retryable(err)) throw err;
          patchRun(id, m => ({ ...m, thinking: [...m.thinking, attempt ? 'Still trying…' : 'That didn’t go through. Trying again…'] }));
          await sleep(RETRY_WAITS[attempt]);
        }
      }
    } catch (err) {
      pushIndy({ role: 'error', content: friendlyError(err), retry: q });
    } finally {
      patchRun(id, m => ({ ...m, live: false }));
      setBusy(false);
      refreshMyApps?.();
    }
  }

  // The queue: what was sent while Indy was busy runs next, in order.
  useEffect(() => {
    if (busy || !queue.length) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    ask(next);
  }, [busy, queue]);   // eslint-disable-line react-hooks/exhaustive-deps

  function submit(q) {
    const t = q.trim();
    if (!t) return;
    setText('');
    if (busy) setQueue(list => [...list, t]); else ask(t);
  }

  const openOutput = (t) => {
    if (t.instanceId && t.instanceId !== useV2.getState().current?.instanceId) navigate(`/apps/${t.instanceId}`);
    setTimeout(() => sendToApp({ type: 'open', target: 'output', outputId: t.outputId }), t.instanceId === useV2.getState().current?.instanceId ? 0 : 600);
  };

  // Suggestions for where you are. "prefill" ones start a sentence for you to finish.
  const WHERE_LABEL = { dashboard: 'Dashboard', agents: 'Agents', integrations: 'Integrations', files: 'Uploads & files', commands: 'Commands', sharing: 'Sharing' };
  const quick = !current ? [
    { t: 'What can I build?' }, { t: 'What needs my attention across my apps?' }, { t: 'Build me a system for ', prefill: true },
  ] : current.outputId ? [
    { t: 'Explain this result simply' }, { t: 'Turn this into my plan' }, { t: 'Change this: ', prefill: true },
  ] : current.where === 'agents' ? (current.agent ? [
    { t: `Change ${current.agent}: `, prefill: true }, { t: `Fill in what ${current.agent} still needs` }, { t: `Make ${current.agent} run every day at `, prefill: true },
  ] : [{ t: 'Add a worker that ', prefill: true }, { t: 'Which agent does what?' }]) : current.where === 'files' ? [
    { t: 'Which uploads go where?' }, { t: 'Add an upload category for ', prefill: true },
  ] : current.where === 'integrations' ? [
    { t: 'What should I connect?' }, { t: 'Add the integrations this app needs' },
  ] : [
    { t: 'What should I do today?' }, { t: 'How am I tracking?' }, { t: 'Add a worker that ', prefill: true }, { t: 'Change this dashboard: ', prefill: true },
  ];
  const pickQuick = (q) => { if (q.prefill) { setText(q.t); inputRef.current?.focus(); } else submit(q.t); };

  if (!indyOpen) {
    return (
      <button className="v2-indy-fab" onClick={() => setIndyOpen(true)}>
        <IndyGlyph size={30} />{busy ? 'Indy is working…' : 'Ask Indy'}
      </button>
    );
  }
  return (
    <div className="v2-indy">
      <div className="ih">
        <IndyGlyph size={32} />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700 }}>Indy</div>
          <div style={{ fontSize: 11.5, color: 'var(--v-dim)' }}>{current ? `Working in ${current.name}` : 'Works across all your apps'}</div>
        </div>
        <button className="btn g icon" onClick={() => setIndyOpen(false)} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div className="msgs" ref={boxRef}>
        {!indyLog.length && (
          <div className="msg in">{current
            ? `I can see you’re in ${current.name}. Tell me everything you want done (log things, change the plan, add a worker, run an agent) and I’ll do it step by step.`
            : 'Hi, I’m Indy. Tell me what you’re trying to get done: I can build an app for it, or do the work in the apps you have.'}</div>
        )}
        {indyLog.map((m, i) => m.role === 'error' ? (
          <div key={i} className="msg err" role="alert">
            <div className="eh"><Icon name="alert" size={13} />Error</div>
            <div>{m.content}</div>
            <div className="ea">
              <button className="btn g sm" onClick={() => ask(m.retry, { retry: true })} disabled={busy}><Icon name="refresh" />Try again</button>
              <button className="btn g sm" onClick={() => { setText(m.retry); updateIndy(l => l.filter((_, j) => j !== i)); inputRef.current?.focus(); }} disabled={busy}>Edit message</button>
            </div>
          </div>
        ) : m.role === 'run' ? (
          (m.thinking.length || m.tasks.length || m.live) ? <Run key={m.id || i} m={m} onOpenOutput={openOutput} /> : null
        ) : (
          <div key={i} className={`msg ${m.role === 'user' ? 'me' : m.role === 'action' ? 'act' : 'in'}`}>
            {m.role === 'action' ? <><Icon name="spark" size={12} style={{ verticalAlign: '-2px', marginRight: 6 }} />{m.content}</> : m.content}
          </div>
        ))}
        {queue.map((q, i) => (
          <div key={`q-${i}`} className="msg me queued">
            {q}
            <button className="qx" onClick={() => setQueue(list => list.filter((_, j) => j !== i))} aria-label="Remove from queue"><Icon name="x" size={10} /></button>
            <div className="qn">Queued: runs when Indy finishes</div>
          </div>
        ))}
      </div>
      {current && <div className="ictx"><Icon name="spark" size={12} />Working on <b>{current.name}</b> · {current.outputId ? 'the open result' : current.agent ? current.agent : WHERE_LABEL[current.where] || 'Dashboard'}</div>}
      <div className="iq">{quick.map(q => <button key={q.t} onClick={() => pickQuick(q)}>{q.prefill ? `${q.t.trim()}…` : q.t}</button>)}</div>
      <form onSubmit={e => { e.preventDefault(); submit(text); }}>
        <input ref={inputRef} className="field" value={text} onChange={e => setText(e.target.value)} placeholder={busy ? 'Add another request…' : 'Ask Indy to do anything…'} />
        <button className="btn w sm" disabled={!text.trim()}>{busy ? 'Queue' : 'Send'}</button>
      </form>
    </div>
  );
}
