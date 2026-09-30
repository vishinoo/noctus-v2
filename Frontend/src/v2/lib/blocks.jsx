/**
 * Rich blocks inside agent outputs. An agent given a format (see the backend's
 * data/apps/workflows.js FORMATS) writes a fenced block of JSON; the Markdown
 * renderer hands it here and it becomes something to use:
 *
 *   noctus-quiz        one question at a time: pick, see right/wrong and why, score at the end
 *   noctus-flashcards  flip cards
 *   noctus-chart       bar / line / donut chart
 *   noctus-events      dated items with an "Add to calendar" button (.ics fallback)
 *   noctus-checklist   tick-off steps, remembered per output
 *   noctus-interview   practice questions: answer in your words, get a score, fixes and a stronger version
 *   noctus-email       an email to the person it's for: edit it, then Send (or open in your mail app)
 *   noctus-slack       a message for a channel: edit it, then Post
 *
 * A block that doesn't parse falls back to showing its text as code, so a
 * malformed reply is never lost. `ctx.compact` is the dashboard's preview:
 * interactive blocks show a summary there and open in the viewer.
 */
import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Icon } from './icons.jsx';
import { appsApi } from './appsApi.js';
import { sendToApp } from './v2store.js';

function parse(raw) {
  const t = String(raw || '').trim();
  try { return JSON.parse(t); } catch { /* try a light repair */ }
  try { return JSON.parse(t.replace(/,\s*([}\]])/g, '$1')); } catch { /* a reply cut off mid-block */ }
  return salvage(t);
}

/**
 * A reply that ran out of room mid-block: keep everything up to the last
 * complete item and close the brackets that are still open, so a week plan
 * missing its last day still shows the other six.
 */
function salvage(t) {
  for (let end = t.lastIndexOf('}'); end > 0; end = t.lastIndexOf('}', end - 1)) {
    const head = t.slice(0, end + 1);
    const stack = [];
    let inStr = false, esc = false;
    for (const ch of head) {
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') stack.push(ch);
      else if (ch === '}' || ch === ']') stack.pop();
    }
    if (inStr) continue;
    const closed = head + stack.reverse().map(c => (c === '{' ? '}' : ']')).join('');
    try { return JSON.parse(closed); } catch { /* try an earlier cut */ }
  }
  return null;
}

export const SERIES = ['var(--app-accent, #5b8aff)', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#06b6d4'];
const str = (v) => (v === null || v === undefined ? '' : String(v));

// ── Quiz ──────────────────────────────────────────────────────────────────────
function Quiz({ data, ctx }) {
  const qs = useMemo(() => (Array.isArray(data.questions) ? data.questions : [])
    .filter(q => q && q.q && Array.isArray(q.choices) && q.choices.length >= 2)
    .map(q => ({ ...q, answer: Math.min(Math.max(Number(q.answer) || 0, 0), q.choices.length - 1) })), [data]);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState(null);
  const [log, setLog] = useState([]);   // [{ i, picked, right }]
  // The first finished attempt is saved to the app (a scores list, when it has one),
  // so the next plan works from how it actually went.
  const [saved, setSaved] = useState(!!ctx.acted?.[`score:${ctx.index || 0}`]);
  const finished = qs.length > 0 && log.length === qs.length;
  useEffect(() => {
    if (!finished || saved || ctx.compact || !ctx.instanceId || !ctx.outputId) return;
    setSaved(true);
    const right = log.filter(x => x.right).length;
    appsApi.act(ctx.instanceId, ctx.outputId, 'score', ctx.index || 0, { score: right, total: qs.length, title: str(data.title) || 'Quiz', missed: log.filter(x => !x.right).map(x => str(qs[x.i].q).slice(0, 120)) })
      .then(({ acted, view }) => {
        ctx.onActed?.(acted);
        const note = acted?.[`score:${ctx.index || 0}`]?.note;
        if (view) sendToApp({ type: 'view', view, keepMode: true });
        if (note) toast.success(note);
      }).catch(() => {});
  }, [finished]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!qs.length) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="quiz" />{qs.length}-question quiz. Open it to take it one question at a time.</div>;

  const done = log.length === qs.length;
  const score = log.filter(x => x.right).length;
  const q = qs[i];
  const pick = (c) => {
    if (picked !== null) return;
    setPicked(c);
    setLog(l => [...l, { i, picked: c, right: c === q.answer }]);
  };
  const next = () => { setPicked(null); setI(n => n + 1); };
  const restart = () => { setPicked(null); setI(0); setLog([]); };

  if (done && picked === null) {
    const pct = Math.round((score / qs.length) * 100);
    const missed = log.filter(x => !x.right);
    return (
      <div className="blk quiz">
        <div className="qhead"><b>{data.title || 'Quiz'}</b><span>Finished</span></div>
        <div className="qscore">
          <Ring pct={pct} />
          <div><div className="big">{score} / {qs.length}</div><div className="dim">{pct >= 80 ? 'Strong. You know this.' : pct >= 50 ? 'Getting there. Review the ones you missed.' : 'Worth another pass. Start with the explanations below.'}</div></div>
        </div>
        {missed.length > 0 && <div className="qmissed">{missed.map(m => (
          <div key={m.i}><div className="t">{qs[m.i].q}</div><div className="m">Answer: <b>{qs[m.i].choices[qs[m.i].answer]}</b>{qs[m.i].why ? `. ${qs[m.i].why}` : ''}</div></div>
        ))}</div>}
        <button className="btn w sm" onClick={restart}><Icon name="refresh" />Retake</button>
      </div>
    );
  }
  return (
    <div className="blk quiz">
      <div className="qhead"><b>{data.title || 'Quiz'}</b><span>Question {i + 1} of {qs.length} · {score} right</span></div>
      <div className="bar qbar"><i style={{ width: `${(log.length / qs.length) * 100}%` }} /></div>
      <div className="qq">{q.q}</div>
      <div className="qchoices">{q.choices.map((c, ci) => {
        const state = picked === null ? '' : ci === q.answer ? ' right' : ci === picked ? ' wrong' : ' dimmed';
        return (
          <button key={ci} className={`qc${state}`} onClick={() => pick(ci)} disabled={picked !== null}>
            <span className="l">{String.fromCharCode(65 + ci)}</span><span className="grow">{str(c)}</span>
            {picked !== null && ci === q.answer && <Icon name="check" size={14} />}
            {picked !== null && ci === picked && ci !== q.answer && <Icon name="x" size={14} />}
          </button>);
      })}</div>
      {picked !== null && (
        <div className={`qwhy ${picked === q.answer ? 'ok' : 'no'}`}>
          <b>{picked === q.answer ? 'Correct.' : `Not quite. The answer is ${String.fromCharCode(65 + q.answer)}.`}</b> {str(q.why)}
        </div>
      )}
      {picked === null ? <div className="dim qhint">Pick an answer.</div>
        : <button className="btn w sm" onClick={next}>{i + 1 < qs.length ? 'Next question' : 'See your score'}<Icon name="chev" /></button>}
    </div>
  );
}

function Ring({ pct }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" className="ringsvg" aria-label={`${pct}%`}>
      <circle cx="32" cy="32" r={r} className="track" />
      <circle cx="32" cy="32" r={r} className="val" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 32 32)" />
      <text x="32" y="36" textAnchor="middle">{pct}%</text>
    </svg>
  );
}

// ── Flashcards ────────────────────────────────────────────────────────────────
function Flashcards({ data, ctx }) {
  const cards = (Array.isArray(data.cards) ? data.cards : []).filter(c => c && c.front);
  const [i, setI] = useState(0);
  const [flip, setFlip] = useState(false);
  if (!cards.length) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="clip" />{cards.length} flashcards. Open them to study.</div>;
  const go = (d) => { setFlip(false); setI(n => (n + d + cards.length) % cards.length); };
  return (
    <div className="blk cards">
      <div className="qhead"><b>{data.title || 'Flashcards'}</b><span>{i + 1} / {cards.length}</span></div>
      <button className={`fcard${flip ? ' flip' : ''}`} onClick={() => setFlip(f => !f)} aria-label="Flip card">
        <span className="face front"><span className="lab">Front</span>{str(cards[i].front)}</span>
        <span className="face back"><span className="lab">Back</span>{str(cards[i].back)}</span>
      </button>
      <div className="fnav">
        <button className="btn g sm" onClick={() => go(-1)} aria-label="Previous card"><Icon name="back" /></button>
        <span className="dim">Click the card to flip it</span>
        <button className="btn g sm" onClick={() => go(1)} aria-label="Next card"><Icon name="chev" /></button>
      </div>
    </div>
  );
}

// ── Chart ─────────────────────────────────────────────────────────────────────
function fmtN(v, unit) {
  const n = Number(v);
  if (!Number.isFinite(n)) return str(v);
  const s = Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${Math.round(n / 1e3)}k` : n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return unit === '$' ? `$${s}` : unit ? `${s}${unit === '%' ? '%' : ` ${unit}`}` : s;
}

export function ChartBlock({ data }) {
  const labels = (Array.isArray(data.labels) ? data.labels : []).map(str).slice(0, 24);
  const series = (Array.isArray(data.series) ? data.series : []).slice(0, 4)
    .map(s => ({ name: str(s?.name), values: (Array.isArray(s?.values) ? s.values : []).map(Number).slice(0, labels.length) }))
    .filter(s => s.values.some(Number.isFinite));
  if (!labels.length || !series.length) return null;
  const unit = str(data.unit);
  const type = ['line', 'donut', 'bar'].includes(data.type) ? data.type : 'bar';

  if (type === 'donut') {
    const vals = series[0].values.map(v => Math.max(0, v || 0));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    const R = 46, C = 2 * Math.PI * R;
    return (
      <figure className="blk chartb">
        {data.title && <figcaption>{str(data.title)}</figcaption>}
        <div className="donutw">
          <svg viewBox="0 0 120 120" width="150" height="150" role="img" aria-label={str(data.title) || 'Chart'}>
            {vals.map((v, j) => {
              const len = (v / total) * C;
              const el = <circle key={j} cx="60" cy="60" r={R} fill="none" stroke={SERIES[j % SERIES.length]} strokeWidth="18"
                strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 60 60)"><title>{`${labels[j]}: ${fmtN(v, unit)}`}</title></circle>;
              acc += len;
              return el;
            })}
          </svg>
          <div className="legend">{labels.map((l, j) => (
            <div key={j}><i style={{ background: SERIES[j % SERIES.length] }} />{l}<b>{fmtN(vals[j], unit)}</b><span>{Math.round((vals[j] / total) * 100)}%</span></div>
          ))}</div>
        </div>
      </figure>
    );
  }

  const all = series.flatMap(s => s.values).filter(Number.isFinite);
  const max = Math.max(...all, 0), min = Math.min(...all, 0);
  const span = max - min || 1;
  const W = 600, H = 200, pad = 8;
  const y = (v) => H - pad - ((v - min) / span) * (H - pad * 2);
  const step = W / labels.length;
  return (
    <figure className="blk chartb">
      {data.title && <figcaption>{str(data.title)}</figcaption>}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="cb" role="img" aria-label={str(data.title) || 'Chart'}>
        {[0.25, 0.5, 0.75].map(f => <line key={f} x1="0" x2={W} y1={pad + f * (H - pad * 2)} y2={pad + f * (H - pad * 2)} className="grid" />)}
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="axis" />
        {type === 'bar' ? series.map((s, si) => s.values.map((v, j) => {
          const bw = (step * 0.7) / series.length;
          const x = j * step + step * 0.15 + si * bw;
          return Number.isFinite(v) && <rect key={`${si}-${j}`} x={x} width={bw * 0.9} y={Math.min(y(v), y(0))} height={Math.max(Math.abs(y(0) - y(v)), 1)} rx="3" fill={SERIES[si % SERIES.length]}><title>{`${s.name ? `${s.name}, ` : ''}${labels[j]}: ${fmtN(v, unit)}`}</title></rect>;
        })) : series.map((s, si) => (
          <g key={si}>
            <polyline fill="none" stroke={SERIES[si % SERIES.length]} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round"
              points={s.values.map((v, j) => Number.isFinite(v) ? `${j * step + step / 2},${y(v)}` : '').filter(Boolean).join(' ')} />
            {s.values.map((v, j) => Number.isFinite(v) && <circle key={j} cx={j * step + step / 2} cy={y(v)} r="4" fill={SERIES[si % SERIES.length]}><title>{`${s.name ? `${s.name}, ` : ''}${labels[j]}: ${fmtN(v, unit)}`}</title></circle>)}
          </g>
        ))}
      </svg>
      <div className="cbx" style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0,1fr))` }}>{labels.map((l, j) => <span key={j} title={l}>{l}</span>)}</div>
      <div className="legend row">
        {series.length > 1 && series.map((s, si) => <div key={si}><i style={{ background: SERIES[si % SERIES.length] }} />{s.name}</div>)}
        <span className="dim">max {fmtN(max, unit)}</span>
      </div>
    </figure>
  );
}

// ── Calendar events ───────────────────────────────────────────────────────────
const DATE = /^\d{4}-\d{2}-\d{2}$/;
function icsFor(events, title) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const esc = (s) => str(s).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Noctus//Apps//EN', 'CALSCALE:GREGORIAN'];
  events.forEach((e, n) => {
    const d = e.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${stamp}-${n}@noctus`, `DTSTAMP:${stamp}`);
    if (/^\d{1,2}:\d{2}$/.test(e.time || '')) {
      const [hh, mm] = e.time.split(':').map(Number);
      const start = new Date(Date.UTC(+e.date.slice(0, 4), +e.date.slice(5, 7) - 1, +e.date.slice(8, 10), hh, mm));
      const end = new Date(start.getTime() + (Number(e.minutes) || 60) * 60000);
      const f = (x) => x.toISOString().replace(/[-:]/g, '').slice(0, 15);
      lines.push(`DTSTART:${f(start)}`, `DTEND:${f(end)}`);   // floating local time
    } else {
      const next = new Date(`${e.date}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(e.notes || `From ${title}`)}`, 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
function downloadIcs(events, title) {
  const blob = new Blob([icsFor(events, title)], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${String(title || 'plan').replace(/[^\w\- ]+/g, '').trim().slice(0, 40) || 'plan'}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function Events({ data, ctx }) {
  const events = (Array.isArray(data.events) ? data.events : []).filter(e => e && e.title && DATE.test(e.date)).slice(0, 60);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  if (!events.length) return null;
  const when = (e) => {
    const d = new Date(`${e.date}T12:00:00`);
    return { day: d.toLocaleDateString(undefined, { weekday: 'short' }), date: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) };
  };
  async function add() {
    if (!ctx.instanceId || !ctx.outputId) { downloadIcs(events, ctx.title); return; }
    setBusy(true);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const r = await appsApi.addToCalendar(ctx.instanceId, ctx.outputId, events, tz);
      setAdded(true);
      toast.success(`Added ${r.added} to Google Calendar`);
    } catch (e) {
      if (e.status === 409) {
        downloadIcs(events, ctx.title);
        toast.success('Downloaded a calendar file. Open it to add these to any calendar, or connect Google Calendar to add them directly.', { duration: 6000 });
      } else toast.error(e.message);
    } finally { setBusy(false); }
  }
  const [view, setView] = useState('week');
  const [addedOne, setAddedOne] = useState({});
  async function addOne(e, j) {
    if (!ctx.instanceId || !ctx.outputId) { downloadIcs([e], e.title); return; }
    try {
      await appsApi.addToCalendar(ctx.instanceId, ctx.outputId, [e], Intl.DateTimeFormat().resolvedOptions().timeZone);
      setAddedOne(a => ({ ...a, [j]: true })); toast.success(`Added ${e.title}`);
    } catch (err) { if (err.status === 409) downloadIcs([e], e.title); else toast.error(err.message); }
  }
  const timeText = (e) => /^\d{1,2}:\d{2}$/.test(e.time || '') ? `${e.time}${e.minutes ? ` · ${Number(e.minutes)} min` : ''}` : 'Any time';
  // Days in order, each with its items sorted by time: the week view's columns.
  const days = [...new Set(events.map(e => e.date))].sort().map(d => ({ date: d, items: events.map((e, j) => ({ e, j })).filter(x => x.e.date === d).sort((a, b) => String(a.e.time || '99').localeCompare(String(b.e.time || '99'))) }));
  const hue = (t) => `h${[...String(t).toLowerCase().split(/\s+/)[0]].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 5}`;
  const span = days.length > 1 ? `${when(events.find(x => x.date === days[0].date)).date} – ${when(events.find(x => x.date === days[days.length - 1].date)).date}` : when(events[0]).date;

  if (ctx.compact) return (
    <div className="blk events compact">
      <div className="plan-h"><Icon name="cal" /><b>{events.length} planned</b><span className="dim">{span}</span></div>
      <div className="wk mini" style={{ gridTemplateColumns: `repeat(${Math.min(days.length, 7)}, minmax(0,1fr))` }}>{days.slice(0, 7).map(d => (
        <div key={d.date} className="wd"><div className="wdh">{when(d.items[0].e).day}</div>{d.items.slice(0, 3).map(({ e, j }) => <div key={j} className={`wi ${hue(e.title)}`}>{str(e.title)}</div>)}</div>
      ))}</div>
    </div>
  );
  return (
    <div className="blk events">
      <div className="plan-h">
        <Icon name="cal" /><b>Your plan</b><span className="dim">{events.length} {events.length === 1 ? 'item' : 'items'} · {span}</span>
        <div className="seg sm">{[['week', 'Week'], ['list', 'List']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div>
      </div>
      {view === 'week' ? (
        <div className="wk" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(${days.length > 5 ? 120 : 140}px, 1fr))` }}>{days.map(d => {
          const w = when(d.items[0].e);
          return (
            <div key={d.date} className="wd">
              <div className="wdh"><span>{w.day}</span><b>{w.date}</b></div>
              {d.items.map(({ e, j }) => (
                <div key={j} className={`wi ${hue(e.title)}`}>
                  <div className="wt">{timeText(e)}</div>
                  <div className="wn">{str(e.title)}</div>
                  {e.notes && <div className="wm">{str(e.notes)}</div>}
                  <button className="wadd" onClick={() => addOne(e, j)} disabled={added || addedOne[j]} title="Add this one to your calendar" aria-label={`Add ${e.title} to calendar`}><Icon name={added || addedOne[j] ? 'check' : 'plus'} /></button>
                </div>
              ))}
            </div>);
        })}</div>
      ) : (
        <div className="evlist">{events.map((e, j) => {
          const w = when(e);
          return (
            <div className="ev" key={j}>
              <div className="evd"><span>{w.day}</span><b>{w.date}</b></div>
              <div className="grow"><div className="t">{str(e.title)}</div><div className="m">{timeText(e)}{e.notes ? ` · ${str(e.notes)}` : ''}</div></div>
              <button className="btn g sm" onClick={() => addOne(e, j)} disabled={added || addedOne[j]} aria-label={`Add ${e.title} to calendar`}><Icon name={added || addedOne[j] ? 'check' : 'plus'} /></button>
            </div>);
        })}</div>
      )}
      <div className="evact">
        <button className="btn w" onClick={add} disabled={busy || added}><Icon name="cal" />{added ? 'Added to your calendar' : busy ? 'Adding…' : `Add all ${events.length} to calendar`}</button>
        <button className="btn g sm" onClick={() => downloadIcs(events, ctx.title)}><Icon name="download" />.ics file</button>
      </div>
    </div>
  );
}

// ── Practice (interviews, orals, pitches) ─────────────────────────────────────
function Practice({ data, ctx }) {
  const qs = (Array.isArray(data.questions) ? data.questions : []).filter(q => q && q.q).slice(0, 12);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState({});      // i → text
  const [feedback, setFeedback] = useState({});    // i → { score, verdict, strengths, improve, stronger }
  const [busy, setBusy] = useState(false);
  const [showModel, setShowModel] = useState(false);
  if (!qs.length) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="bulb" />{qs.length} practice questions. Open to answer them and get feedback.</div>;
  const q = qs[i];
  const fb = feedback[i];
  const done = Object.keys(feedback).length;
  const avg = done ? (Object.values(feedback).reduce((n, f) => n + f.score, 0) / done).toFixed(1) : null;
  async function check() {
    if (!ctx.instanceId) return;
    setBusy(true);
    try {
      const r = await appsApi.practice(ctx.instanceId, q.q, q.good, answers[i] || '');
      setFeedback(f => ({ ...f, [i]: r }));
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  const go = (n) => { setI(n); setShowModel(false); };
  return (
    <div className="blk practice">
      <div className="qhead"><b>{data.title || 'Practice'}</b><span>Question {i + 1} of {qs.length}{avg ? ` · average ${avg}/5` : ''}</span></div>
      <div className="pdots">{qs.map((_, n) => <button key={n} className={`${n === i ? 'on ' : ''}${feedback[n] ? `s${feedback[n].score}` : answers[n] ? 'wip' : ''}`} onClick={() => go(n)} aria-label={`Question ${n + 1}`} />)}</div>
      {q.type && <span className={`tag ${({ behavioral: 'h1', technical: 'h2', case: 'h4', motivation: 'h3' })[String(q.type).toLowerCase()] || 'nt'}`}>{str(q.type)}</span>}
      <div className="qq">{str(q.q)}</div>
      <textarea className="field pans" rows={6} placeholder="Answer as you would out loud. A few sentences is fine." value={answers[i] || ''}
        onChange={e => setAnswers(a => ({ ...a, [i]: e.target.value }))} disabled={busy} />
      <div className="actf">
        <button className="btn acc" onClick={check} disabled={busy || (answers[i] || '').trim().length < 3}>{busy ? 'Reading your answer…' : fb ? 'Check again' : 'Get feedback'}</button>
        {q.model && <button className="btn g sm" onClick={() => setShowModel(s => !s)}>{showModel ? 'Hide' : 'Show'} a strong answer</button>}
        <span className="grow" />
        {i > 0 && <button className="btn g sm" onClick={() => go(i - 1)} aria-label="Previous question"><Icon name="back" /></button>}
        {i < qs.length - 1 && <button className="btn g sm" onClick={() => go(i + 1)}>Next<Icon name="chev" /></button>}
      </div>
      {showModel && q.model && <div className="pmodel"><b>A strong answer</b><p>{str(q.model)}</p>{q.good && <div className="dim">Covers: {str(q.good)}</div>}</div>}
      {fb && (
        <div className="pfb">
          <div className="pscore"><span className={`sc s${fb.score}`}>{fb.score}<i>/5</i></span><b>{fb.verdict}</b></div>
          <div className="pcols">
            {fb.strengths.length > 0 && <div><div className="ph2 ok">What worked</div><ul>{fb.strengths.map((s, n) => <li key={n}>{s}</li>)}</ul></div>}
            {fb.improve.length > 0 && <div><div className="ph2 fix">Make it stronger</div><ul>{fb.improve.map((s, n) => <li key={n}>{s}</li>)}</ul></div>}
          </div>
          {fb.stronger && <details className="pstrong"><summary>Your answer, rewritten to a 5</summary><p>{fb.stronger}</p>
            <button className="btn g sm" onClick={() => setAnswers(a => ({ ...a, [i]: fb.stronger }))}>Use this as my answer</button></details>}
        </div>
      )}
    </div>
  );
}

// ── Checklist ─────────────────────────────────────────────────────────────────
function Checklist({ data, ctx }) {
  const items = (Array.isArray(data.items) ? data.items : []).map(str).filter(Boolean).slice(0, 40);
  const key = `noctus-check:${ctx.outputId || data.title || ''}`;
  const [done, setDone] = useState(() => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } });
  if (!items.length) return null;
  const toggle = (j) => setDone(d => {
    const next = d.includes(j) ? d.filter(x => x !== j) : [...d, j];
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* per-viewer convenience only */ }
    return next;
  });
  return (
    <div className="blk check">
      <div className="qhead"><b>{data.title || 'Checklist'}</b><span>{done.length} / {items.length} done</span></div>
      <div className="bar qbar"><i style={{ width: `${(done.length / items.length) * 100}%` }} /></div>
      {items.map((it, j) => (
        <label key={j} className={`ck${done.includes(j) ? ' on' : ''}`}>
          <input type="checkbox" checked={done.includes(j)} onChange={() => toggle(j)} disabled={ctx.compact} />
          <span className="box">{done.includes(j) && <Icon name="check" size={11} />}</span><span>{it}</span>
        </label>
      ))}
    </div>
  );
}

// ── Email / Slack: prepared by the agent, sent by you ───────────────────────
function useAction(ctx, kind) {
  const key = `${kind}:${ctx.index || 0}`;
  const [done, setDone] = useState(ctx.acted?.[key] || null);
  const [busy, setBusy] = useState(false);
  async function act(payload, fallback, manual = false) {
    if (!ctx.instanceId || !ctx.outputId) return fallback?.();
    setBusy(true);
    try {
      const { acted, view } = await appsApi.act(ctx.instanceId, ctx.outputId, kind, ctx.index || 0, payload, manual);
      setDone(acted[key]);
      ctx.onActed?.(acted);
      // Sending changed the app's data (an order marked Sent, stock topped up): show it at once.
      if (view) { sendToApp({ type: 'view', view, keepMode: true }); toast.success(acted[key].updates.join(' · '), { duration: 5000 }); }
      return acted[key];
    } catch (e) {
      if (e.notConnected && fallback) { toast(e.message, { icon: '🔌', duration: 6000 }); fallback(); }
      else toast.error(e.message);
    } finally { setBusy(false); }
  }
  return { done, busy, act };
}

function EmailBlock({ data, ctx }) {
  const [to, setTo] = useState(str(data.to));
  const [cc, setCc] = useState(str(data.cc));
  const [subject, setSubject] = useState(str(data.subject));
  const [body, setBody] = useState(str(data.body));
  const { done, busy, act } = useAction(ctx, 'email');
  const [opened, setOpened] = useState(false);   // opened in their mail app: offer "I sent it"
  const who = str(data.toName) || to || 'someone';
  // "Send all" sends each email as it reads on the page, edits included.
  if (ctx.edits) ctx.edits[ctx.index || 0] = { to, cc, subject, body };
  if (!body) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="mail" />Email to {who} ready to send. Open it to check and send.</div>;
  const mailto = () => { setOpened(true); window.location.href = `mailto:${encodeURIComponent(to)}?${cc ? `cc=${encodeURIComponent(cc)}&` : ''}subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`; };
  if (done) return (
    <div className="blk act sent"><div className="acth"><span className="ok"><Icon name="check" /></span><b>Sent to {done.to}</b><span className="dim">{new Date(done.at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span></div>
      <div className="m">{done.subject}</div>
      {done.updates?.length > 0 && <div className="upd">{done.updates.map((u, i) => <span key={i}><Icon name="check" size={11} />{u}</span>)}</div>}</div>
  );
  // What sending will change in the app, in plain words.
  const willChange = (Array.isArray(data.updates) ? data.updates : []).filter(u => u?.collection && u.match).map(u => {
    const [[, v] = []] = Object.entries(u.match);
    const bits = [...Object.entries(u.set || {}).map(([f, x]) => `${f.replace(/_/g, ' ')} → ${x}`), ...Object.entries(u.add || {}).map(([f, x]) => `${f.replace(/_/g, ' ')} ${Number(x) >= 0 ? '+' : ''}${x}`)];
    return bits.length ? `${v}: ${bits.join(', ')}` : null;
  }).filter(Boolean);
  return (
    <div className="blk act email">
      <div className="acth"><Icon name="mail" /><b>Email to {who}</b><span className="dim">Check it, then send</span></div>
      <label className="af"><span>To</span><input className={`field${to ? '' : ' need'}`} value={to} onChange={e => setTo(e.target.value)} placeholder="name@company.com" /></label>
      {(cc || data.cc !== undefined) && <label className="af"><span>Cc</span><input className="field" value={cc} onChange={e => setCc(e.target.value)} /></label>}
      <label className="af"><span>Subject</span><input className="field" value={subject} onChange={e => setSubject(e.target.value)} /></label>
      <textarea className="field ab" value={body} onChange={e => setBody(e.target.value)} rows={Math.min(16, Math.max(6, body.split('\n').length + 1))} />
      {willChange.length > 0 && <div className="upd will"><b>When sent</b>{willChange.map((u, i) => <span key={i}>{u}</span>)}</div>}
      <div className="actf">
        <button className="btn acc" disabled={busy || !to.trim()} onClick={() => act({ to, cc, subject, body }, mailto)}><Icon name="mail" />{busy ? 'Sending…' : 'Send'}</button>
        <button className="btn g sm" onClick={mailto}>Open in mail app</button>
        {opened && ctx.instanceId && <button className="btn w sm" disabled={busy} onClick={() => act({ to, cc, subject, body }, null, true)} title="Sent it from your mail app? Record it, and the app updates"><Icon name="check" />I sent it</button>}
        <button className="btn g sm" onClick={() => navigator.clipboard?.writeText(body).then(() => toast.success('Copied'))}><Icon name="copy" />Copy</button>
        {!to.trim() && <span className="dim">Add who it’s to.</span>}
      </div>
    </div>
  );
}

function SlackBlock({ data, ctx }) {
  const [channel, setChannel] = useState(str(data.channel));
  const [text, setText] = useState(str(data.text));
  const { done, busy, act } = useAction(ctx, 'slack');
  if (!text) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="share" />Slack post ready. Open it to post.</div>;
  if (done) return <div className="blk act sent"><div className="acth"><span className="ok"><Icon name="check" /></span><b>Posted to {done.channel}</b></div></div>;
  return (
    <div className="blk act">
      <div className="acth"><Icon name="share" /><b>Slack post</b><span className="dim">Check it, then post</span></div>
      <label className="af"><span>Channel</span><input className="field" value={channel} onChange={e => setChannel(e.target.value)} placeholder="#general (your default)" /></label>
      <textarea className="field ab" value={text} onChange={e => setText(e.target.value)} rows={Math.min(12, Math.max(4, text.split('\n').length + 1))} />
      <div className="actf">
        <button className="btn acc" disabled={busy} onClick={() => act({ channel, text })}>{busy ? 'Posting…' : 'Post to Slack'}</button>
        <button className="btn g sm" onClick={() => navigator.clipboard?.writeText(text).then(() => toast.success('Copied'))}><Icon name="copy" />Copy</button>
      </div>
    </div>
  );
}

/**
 * An agent asking for material it needs ("upload your Chapter 7 slides"):
 * one button uploads it into the right category, and the app updates.
 */
function UploadAsk({ data, ctx }) {
  const ref = React.useRef(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState([]);
  if (!data?.what) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="upload" />It asks for: {str(data.what)}</div>;
  const go = async (files) => {
    if (!files.length || !ctx.instanceId) return;
    setBusy(true);
    try {
      for (const f of files) {
        const res = await appsApi.upload(ctx.instanceId, f, data.category || null);
        setDone(d => [...d, res.file.name]);
        sendToApp({ type: 'view', view: { instance: res.instance, integrations: res.integrations, outputs: res.outputs, linkTargets: res.linkTargets, categories: res.categories }, keepMode: true });
      }
      toast.success('Uploaded. Ask for the result again (or revise it below) and it will use it.');
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="blk act upask">
      <span className="uai"><Icon name="upload" /></span>
      <div className="grow"><b>{str(data.what)}</b>{data.why && <span>{str(data.why)}</span>}
        {done.length > 0 && <span className="ok"><Icon name="check" size={11} />{done.join(', ')}</span>}</div>
      <input ref={ref} type="file" multiple hidden onChange={e => { go([...e.target.files]); e.target.value = ''; }} />
      <button className="btn acc sm" disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Uploading…' : done.length ? 'Add more' : 'Upload'}</button>
    </div>
  );
}

/**
 * What the agent would do next ("Investigate the checkout drop-off", "Build
 * the prototype"): each step runs one of the app's commands (or a plain
 * request) on the server. Go runs them all, in order; each remembers it ran.
 */
function Steps({ data, ctx }) {
  const steps = (Array.isArray(data.steps) ? data.steps : []).filter(s => str(s?.label) && str(s?.run)).slice(0, 5);
  const [acted, setActed] = useState(ctx.acted || {});
  const [busy, setBusy] = useState(null);   // the step running, or 'all'
  if (!steps.length) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="play" />{steps.length} next step{steps.length === 1 ? '' : 's'} ready to approve.</div>;
  const ran = (i) => acted[`step:${i}`];
  const run = async (i) => {
    const { acted: next, view } = await appsApi.act(ctx.instanceId, ctx.outputId, 'step', i, {});
    setActed(next); ctx.onActed?.(next);
    if (view) sendToApp({ type: 'view', view, keepMode: true });
  };
  const one = async (i) => {
    setBusy(i);
    try { await run(i); toast.success(`Started: ${str(steps[i].label)}`); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(null); }
  };
  const all = async () => {
    setBusy('all');
    let started = 0;
    for (let i = 0; i < steps.length; i++) {
      if (ran(i)) continue;
      try { await run(i); started++; }
      catch (e) { toast.error(`${str(steps[i].label)}: ${e.message}`); break; }
    }
    if (started) toast.success(`Started ${started} step${started === 1 ? '' : 's'}. Results land in Outputs as they finish.`);
    setBusy(null);
  };
  const left = steps.filter((s, i) => !ran(i)).length;
  const live = ctx.instanceId && ctx.outputId;
  return (
    <div className="blk steps">
      <div className="qhead"><b>{str(data.title) || 'Next steps'}</b>
        {live && left > 0 && <button className="btn acc sm" disabled={busy !== null} onClick={all}>{busy === 'all' ? <><span className="spin" />Starting…</> : <><Icon name="play" />Go{left > 1 ? `: all ${left}` : ''}</>}</button>}
        {left === 0 && <span className="dim">All started</span>}
      </div>
      {steps.map((s, i) => (
        <div key={i} className={`stepi${ran(i) ? ' done' : ''}`}>
          <span className="n">{ran(i) ? <Icon name="check" size={12} /> : i + 1}</span>
          <div className="grow"><div className="t">{str(s.label)}</div>{str(s.why) && <div className="m">{str(s.why)}</div>}
            <div className="r mono">{str(s.run)}</div></div>
          {live && !ran(i) && <button className="btn g sm" disabled={busy !== null} onClick={() => one(i)}>{busy === i ? <span className="spin" /> : 'Run'}</button>}
          {ran(i) && <span className="dim sm">Started</span>}
        </div>
      ))}
    </div>
  );
}

/**
 * A web page the agent built (landing page, sign-up, prototype): previewed in
 * a sandboxed frame (it can't reach the app), downloadable, and published at
 * a public link where its sign-up forms add rows to the app's lists.
 */
function PageBlock({ data, ctx }) {
  const html = String(data.html || '');
  const [wide, setWide] = useState(true);
  const { done, busy, act } = useAction(ctx, 'page');
  const title = (html.match(/<title>([^<]{1,80})<\/title>/i) || [])[1] || 'Web page';
  if (!html.trim()) return null;
  if (ctx.compact) return <div className="blk-sum"><Icon name="globe" />{title}: a web page. Open it to preview and publish.</div>;
  const blobUrl = () => URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const download = () => { const a = document.createElement('a'); a.href = blobUrl(); a.download = `${title.replace(/[^\w\- ]+/g, '').trim() || 'page'}.html`; a.click(); };
  const hasForm = /data-noctus-list=/.test(html);
  return (
    <div className="blk page">
      <div className="acth"><Icon name="globe" /><b>{title}</b>
        <span className="grow" />
        <div className="seg"><button className={wide ? 'on' : ''} onClick={() => setWide(true)}>Desktop</button><button className={wide ? '' : 'on'} onClick={() => setWide(false)}>Phone</button></div>
      </div>
      <div className={`pframe${wide ? '' : ' phone'}`}>
        <iframe title={title} sandbox="allow-scripts" srcDoc={html} />
      </div>
      <div className="actf">
        {done?.url
          ? <><a className="btn acc" href={done.url} target="_blank" rel="noreferrer"><Icon name="globe" />Open live page</a>
              <button className="btn g sm" onClick={() => navigator.clipboard?.writeText(done.url).then(() => toast.success('Link copied'))}><Icon name="copy" />Copy link</button></>
          : ctx.instanceId && <button className="btn acc" disabled={busy} onClick={() => act({})}>{busy ? 'Publishing…' : <><Icon name="share" />Publish</>}</button>}
        <button className="btn g sm" onClick={() => window.open(blobUrl(), '_blank', 'noopener')}>Full screen</button>
        <button className="btn g sm" onClick={download}><Icon name="download" />Download</button>
        {hasForm && <span className="dim">{done?.url ? 'Sign-ups on the live page land in your list.' : 'Its sign-up form fills your list once published.'}</span>}
      </div>
    </div>
  );
}

const BLOCKS = { interview: Practice, quiz: Quiz, flashcards: Flashcards, chart: ChartBlock, events: Events, checklist: Checklist, email: EmailBlock, slack: SlackBlock, upload: UploadAsk, steps: Steps, page: PageBlock };

/** A rich block, or null to fall back to showing the raw text. */
export function renderBlock(kind, raw, ctx) {
  const C = BLOCKS[kind];
  // A page block is the raw HTML document, not JSON.
  if (kind === 'page') return C ? <C data={{ html: raw }} ctx={ctx} /> : null;
  const data = C && parse(raw);
  if (!data || typeof data !== 'object') return null;
  return <C data={data} ctx={ctx} />;
}

/** Which kinds of rich block an output contains (for badges in lists). */
export const blockKinds = (text) => [...String(text || '').matchAll(/```\s*noctus-(\w+)/g)].map(m => m[1]);
