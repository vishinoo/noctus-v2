/**
 * Life: what Grove remembers, read back as a morning briefing, a
 * follow-through list and answers with sources. Backend/routes/life.js.
 *
 * The ledger comes from Grove on their Mac (lib/groveLink.js); this page keeps
 * nothing. Every claim on it points at the record it came from, because a
 * memory someone has to double-check is a memory they stop using.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { fetchLedger, cachedLedger } from '../lib/groveLink.js';
import { SAMPLE_LEDGER } from '../lib/sampleLedger.js';

const SEEN = 'noctus.life.briefedAt';

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
function dueLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.round((d - Date.now()) / 86_400_000);
  if (days < 0) return `was due ${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`;
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  return `due ${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`;
}

/** Text with [id] citations turned into numbered marks that point into `sources`. */
function Cited({ text, sources, onPick }) {
  const order = sources.map(s => s.id);
  const parts = String(text || '').split(/(\[[nefgswd]:[^\]\s,]+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\[([nefgswd]:[^\]\s,]+)\]$/);
        if (!m) return <React.Fragment key={i}>{p}</React.Fragment>;
        const n = order.indexOf(m[1]);
        if (n < 0) return null;
        return <button key={i} className="cite" onClick={() => onPick?.(m[1])} aria-label={`Source ${n + 1}`}>{n + 1}</button>;
      })}
    </>
  );
}

function Sources({ sources, focus }) {
  if (!sources?.length) return null;
  return (
    <ol className="srcs">
      {sources.map((s, i) => (
        <li key={s.id} className={focus === s.id ? 'on' : ''}>
          <span className="n">{i + 1}</span>
          <div className="grow">
            <div className="t">{s.title}{s.url && <a href={s.url} target="_blank" rel="noreferrer"> <Icon name="link" /></a>}</div>
            {s.text && s.text !== s.title && <div className="m">{s.text}</div>}
          </div>
          <span className="w">{s.type} · {when(s.at)}</span>
        </li>
      ))}
    </ol>
  );
}

function Briefing({ ledger }) {
  const [data, setData] = useState(null);
  const [focus, setFocus] = useState(null);
  useEffect(() => {
    let live = true;
    const since = localStorage.getItem(SEEN) || undefined;
    api.post('/life/briefing', { ledger, since })
      .then(({ data }) => { if (live) { setData(data); localStorage.setItem(SEEN, data.at); } })
      .catch(e => live && setData({ error: e.response?.data?.error || 'The briefing did not load.' }));
    return () => { live = false; };
  }, [ledger]);
  if (!data) return <section className="lf-card lf-brief"><div className="lf-wait">Reading what Grove remembers…</div></section>;
  if (data.error) return <section className="lf-card lf-brief"><div className="lf-wait">{data.error}</div></section>;
  return (
    <section className="lf-card lf-brief">
      {data.summary
        ? <p className="lf-lede"><Cited text={data.summary} sources={data.sources} onPick={setFocus} /></p>
        : <p className="lf-lede quiet">{data.attention.length ? 'Here is what needs you.' : 'Nothing is pressing. Everything you owe is on track.'}</p>}
      <Sources sources={data.sources} focus={focus} />
      <div className="lf-cols">
        <div>
          <h3>Needs attention</h3>
          {data.attention.length === 0 && <div className="lf-none">Nothing overdue, nothing waiting.</div>}
          {data.attention.map(a => (
            <div key={a.id} className={`lf-att ${a.kind.replace(' ', '-')}`}>
              <span className="dot" />
              <div className="grow"><div className="t">{a.text}</div>
                <div className="m">{a.kind}{a.due ? ` · ${dueLabel(a.due)}` : ''}{a.count ? ` · ${a.count} times` : ''}{a.since ? ` · since ${when(a.since)}` : ''}{a.who?.length ? ` · ${a.who.join(', ')}` : ''}</div></div>
            </div>
          ))}
        </div>
        <div>
          <h3>What changed</h3>
          {data.changed.length === 0 && <div className="lf-none">Nothing new since you last looked.</div>}
          {data.changed.map(c => (
            <div key={c.id} className="lf-chg"><span className="w">{when(c.at)}</span><span className="grow">{c.text}</span></div>
          ))}
          {data.matters.length > 0 && <>
            <h3 className="sp">What you are working towards</h3>
            {data.matters.map(g => <div key={g.id} className="lf-goal"><Icon name="target" />{g.text}</div>)}
          </>}
        </div>
      </div>
    </section>
  );
}

function Promise_({ p, ledger }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  async function write() {
    setBusy(true);
    try { const { data } = await api.post('/life/draft', { ledger, id: p.id }); setDraft(data.draft); }
    catch (e) { toast.error(e.response?.data?.error || 'Could not write it just now.'); }
    finally { setBusy(false); }
  }
  return (
    <div className={`lf-pr ${p.status.replace(' ', '-')}`}>
      <div className="lf-pr-h">
        <span className="st">{p.status}</span>
        <div className="grow">
          <div className="t">{p.title}</div>
          <div className="m">
            {p.who.length ? `${p.who.join(', ')} · ` : ''}promised {when(p.madeAt)}{p.due ? ` · ${dueLabel(p.due)}` : ''}
          </div>
          <div className="ev">
            {p.lastMention ? <span><Icon name="clock" />Last came up {when(p.lastMention.at)}: {p.lastMention.title}</span> : <span><Icon name="clock" />Not mentioned since</span>}
            {p.draft && <a href={p.draft.url} target="_blank" rel="noreferrer"><Icon name="file" />Draft exists: {p.draft.title}</a>}
          </div>
        </div>
        <button className="btn g sm" onClick={draft ? () => setDraft(null) : write} disabled={busy}>
          <Icon name="pen" />{busy ? 'Writing…' : draft ? 'Hide' : 'Help me deliver'}
        </button>
      </div>
      {draft && (
        <div className="lf-draft">
          <pre>{draft}</pre>
          <button className="btn w sm" onClick={() => { navigator.clipboard.writeText(draft); toast.success('Copied'); }}><Icon name="copy" />Copy</button>
        </div>
      )}
    </div>
  );
}

function FollowThrough({ ledger }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.post('/life/follow', { ledger }).then(({ data }) => setData(data)).catch(() => setData({ owed: [], kept: [], error: true }));
  }, [ledger]);
  return (
    <section className="lf-card">
      <div className="lf-h"><h2>Follow-through</h2><span className="c">{data ? `${data.owed.length} open` : ''}</span></div>
      {!data && <div className="lf-wait">Checking what you owe…</div>}
      {data?.owed.length === 0 && <div className="lf-none">You have no open promises. When you tell someone you will do something, it lands here.</div>}
      {data?.owed.map(p => <Promise_ key={p.id} p={p} ledger={ledger} />)}
      {data?.kept.length > 0 && (
        <details className="lf-kept"><summary>Kept in the last two weeks ({data.kept.length})</summary>
          {data.kept.map(k => <div key={k.id} className="lf-chg"><Icon name="check" /><span className="grow">{k.title}</span><span className="w">{when(k.at)}</span></div>)}
        </details>
      )}
    </section>
  );
}

const SUGGESTIONS = ['What am I forgetting?', 'Which companies have I contacted?', 'What did I decide last month?', 'What do I owe people this week?'];

function Ask({ ledger }) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [thread, setThread] = useState([]);
  const [focus, setFocus] = useState(null);
  async function ask(question) {
    const text = (question ?? q).trim();
    if (!text || busy) return;
    setBusy(true); setQ('');
    try {
      const { data } = await api.post('/life/ask', { ledger, question: text });
      setThread(t => [{ q: text, ...data }, ...t].slice(0, 6));
    } catch (e) { toast.error(e.response?.data?.error || 'That did not go through.'); }
    finally { setBusy(false); }
  }
  return (
    <section className="lf-card lf-ask">
      <div className="lf-h"><h2>Ask about your life</h2></div>
      <form onSubmit={e => { e.preventDefault(); ask(); }} className="lf-q">
        <Icon name="search" />
        <input className="grow" value={q} onChange={e => setQ(e.target.value)} placeholder="What did I decide about the supplier?" aria-label="Ask about your life" />
        <button className="btn w sm" disabled={busy || !q.trim()}>{busy ? 'Looking…' : 'Ask'}</button>
      </form>
      {thread.length === 0 && (
        <div className="lf-sugg">{SUGGESTIONS.map(s => <button key={s} className="btn g sm" onClick={() => ask(s)} disabled={busy}>{s}</button>)}</div>
      )}
      {thread.map((a, i) => (
        <div key={i} className="lf-ans">
          <div className="lf-aq">{a.q}</div>
          <p><Cited text={a.answer} sources={a.sources} onPick={setFocus} /></p>
          {a.degraded && <div className="lf-none">The model did not answer; these are the closest records.</div>}
          <Sources sources={a.sources} focus={focus} />
        </div>
      ))}
    </section>
  );
}

export default function Life() {
  const [state, setState] = useState(() => {
    const c = cachedLedger();
    return c ? { ledger: c.ledger, phone: c.phone, got: c.got } : null;
  });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!state);
  const load = useCallback(async (force) => {
    setLoading(true); setError(null);
    try { const r = await fetchLedger({ force }); setState({ ledger: r.ledger, phone: r.phone, got: r.got }); }
    catch (e) { setError(e); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { if (!state) load(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ledger = state?.ledger;
  const counts = useMemo(() => ledger && {
    people: (ledger.people || []).filter(p => p.kind === 'person').length,
    episodes: (ledger.episodes || []).length,
  }, [ledger]);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="page life">
      <div className="page-h">
        <div>
          <h1>{today}</h1>
          <p>
            {state?.sample ? 'Sample life, so you can see how it works.' :
              ledger ? `From Grove on your Mac · ${counts.people} people · ${counts.episodes} moments · updated ${when(ledger.at)}` :
                'What Grove remembers, read back'}
          </p>
        </div>
        <div className="lf-acts">
          {state?.sample && <button className="btn g sm" onClick={() => { setState(null); load(true); }}>Use my own</button>}
          <button className="btn g sm" onClick={() => load(true)} disabled={loading}><Icon name="refresh" />{loading ? 'Asking your Mac…' : 'Refresh'}</button>
        </div>
      </div>

      {!ledger && loading && <div className="lf-card lf-wait">Asking Grove on your Mac…</div>}
      {!ledger && !loading && error && (
        <div className="lf-card lf-empty">
          <Icon name="link" />
          <div className="grow">
            <div className="t">{error.message}</div>
            <div className="m">Grove keeps your memory on your phone and your Mac. Noctus reads it from the Mac while you look, and keeps none of it.</div>
          </div>
          <button className="btn w sm" onClick={() => load(true)}>Try again</button>
          <button className="btn g sm" onClick={() => setState({ ledger: SAMPLE_LEDGER(), sample: true })}>See a sample</button>
        </div>
      )}

      {ledger && (
        <div className="lf-grid">
          <div className="lf-main">
            <Briefing ledger={ledger} />
            <FollowThrough ledger={ledger} />
          </div>
          <div className="lf-side">
            <Ask ledger={ledger} />
          </div>
        </div>
      )}
    </div>
  );
}
