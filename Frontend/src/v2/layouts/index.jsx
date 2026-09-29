/**
 * One screen per kind of app. Each layout draws the instance's live data
 * (inst.data) and turns every action into a command through `run` — the same
 * path the command bar and Indy use — or edits rows directly with `setRows`
 * (moving a card on a board). Empty states say what to do next rather than
 * showing placeholder numbers.
 */
import React, { useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import TickerSearch from '../components/TickerSearch.jsx';

export function Panel({ title, right, children, style }) {
  return (
    <div className="card panel" style={style}>
      <div className="ph"><h3>{title}</h3>{right}</div>
      {children}
    </div>
  );
}
export function Kpis({ items }) {
  return (
    <div className="card"><div className="kpis" style={{ '--kn': items.length }}>
      {items.map(([l, v, s, tone]) => (
        <div className="kpi" key={l}><div className="l">{l}</div><div className="v">{v}</div>{s && <div className={`s ${tone || ''}`}>{s}</div>}</div>
      ))}
    </div></div>
  );
}
export const CmdBtn = ({ run, cmd, icon, children }) => (
  <button className="btn g sm" onClick={() => run(cmd)}>{icon && <Icon name={icon} />}{children}</button>
);
function InlineAdd({ placeholder, onSubmit, width = 150, upper }) {
  const [v, setV] = useState('');
  return (
    <form style={{ display: 'flex', gap: 6 }} onSubmit={e => { e.preventDefault(); if (v.trim()) { onSubmit(v.trim()); setV(''); } }}>
      <input className="field mono" style={{ width, padding: '4px 9px', fontSize: 12, textTransform: upper ? 'uppercase' : 'none' }} placeholder={placeholder} value={v} onChange={e => setV(e.target.value)} />
      <button className="btn g sm">Add</button>
    </form>
  );
}
export const Empty = ({ children }) => <div className="empty">{children}</div>;
const outputsOfType = (outputs, type) => outputs.filter(o => o.type === type && o.status === 'done').length;
const toneOf = (level) => ({ urgent: 'rd', soon: 'am', normal: 'nt' }[level] || 'nt');

// ── Study ─────────────────────────────────────────────────────────────────────
function Study({ inst, outputs, run }) {
  const { courses = [], deadlines = [] } = inst.data;
  const files = inst.files || [];
  return (
    <>
      <Kpis items={[['Courses', courses.length], ['Deadlines', deadlines.length, deadlines[0] ? `next: ${deadlines[0].due}` : 'none yet'], ['Files', files.length, 'in your knowledge'], ['Quizzes', outputsOfType(outputs, 'Quiz'), 'taken so far']]} />
      <div className="g2">
        <Panel title="Courses" right={<small>{courses.length} this term</small>}>
          <div className="pb">
            {courses.length ? courses.map(c => (
              <div className="li" key={c.code}>
                <div className="grow"><div className="t"><b>{c.code}</b>{c.name ? ` · ${c.name}` : ''}</div><div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${Number(c.progress) || 0}%` }} /></div></div>
                <span className="tag nt">{c.grade || '—'}</span>
                <CmdBtn run={run} cmd={`/quiz ${c.code}`}>Quiz</CmdBtn>
              </div>
            )) : <Empty>No courses yet. Upload a syllabus, or type <span className="mono">/add-course ECON 201</span>.</Empty>}
          </div>
        </Panel>
        <Panel title="Coming up" right={<small>deadlines</small>}>
          <div className="pb">
            {deadlines.length ? deadlines.map((d, i) => (
              <div className="li" key={i}><span className={`tag ${toneOf(d.level)}`} style={{ minWidth: 52, textAlign: 'center' }}>{d.due}</span>
                <div className="grow"><div className="t">{d.title}</div><div className="m">{d.course}</div></div></div>
            )) : <Empty>Nothing due. Add one with <span className="mono">/deadline FIN 312 Fri Problem Set 5</span>.</Empty>}
          </div>
        </Panel>
      </div>
      <Panel title="Study tools" right={<small>run on everything you&rsquo;ve uploaded</small>}>
        <div className="tools-row">
          <CmdBtn run={run} cmd="/explain " icon="bulb">Explain a concept</CmdBtn>
          <CmdBtn run={run} cmd={`/quiz ${courses[0]?.code || ''}`} icon="quiz">Quiz me</CmdBtn>
          <CmdBtn run={run} cmd="/summarize " icon="file">Summarize</CmdBtn>
          <CmdBtn run={run} cmd={`/exam ${courses[0]?.code || ''}`} icon="clip">Practice exam</CmdBtn>
          <CmdBtn run={run} cmd="/plan 7" icon="cal">Plan my week</CmdBtn>
        </div>
      </Panel>
      <Panel title="Knowledge" right={<small>{files.length} files</small>}>
        <div className="pb">
          {files.length ? files.slice(0, 6).map(f => (
            <div className="li" key={f.id}><span className="oic"><Icon name="file" /></span>
              <div className="grow"><div className="t">{f.name}</div><div className="m">{f.to}{f.hasText ? ` · ${f.chars < 1000 ? f.chars : `${Math.round(f.chars / 1000)}k`} characters read` : ''}</div></div></div>
          )) : <Empty>Upload lecture notes, slides or readings. Every answer is built from them first.</Empty>}
        </div>
      </Panel>
    </>
  );
}

// ── Market brief ──────────────────────────────────────────────────────────────
const fmtNum = (v, d = 1, suf = '') => (v === '' || v === undefined || v === null || Number.isNaN(Number(v))) ? '—' : `${Number(v).toFixed(d)}${suf}`;
const signed = (v, d = 1, suf = '') => (v === '' || v === undefined || Number.isNaN(Number(v))) ? '—' : `${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(d)}${suf}`;
function Brief({ inst, outputs, run }) {
  const { watchlist = [] } = inst.data;
  const writer = inst.agents.find(a => a.trigger?.schedule);
  const sched = writer?.trigger?.schedule;
  const movers = watchlist.filter(w => w.peWeek !== '' && w.peWeek !== undefined && !Number.isNaN(Number(w.peWeek)));
  const top = movers.sort((a, b) => Math.abs(b.peWeek) - Math.abs(a.peWeek))[0];
  return (
    <>
      <Kpis items={[['Companies', watchlist.length], ['Next briefing', sched?.on ? sched.label : 'Off', sched?.on ? 'scheduled' : 'turn on in Settings'], ['Briefings', outputsOfType(outputs, 'Briefing')], ['Biggest move', top ? top.ticker : '—', top ? `${signed(top.peWeek)}× P/E` : '', top ? (top.peWeek >= 0 ? 'up' : 'dn') : '']]} />
      <Panel title="Watchlist" right={<TickerSearch have={watchlist.map(w => w.ticker)} onPick={(sym, name) => run(`/add ${sym}${name ? ` ${name}` : ''}`, true)} />}>
        {watchlist.length ? (
          <table className="tbl"><thead><tr><th>Ticker</th><th>Company</th><th>Price</th><th>Day</th><th>Fwd P/E</th><th>Δ week</th><th>Next earnings</th><th /></tr></thead>
            <tbody>{watchlist.map(w => (
              <tr key={w.ticker} className="clk" onClick={() => run(`/earnings ${w.ticker}`, true)}>
                <td className="b mono">{w.ticker}</td><td>{w.name || '—'}</td><td>{w.price ? `$${fmtNum(w.price, 2)}` : '—'}</td>
                <td className={Number(w.day) >= 0 ? 'up' : 'dn'}>{signed(w.day, 1, '%')}</td><td>{fmtNum(w.pe, 1, '×')}</td>
                <td className={Number(w.peWeek) >= 0 ? 'up' : 'dn'}>{signed(w.peWeek, 1, '×')}</td><td>{w.next || '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}><span className="dim" style={{ marginRight: 8 }}>Earnings →</span>
                  <button className="btn g sm" onClick={e => { e.stopPropagation(); run(`/remove ${w.ticker}`, true); }} aria-label={`Remove ${w.ticker}`}><Icon name="x" /></button></td>
              </tr>))}</tbody></table>
        ) : <Empty>Add tickers above, or upload a watchlist CSV.</Empty>}
      </Panel>
      <div className="g2">
        <Panel title="Agents" right={<small>who does what</small>}>
          <div className="pb">{inst.agents.map(a => (
            <div className="li" key={a.key}><span className={`tag ${a.enabled === false ? 'nt' : 'gr'}`}>{a.enabled === false ? 'Off' : 'On'}</span>
              <div className="grow"><div className="t">{a.name}</div><div className="m">{a.trigger?.schedule ? `${a.trigger.schedule.label}${a.trigger.schedule.on ? '' : ' (off)'}` : a.role}</div></div></div>))}</div>
        </Panel>
        <Panel title="Quick actions">
          <div className="pb" style={{ display: 'grid', gap: 6, paddingTop: 12 }}>
            <CmdBtn run={run} cmd="/brief" icon="play">Write this week&rsquo;s briefing now</CmdBtn>
            {watchlist.length >= 2 && <CmdBtn run={run} cmd={`/compare ${watchlist[0].ticker} ${watchlist[1].ticker}`} icon="scale">Compare {watchlist[0].ticker} vs {watchlist[1].ticker}</CmdBtn>}
          </div>
        </Panel>
      </div>
    </>
  );
}

// ── IB research ───────────────────────────────────────────────────────────────
const STATUS_TONE = { 'Memo ready': 'gr', 'Model ready': 'gr', Researching: 'am' };
function IB({ inst, outputs, run }) {
  const { companies = [] } = inst.data;
  const [q, setQ] = useState('');
  return (
    <>
      <div className="card panel">
        <form className="search" onSubmit={e => { e.preventDefault(); if (q.trim()) { run(`/research ${q.trim()}`, true); setQ(''); } }}>
          <input className="field" value={q} onChange={e => setQ(e.target.value)} placeholder="Search a company or ticker to start coverage, e.g. LULU" />
          <button className="btn w">Research</button>
        </form>
        {companies.length ? (
          <table className="tbl"><thead><tr><th>Company</th><th>Ticker</th><th>Sector</th><th>Mkt cap</th><th>EV/EBITDA</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{companies.map(c => (
              <tr key={c.ticker}><td className="b">{c.name}</td><td className="mono">{c.ticker}</td><td>{c.sector || '—'}</td><td>{c.cap || '—'}</td><td>{c.ev || '—'}</td>
                <td><span className={`tag ${STATUS_TONE[c.status] || 'nt'}`}>{c.status || '—'}</span></td>
                <td><div style={{ display: 'flex', gap: 4 }}>
                  <CmdBtn run={run} cmd={`/memo ${c.ticker}`}>Memo</CmdBtn><CmdBtn run={run} cmd={`/model ${c.ticker}`}>DCF</CmdBtn><CmdBtn run={run} cmd={`/comps ${c.ticker}`}>Comps</CmdBtn>
                </div></td></tr>))}</tbody></table>
        ) : <Empty>No coverage yet. Search a ticker above to start.</Empty>}
      </div>
      <Kpis items={[['Companies covered', companies.length], ['Memos', outputsOfType(outputs, 'Memo')], ['Models', outputsOfType(outputs, 'DCF model')], ['Files', (inst.files || []).length, 'filings & notes']]} />
      <Panel title="Pipeline" right={<small>the agents behind it</small>}>
        <div className="pb">{inst.agents.map(a => {
          const running = outputs.find(o => o.agentKey === a.key && o.status === 'running');
          return (
            <div className="li" key={a.key}><span className="oic"><Icon name="bot" /></span>
              <div className="grow"><div className="t">{a.name}</div><div className="m">{a.role}</div></div>
              <span className="r">{a.enabled === false ? 'Off' : running ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className="spin" />{running.args || 'Working'}</span> : 'Idle'}</span></div>);
        })}</div>
      </Panel>
    </>
  );
}

// ── Literature review ─────────────────────────────────────────────────────────
function Lit({ inst, outputs, run }) {
  const { sources = [], findings = [] } = inst.data;
  return (
    <>
      <Kpis items={[['Sources', sources.length], ['Findings', findings.length], ['Drafts', outputsOfType(outputs, 'Review draft')], ['Files', (inst.files || []).length]]} />
      <Panel title="Findings" right={<small>claims grouped by what they show</small>}>
        <div className="pb">{findings.length ? findings.map((f, i) => {
          const s = Number(f.support) || 0, c = Number(f.contradict) || 0;
          return (
            <div className="li" key={i}><div className="grow"><div className="t"><b>{f.finding}</b></div>
              <div style={{ display: 'flex', gap: 3, marginTop: 6, height: 6 }}><i style={{ flex: s || 0.01, background: '#22c55e', borderRadius: 3, opacity: .8 }} /><i style={{ flex: c || 0.01, background: '#ef4444', borderRadius: 3, opacity: .8 }} /></div></div>
              <span className="r"><span className="up">{s} support</span> · <span className="dn">{c} contradict</span></span>
              <CmdBtn run={run} cmd={`/review ${f.finding.split(' ').slice(0, 3).join(' ')}`}>Draft</CmdBtn></div>);
        }) : <Empty>Findings appear as you extract claims. Try <span className="mono">/find your topic</span>.</Empty>}</div>
      </Panel>
      <Panel title="Sources" right={<CmdBtn run={run} cmd="/find ">Find more</CmdBtn>}>
        {sources.length ? (
          <table className="tbl"><thead><tr><th>Title</th><th>Authors</th><th>Year</th><th>Claims</th><th /></tr></thead>
            <tbody>{sources.map((s, i) => (
              <tr key={i}><td className="b" style={{ whiteSpace: 'normal' }}>{s.title}</td><td>{s.authors}</td><td>{s.year}</td><td>{s.claims}</td>
                <td><CmdBtn run={run} cmd={`/claims ${String(s.authors || '').split(/[ ,]/)[0]} ${s.year}`}>Claims</CmdBtn></td></tr>))}</tbody></table>
        ) : <Empty>Upload papers or a reference list, or add one with <span className="mono">/source Title</span>.</Empty>}
      </Panel>
    </>
  );
}

// ── Boards (founder pipeline, job hunt) ───────────────────────────────────────
/**
 * Rows in lanes by stage. Cards are dragged to another lane, or moved with the
 * small menu that shows on hover (keyboard and touch too). Lanes scroll
 * sideways rather than wrapping onto a second row.
 */
export function Board({ rows, stages, stageField, render, onMove, toneOf }) {
  const [drag, setDrag] = React.useState(null);     // index of the card being dragged
  const [over, setOver] = React.useState(null);     // lane it's over
  return (
    <div className="kan" style={{ '--lanes': stages.length }}>
      {stages.map((st) => {
        const cards = rows.map((r, i) => ({ r, i })).filter(({ r }) => String(r[stageField]).toLowerCase() === st.toLowerCase());
        return (
          <div className={`kcol${over === st ? ' over' : ''}`} key={st}
            onDragOver={e => { if (drag !== null) { e.preventDefault(); setOver(st); } }} onDragLeave={() => setOver(o => (o === st ? null : o))}
            onDrop={e => { e.preventDefault(); if (drag !== null) onMove(drag, st); setDrag(null); setOver(null); }}>
            <h4>{toneOf && <i className={`dot ${toneOf(st)}`} />}{st}<span>{cards.length}</span></h4>
            {cards.map(({ r, i }) => (
              <div className={`kc${drag === i ? ' dragging' : ''}`} key={i} draggable
                onDragStart={e => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }}>
                {render(r, st)}
                <select className="kmove" value="" onChange={e => e.target.value && onMove(i, e.target.value)} aria-label="Move to" title="Move to">
                  <option value="">Move</option>
                  {stages.filter(x => x !== st).map(x => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
            ))}
            {!cards.length && <div className="kempty">Nothing here</div>}
          </div>);
      })}
    </div>
  );
}

function Founder({ inst, run, setRows }) {
  const { metrics = [], deals = [] } = inst.data;
  const move = (i, stage) => setRows('deals', deals.map((d, j) => j === i ? { ...d, stage } : d));
  const open = deals.filter(d => d.stage !== 'Won');
  return (
    <>
      {metrics.length ? <Kpis items={metrics.slice(0, 4).map(m => [m.label, m.value, m.delta, m.tone])} />
        : <div className="banner"><Icon name="chart" size={16} /><span className="grow">No metrics yet. Upload a Stripe export, or connect Stripe in Integrations.</span></div>}
      <Panel title="Pipeline" right={<InlineAdd placeholder="New deal" width={160} onSubmit={v => run(`/deal ${v}`, true)} />}>
        <Board rows={deals} stages={['Lead', 'Call', 'Proposal', 'Won']} stageField="stage" onMove={move}
          render={(d) => <><div><b>{d.name}</b></div><div className="m">{[d.value, d.note].filter(Boolean).join(' · ')}</div></>} />
      </Panel>
      <div className="g2">
        <Panel title="Needs you">
          <div className="pb">{open.length ? open.slice(0, 5).map((d, i) => (
            <div className="li" key={i}><span className={`tag ${/quiet|stall/i.test(d.note) ? 'rd' : 'nt'}`}>{d.stage}</span>
              <div className="grow"><div className="t">{d.name}</div><div className="m">{d.note}</div></div>
              <CmdBtn run={run} cmd={`/draft ${d.name} follow-up`}>Draft</CmdBtn></div>
          )) : <Empty>No open deals.</Empty>}</div>
        </Panel>
        <Panel title="Quick actions">
          <div className="pb" style={{ display: 'grid', gap: 6, paddingTop: 12 }}>
            <CmdBtn run={run} cmd="/update investors" icon="mail">Draft the investor update</CmdBtn>
            <CmdBtn run={run} cmd="/pipeline" icon="trend">Review the pipeline</CmdBtn>
            <CmdBtn run={run} cmd="/plan week" icon="cal">Plan my week</CmdBtn>
          </div>
        </Panel>
      </div>
    </>
  );
}

function Jobs({ inst, run, setRows }) {
  const { applications = [] } = inst.data;
  const count = (s) => applications.filter(a => a.stage === s).length;
  const move = (i, stage) => setRows('applications', applications.map((a, j) => j === i ? { ...a, stage } : a));
  return (
    <>
      <Kpis items={[['Applications', applications.length], ['Applied', count('Applied')], ['Interviews', count('Interview')], ['Offers', count('Offer')]]} />
      <Panel title="Board" right={<InlineAdd placeholder="Company Role" width={180} onSubmit={v => run(`/track ${v}`, true)} />}>
        <Board rows={applications} stages={['Saved', 'Applied', 'Interview', 'Offer']} stageField="stage" onMove={move}
          render={(a, st) => <>
            <div><b>{a.company}</b></div><div className="m">{[a.role, a.note].filter(Boolean).join(' · ')}</div>
            <div className="acts" style={{ marginTop: 6 }}>
              {st === 'Saved' && <><CmdBtn run={run} cmd={`/tailor ${a.company}`}>Tailor</CmdBtn><CmdBtn run={run} cmd={`/cover ${a.company}`}>Cover</CmdBtn></>}
              {st === 'Applied' && <CmdBtn run={run} cmd={`/follow-up ${a.company}`}>Follow up</CmdBtn>}
              {st === 'Interview' && <CmdBtn run={run} cmd={`/prep ${a.company}`}>Prep</CmdBtn>}
            </div></>} />
      </Panel>
      {!(inst.files || []).some(f => f.uploadKey === 'resume') && (
        <div className="banner"><Icon name="file" size={16} /><span className="grow">Upload your resume first. Every tailored version is built from it, and nothing is invented.</span></div>
      )}
    </>
  );
}

// ── Code ──────────────────────────────────────────────────────────────────────
function Code({ inst, outputs, run }) {
  const { repos = [], prs = [] } = inst.data;
  return (
    <>
      <div className="g2">
        <Panel title="Repositories">
          <div className="pb">{repos.length ? repos.map(r => (
            <div className="li" key={r.name}><span className="oic"><Icon name="folder" /></span>
              <div className="grow"><div className="t mono">{r.name}</div><div className="m">{r.branch} · {r.prs} open PRs</div></div>
              <span className={`tag ${r.tone || 'nt'}`}>{r.status}</span></div>
          )) : <Empty>A direct GitHub connection is planned. For now, upload diffs or paste them into a command.</Empty>}</div>
        </Panel>
        <Kpis items={[['Reviews', outputsOfType(outputs, 'PR review')], ['Test plans', outputsOfType(outputs, 'Test plan')]]} />
      </div>
      <Panel title="Pull requests" right={<InlineAdd placeholder="#415 Title" width={170} onSubmit={v => run(`/pr ${v}`, true)} />}>
        {prs.length ? (
          <table className="tbl"><thead><tr><th>PR</th><th>Title</th><th>Repo</th><th>Diff</th><th>Status</th><th /></tr></thead>
            <tbody>{prs.map((p, i) => (
              <tr key={i}><td className="mono">{p.num}</td><td className="b">{p.title}</td><td className="mono">{p.repo}</td><td className="mono">{p.diff}</td>
                <td><span className={`tag ${p.tone || 'nt'}`}>{p.status}</span></td><td><CmdBtn run={run} cmd={`/review ${p.num}`}>Review</CmdBtn></td></tr>))}</tbody></table>
        ) : <Empty>Track a PR with <span className="mono">/pr #415 Title</span>, or upload a diff to review it.</Empty>}
      </Panel>
      <Panel title="Tools">
        <div className="tools-row">
          <CmdBtn run={run} cmd="/changelog" icon="list">Changelog</CmdBtn>
          <CmdBtn run={run} cmd="/test-plan " icon="checksq">Test plan</CmdBtn>
          <CmdBtn run={run} cmd="/explain " icon="bulb">Explain a file</CmdBtn>
        </div>
      </Panel>
    </>
  );
}

// ── Inbox ─────────────────────────────────────────────────────────────────────
function Inbox({ inst, run }) {
  const { mail = [], rules = [] } = inst.data;
  const labels = mail.reduce((m, x) => ({ ...m, [x.label]: (m[x.label] || 0) + 1 }), {});
  return (
    <>
      <Kpis items={[['Need you', labels['Need you'] || 0, 'in view', 'dn'], ['Messages', mail.length], ['Rules', rules.length], ['Labels', Object.keys(labels).length]]} />
      <Panel title="Inbox" right={<div style={{ display: 'flex', gap: 6 }}><CmdBtn run={run} cmd="/triage" icon="filter">Triage now</CmdBtn><CmdBtn run={run} cmd="/digest" icon="news">Digest</CmdBtn></div>}>
        {mail.length ? (
          <table className="tbl"><thead><tr><th>From</th><th>Subject</th><th>Sorted as</th><th /></tr></thead>
            <tbody>{mail.map((m, i) => (
              <tr key={i}><td className="b">{m.from}</td><td>{m.subject}</td><td><span className={`tag ${m.tone || 'nt'}`}>{m.label}</span></td>
                <td><CmdBtn run={run} cmd={`/reply ${String(m.from).split(' ')[0]}`} icon="reply">Draft reply</CmdBtn></td></tr>))}</tbody></table>
        ) : <Empty>Upload exported mail, or connect Gmail in Integrations.</Empty>}
      </Panel>
      <div className="g2">
        <Panel title="Labels"><div className="pb">{Object.keys(labels).length ? Object.entries(labels).map(([l, n]) => (
          <div className="li" key={l}><span className="tag nt" style={{ minWidth: 34, textAlign: 'center' }}>{n}</span><div className="grow t">{l}</div></div>
        )) : <Empty>No mail yet.</Empty>}</div></Panel>
        <Panel title="Rules" right={<InlineAdd placeholder="anything from Dana is urgent" width={200} onSubmit={v => run(`/rule ${v}`, true)} />}>
          <div className="pb">{rules.length ? rules.map((r, i) => (
            <div className="li" key={i}><Icon name="tag" size={14} style={{ color: 'var(--v-dim)' }} /><div className="grow t">{r.text}</div></div>
          )) : <Empty>No rules yet.</Empty>}</div>
        </Panel>
      </div>
    </>
  );
}

// ── Generic ───────────────────────────────────────────────────────────────────
function Generic({ inst, run, setRows }) {
  const { items = [] } = inst.data;
  const agentCmds = inst.commands.filter(c => c.agent);
  const toggle = (i) => setRows('items', items.map((x, j) => j === i ? { ...x, status: x.status === 'Done' ? 'Open' : 'Done' } : x));
  return (
    <>
      {agentCmds.length > 0 && (
        <Panel title="Run" right={<small>{inst.agents.length} agents</small>}>
          <div className="tools-row">{agentCmds.map(c => <CmdBtn key={c.name} run={run} cmd={`${c.name} `} icon="play">{c.description}</CmdBtn>)}</div>
        </Panel>
      )}
      <Panel title={inst.collections?.items?.label || 'Items'} right={<InlineAdd placeholder="Add an item" width={200} onSubmit={v => run(`/add ${v}`, true)} />}>
        {items.length ? (
          <table className="tbl"><thead><tr><th>Item</th><th>Status</th><th>Note</th><th /></tr></thead>
            <tbody>{items.map((x, i) => (
              <tr key={i}><td className="b">{x.title}</td><td><span className={`tag ${x.status === 'Done' ? 'gr' : 'nt'}`}>{x.status}</span></td><td>{x.note}</td>
                <td><button className="btn g sm" onClick={() => toggle(i)}>{x.status === 'Done' ? 'Reopen' : 'Done'}</button></td></tr>))}</tbody></table>
        ) : <Empty>Nothing here yet. Add an item, upload a file, or run an agent.</Empty>}
      </Panel>
    </>
  );
}

export const LAYOUTS = { study: Study, brief: Brief, ib: IB, lit: Lit, founder: Founder, jobs: Jobs, code: Code, inbox: Inbox, generic: Generic };
