/**
 * Indy — the assistant beside every screen. Knows which app is open (the app
 * page registers itself in the v2 store) and can act: run one of that app's
 * commands, change its dashboard (the server applies the edit and sends back
 * the new view), open part of it, build a new app, or navigate. The server decides
 * what to do (routes/apps.js /indy); this carries it out.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, IndyGlyph } from '../lib/icons.jsx';
import { appsApi } from '../lib/appsApi.js';
import { useV2, sendToApp } from '../lib/v2store.js';

/**
 * What to say when a message fails. A bare transport error ("Request failed
 * with status code 500", "Network Error") means the server didn't answer at
 * all, usually because it's restarting; the server's own errors are already
 * written for people.
 */
function friendlyError(err) {
  const m = String(err?.message || '');
  if (!err?.status || /^Request failed with status code|Network Error|timeout/i.test(m)) {
    return 'Indy couldn’t be reached just now. The server may be restarting. Try again in a moment.';
  }
  if (err.status === 429) return 'Too many messages at once. Wait a few seconds, then try again.';
  return m || 'Something went wrong on Indy’s side.';
}

// Worth trying again on its own: no answer at all (restarting, network), a
// timeout, a rate limit, or the server/AI being busy. Not: out of credits,
// a plan limit, or a message the server rejected.
const retryable = (err) => !err?.status || [408, 425, 429, 500, 502, 503, 504].includes(err.status);
const RETRY_WAITS = [1500, 4000];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const NAV = { explore: '/explore', home: '/home', apps: '/apps', billing: '/settings?section=billing', settings: '/settings', integrations: '/settings?section=integrations' };

export default function Indy() {
  const navigate = useNavigate();
  const { indyOpen, setIndyOpen, indyLog, pushIndy, updateIndy, current } = useV2();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyNote, setBusyNote] = useState('Thinking…');
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [indyLog, busy, indyOpen]);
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

  function act(a) {
    if (a.type === 'run_command' && current) {
      pushIndy({ role: 'action', content: `Running ${a.command} in ${current.name}` });
      sendToApp({ type: 'run_command', command: a.command, source: 'indy' });
    } else if (a.type === 'view' && current) {
      pushIndy({ role: 'action', content: `Updated ${current.name}’s dashboard` });
      sendToApp({ type: 'view', view: a.view });
    } else if (a.type === 'open' && current) {
      sendToApp({ type: 'open', target: a.target, agent: a.agent });
    } else if (a.type === 'build_app' && a.prompt) {
      pushIndy({ role: 'action', content: 'Building the app' });
      navigate(`/build?prompt=${encodeURIComponent(a.prompt)}`);
    } else if (a.type === 'navigate' && NAV[a.to]) {
      navigate(NAV[a.to]);
    }
  }

  // `retry` resends a message that failed: its bubble is already there, and the
  // error under it is replaced by the new attempt.
  async function ask(message, { retry = false } = {}) {
    const q = message.trim();
    if (!q || busy) return;
    if (!retry) setText('');
    const log = useV2.getState().indyLog;
    // History for the model: only real turns, never errors or action notes.
    const history = log.filter(m => m.role === 'user' || m.role === 'assistant').slice(-8);
    if (retry) updateIndy(l => l.filter(m => !(m.role === 'error' && m.retry === q)));
    else pushIndy({ role: 'user', content: q });
    setBusy(true);
    setBusyNote('Thinking…');
    try {
      // Hiccups are retried quietly (keeps "Thinking…" up); only a lasting failure shows an error.
      for (let attempt = 0; ; attempt++) {
        try {
          const { reply, actions = [] } = await appsApi.indy(q, current?.instanceId, retry ? history.slice(0, -1) : history, current ? { where: current.where, agent: current.agent, outputId: current.outputId } : null);
          pushIndy({ role: 'assistant', content: reply });
          actions.forEach(act);
          break;
        } catch (err) {
          if (attempt >= RETRY_WAITS.length || !retryable(err)) throw err;
          setBusyNote('Still working…');
          await sleep(RETRY_WAITS[attempt]);
        }
      }
    } catch (err) {
      pushIndy({ role: 'error', content: friendlyError(err), retry: q });
    } finally {
      setBusy(false);
    }
  }

  // Suggestions for where you are. "prefill" ones start a sentence for you to finish.
  const WHERE_LABEL = { dashboard: 'Dashboard', agents: 'Agents', integrations: 'Integrations', files: 'Uploads & files', commands: 'Commands', sharing: 'Sharing' };
  const quick = !current ? [
    { t: 'What can I build?' }, { t: 'Show me popular apps' }, { t: 'Build me a study system' },
  ] : current.outputId ? [
    { t: 'Explain this result simply' }, { t: 'Turn this into a quiz' }, { t: 'Change this: ', prefill: true },
  ] : current.where === 'agents' ? (current.agent ? [
    { t: `Change ${current.agent}: `, prefill: true }, { t: `Fill in what ${current.agent} still needs` }, { t: `Make ${current.agent} run every day at `, prefill: true }, { t: `What does ${current.agent} do, step by step?` },
  ] : [{ t: 'Add an agent that ', prefill: true }, { t: 'Which agent does what?' }]) : current.where === 'files' ? [
    { t: 'Which uploads go where?' }, { t: 'Add an upload category for ', prefill: true },
  ] : current.where === 'integrations' ? [
    { t: 'What should I connect?' }, { t: 'Add the integrations this app needs' },
  ] : [
    { t: 'Change this dashboard: ', prefill: true }, { t: 'Add a chart of ', prefill: true }, { t: 'What can this app do?' },
  ];
  const pickQuick = (q) => { if (q.prefill) { setText(q.t); inputRef.current?.focus(); } else ask(q.t); };

  if (!indyOpen) {
    return (
      <button className="v2-indy-fab" onClick={() => setIndyOpen(true)}>
        <IndyGlyph size={30} />Ask Indy
      </button>
    );
  }
  return (
    <div className="v2-indy">
      <div className="ih">
        <IndyGlyph size={32} />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700 }}>Indy</div>
          <div style={{ fontSize: 11.5, color: 'var(--v-dim)' }}>{current ? `Working in ${current.name}` : 'Your guide to Noctus'}</div>
        </div>
        <button className="btn g icon" onClick={() => setIndyOpen(false)} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div className="msgs" ref={boxRef}>
        {!indyLog.length && (
          <div className="msg in">{current
            ? `I can see you’re in ${current.name}. Tell me what to change (the dashboard, an agent, uploads) and I’ll do it, or ask me to run something.`
            : 'Hi, I’m Indy. Tell me what you’re trying to get done and I’ll build it or find an app for it.'}</div>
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
        ) : (
          <div key={i} className={`msg ${m.role === 'user' ? 'me' : m.role === 'action' ? 'act' : 'in'}`}>
            {m.role === 'action' ? <><Icon name="spark" size={12} style={{ verticalAlign: '-2px', marginRight: 6 }} />{m.content}</> : m.content}
          </div>
        ))}
        {busy && <div className="msg in" style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--v-dim)' }}><span className="spin" />{busyNote}</div>}
      </div>
      {current && <div className="ictx"><Icon name="spark" size={12} />Working on <b>{current.name}</b> · {current.outputId ? 'the open result' : current.agent ? current.agent : WHERE_LABEL[current.where] || 'Dashboard'}</div>}
      <div className="iq">{quick.map(q => <button key={q.t} onClick={() => pickQuick(q)}>{q.prefill ? `${q.t.trim()}…` : q.t}</button>)}</div>
      <form onSubmit={e => { e.preventDefault(); ask(text); }}>
        <input ref={inputRef} className="field" value={text} onChange={e => setText(e.target.value)} placeholder="Ask Indy…" />
        <button className="btn w sm" disabled={busy || !text.trim()}>Send</button>
      </form>
    </div>
  );
}
