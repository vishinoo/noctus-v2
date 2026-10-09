/**
 * An app's dashboard: the widget list from the server (data/apps/dashboard.js),
 * drawn as a four-column bento grid (each widget's "cols" says how many it
 * takes; the server closes every row). Built-in apps' hand-drawn screens come through
 * as the `native` widget, so every app — built, added or built-in — is one
 * dashboard that Indy and the user can change.
 *
 * In edit mode each widget gets move / narrower / wider / remove controls; the page
 * saves the new list. Everything a widget does goes through `run` (commands)
 * or `setRows` (direct edits), the same paths as the rest of the app.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Icon, AppTile } from '../lib/icons.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { timeAgo, appsApi } from '../lib/appsApi.js';
import { sendToApp } from '../lib/v2store.js';
import { FieldInput, useFieldSpecs, toStored, initialValue } from '../lib/fields.jsx';
import { LAYOUTS, Panel, Kpis, CmdBtn, Empty, Board } from './index.jsx';
import { trackWidget } from '../lib/track.js';
import MissionPanel from '../components/MissionPanel.jsx';
import RecordPage from '../components/RecordPage.jsx';
import { WatchlistW, PositionsW, StatementW, PriceChartW, TrendW } from './FinanceWidgets.jsx';

// ── values ────────────────────────────────────────────────────────────────────

const num = (v) => {
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const typeOf = (inst, collection, field) => inst.collections?.[collection]?.types?.[field] || null;
const label = (f) => String(f || '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

function fmt(v, type) {
  if (v === '' || v === null || v === undefined) return '—';
  const n = num(v);
  if (type === 'money' && n !== null) return n.toLocaleString(undefined, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 });
  if (type === 'percent' && n !== null) return `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
  if (type === 'number' && n !== null) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return String(v);
}

// Colour for a status-like value: red / amber / green by meaning, else a
// stable hue per value so categories are still told apart at a glance.
const GREEN = /\b(not urgent|non.?urgent|low|normal|on track|ahead|done|complete[d]?|paid|won|pass(ed)?|yes|good|great|strong|easy|healthy|active|live|submitted|accepted|offer|resolved|shipped|ready|approved)\b/;
const RED = /\b(urgent|high|critical|overdue|late|lost|fail(ed)?|blocked|behind|missed|rejected|injur\w*|pain|hard|no|at risk|churn\w*|declined|bug)\b/;
const AMBER = /\b(medium|med|soon|pending|in progress|review|waiting|due|moderate|tired|ok|okay|draft|applied|interview\w*|invoiced|tempo|sent|open|maybe|todo|to do|planned)\b/;
export function toneOf(v) {
  const s = String(v ?? '').toLowerCase().trim();
  if (!s) return 'nt';
  if (GREEN.test(s)) return 'gr';
  if (RED.test(s)) return 'rd';
  if (AMBER.test(s)) return 'am';
  return `h${[...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 5}`;
}

/** Fields shown as coloured tags: status-typed, status-named, or a small set of short words. */
function tagFields(col, rows) {
  const out = new Set();
  for (const f of col.fields) {
    const type = col.types?.[f];
    if (['number', 'money', 'percent', 'date', 'url'].includes(type)) continue;
    const vals = rows.map(r => String(r[f] ?? '').trim()).filter(Boolean);
    if (type === 'status' || /status|stage|urgen|priority|level|state|feel|risk|mood|effort|type|category|tag|tier|health|result/i.test(f)) { out.add(f); continue; }
    const distinct = new Set(vals.map(v => v.toLowerCase()));
    // Otherwise only when values repeat (a handful of categories), not free text.
    if (vals.length >= 4 && distinct.size <= Math.min(5, Math.floor(vals.length / 2)) && vals.every(v => v.length <= 16 && !/^[\d.,$%-]+$/.test(v))) out.add(f);
  }
  return out;
}

function Cell({ v, type, tag }) {
  if ((type === 'status' || tag) && v !== '' && v !== null && v !== undefined) return <span className={`tag ${toneOf(v)}`}>{String(v)}</span>;
  if (type === 'url' && /^https?:\/\//.test(String(v))) return <a href={v} target="_blank" rel="noreferrer noopener">{String(v).replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}</a>;
  return fmt(v, type);
}

function kpiValue(item, inst, outputs) {
  if (item.source === 'files') return (inst.files || []).length;
  if (item.source === 'outputs') return outputs.filter(o => o.status === 'done' && o.agentKey).length;
  let rows = inst.data?.[item.collection] || [];
  if (item.where && String(item.where.equals ?? '').trim()) rows = rows.filter(r => String(r[item.where.field] ?? '').toLowerCase() === String(item.where.equals).toLowerCase());
  if (item.within) {
    // Either side of today: the last N days of logs, or what's due in the next N.
    const span = item.within.days * 86400000, now = Date.now();
    rows = rows.filter(r => { const t = Date.parse(r[item.within.field]); return Number.isFinite(t) && t >= now - span && t <= now + span; });
  }
  if (item.agg === 'count') return rows.length;
  if (item.agg === 'latest') return rows.length ? rows[rows.length - 1][item.field] : '';
  const vals = rows.map(r => num(r[item.field])).filter(v => v !== null);
  if (!vals.length) return item.agg === 'sum' ? 0 : '';
  if (item.agg === 'sum') return vals.reduce((a, b) => a + b, 0);
  if (item.agg === 'avg') return vals.reduce((a, b) => a + b, 0) / vals.length;
  if (item.agg === 'min') return Math.min(...vals);
  if (item.agg === 'max') return Math.max(...vals);
  return '';
}

// A short axis label: "2026-09-14" → "Sep 14"; anything else as it is.
function shortLabel(x) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x);
  if (!m) return x;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
// Cells that must not wrap mid-value; other free text is clamped to two lines.
const isCompact = (type, f) => ['date', 'time', 'number', 'money', 'percent'].includes(type) || /date|due|when|time/i.test(f);
// How many columns a table shows at each bento width, so it never turns into a wall of wrapped text.
const TABLE_COLS = { 1: 2, 2: 3, 3: 4, 4: 6 };

// {field} in a row command → that row's value.
const fillRow = (cmd, row) => cmd.replace(/\{(\w+)\}/g, (_, f) => row[f] ?? '').replace(/\s+/g, ' ').trim();

// ── widgets ───────────────────────────────────────────────────────────────────

// Click a cell to change it: a dropdown for choices and records (saves on pick),
// a date or time picker, or a text box that suggests what you've used before.
function EditableCell({ value, type, tag, spec, label: name, listId, onSave }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value ?? '');
  if (!editing) return <span className={`cellv${spec && spec.kind !== 'text' ? ' pick' : ''}`} onClick={() => { setV(value ?? ''); setEditing(true); }} title="Click to change"><Cell v={value} type={type} tag={tag} /></span>;
  const commit = (picked) => {
    setEditing(false);
    const next = toStored(spec || {}, picked !== undefined ? picked : v);
    if (String(next) !== String(value ?? '')) onSave(next);
  };
  return <FieldInput spec={spec || { kind: 'text' }} value={v} onChange={setV} onCommit={commit} onCancel={() => setEditing(false)}
    placeholder={name} autoFocus className="cell-in" listId={listId} />;
}

function AddRow({ fields, specs, listBase, onAdd, onClose }) {
  const blank = () => Object.fromEntries(fields.map(f => [f, initialValue(specs[f])]));
  const [row, setRow] = useState(blank);
  const filled = fields.some(f => String(row[f] ?? '').trim() && String(row[f]) !== initialValue(specs[f]));
  return (
    <form className="addrow" onSubmit={e => {
      e.preventDefault();
      if (!filled) return;
      onAdd(Object.fromEntries(fields.map(f => [f, toStored(specs[f], row[f])])));
      setRow(blank());
    }}>
      {fields.map((f, i) => (
        <label key={f} className="af2"><span>{label(f)}</span>
          <FieldInput spec={specs[f]} value={row[f]} onChange={val => setRow(r => ({ ...r, [f]: val }))} placeholder={label(f)} autoFocus={i === 0} listId={`${listBase}-${f}`} />
        </label>
      ))}
      <button className="btn w sm">Add</button>
      <button type="button" className="btn g sm" onClick={onClose}>Done</button>
    </form>
  );
}

const urlFieldOf = (col) => col.fields.find(f => col.types?.[f] === 'url') || col.fields.find(f => /^(link|url|listing|posting|website|page)(_?(url|link))?$/i.test(f));

/** Paste a link and it becomes a row: the page is read and the fields filled (Backend/routes/records.js). */
function PasteLink({ inst, collection }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async (u) => {
    const link = String(u || '').trim();
    if (!/^https?:\/\//.test(link) || busy) return;
    setBusy(true);
    try {
      const r = await appsApi.fromLink(inst.instanceId, collection, link);
      sendToApp({ type: 'view', view: r, keepMode: true });
      toast.success(r.read ? 'Added from the link' : 'Added (the page couldn’t be read, so fill in the rest)');
      setUrl('');
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  };
  return (
    <form className="pastel" onSubmit={e => { e.preventDefault(); add(url); }}>
      <Icon name="link" size={14} />
      <input className="field" value={url} placeholder="Paste a link to add it" aria-label="Paste a link to add it"
        onChange={e => setUrl(e.target.value)} onPaste={e => { const t = e.clipboardData.getData('text'); if (/^https?:\/\//.test(t.trim())) { e.preventDefault(); setUrl(t.trim()); add(t); } }} />
      {busy ? <span className="spin" /> : url && <button className="btn acc sm">Add</button>}
    </form>
  );
}

function TableW({ w, fit, inst, run, setRows, openRecord }) {
  const rows = inst.data?.[w.collection] || [];
  const col = inst.collections[w.collection];
  const cols = (w.columns?.length ? w.columns : col.fields).slice(0, TABLE_COLS[fit] || 7);
  const types = col.types || {};
  const tags = tagFields(col, rows);
  const specs = useFieldSpecs(inst, w.collection, col.fields);
  const listBase = `dl-${w.id || w.collection}`;
  const save = (i, f, v) => setRows(w.collection, rows.map((r, j) => j === i ? { ...r, [f]: v } : r));
  const remove = (i) => setRows(w.collection, rows.filter((_, j) => j !== i));
  const [adding, setAdding] = useState(false);
  return (
    <Panel title={w.title || col.label} right={<div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><small>{rows.length}</small>
      {w.editable !== false && !adding && <button className="btn g sm" onClick={() => setAdding(true)}><Icon name="plus" />Add</button>}</div>}>
      {w.editable !== false && urlFieldOf(col) && <PasteLink inst={inst} collection={w.collection} />}
      {adding && <AddRow fields={col.fields} specs={specs} listBase={listBase} onAdd={r => setRows(w.collection, [...rows, r])} onClose={() => setAdding(false)} />}
      {rows.length ? (
        <div className="tscroll"><table className="tbl"><thead><tr>{cols.map(f => <th key={f}>{label(f)}</th>)}<th /></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              {cols.map((f, ci) => <td key={f} className={`${ci === 0 ? 'b ' : ''}${isCompact(types[f], f) ? 'nw' : tags.has(f) ? '' : 'tx'}`}>{ci === 0 && openRecord ? (
                // The item's name opens its own page (its contacts, files, actions).
                <button className="rp-open" onClick={() => openRecord(w.collection, i)} title="Open">{String(r[f] ?? '') || 'Untitled'}<Icon name="chev" size={12} /></button>
              ) : w.editable !== false ? <EditableCell value={r[f]} type={types[f]} tag={tags.has(f) || specs[f]?.kind === 'choice'} spec={specs[f]} label={label(f)} listId={`${listBase}-${f}`} onSave={v => save(i, f, v)} /> : <span className="cellv"><Cell v={r[f]} type={types[f]} tag={tags.has(f)} /></span>}</td>)}
              <td className="ract">
                {w.rowCommand && <RowCmd rc={w.rowCommand} row={r} run={run} />}
                {w.editable !== false && <button className="btn g sm" onClick={() => remove(i)} aria-label="Delete row"><Icon name="x" /></button>}
              </td>
            </tr>))}</tbody></table></div>
      ) : <Empty>Nothing yet. Click Add{inst.uploads?.some(u => u.importTo === w.collection) ? ', upload a spreadsheet' : ''}, or run an agent to fill it.</Empty>}
    </Panel>
  );
}

/** A row's agent button: its label, or just the icon when the tile is narrow. */
const RowCmd = ({ rc, row, run }) => (
  <button className="btn g sm rowcmd" onClick={() => run(fillRow(rc.command, row))} title={`${rc.label}: ${fillRow(rc.command, row)}`} aria-label={rc.label}>
    <Icon name="play" /><span className="lbl">{rc.label}</span>
  </button>
);

function ListW({ w, inst, run, openRecord }) {
  const rows = inst.data?.[w.collection] || [];
  const types = inst.collections[w.collection].types || {};
  return (
    <Panel title={w.title || inst.collections[w.collection].label} right={<small>{rows.length}</small>}>
      {openRecord && urlFieldOf(inst.collections[w.collection]) && <PasteLink inst={inst} collection={w.collection} />}
      <div className="pb">{rows.length ? rows.slice(-12).reverse().map((r, i) => (
        <div className={`li lw${openRecord ? ' clk' : ''}`} key={i} onClick={() => openRecord?.(w.collection, rows.indexOf(r))}>
          <div className="grow"><div className="t">{fmt(r[w.primary], types[w.primary])}</div>
            {(w.secondary || w.badge) && <div className="m">{w.secondary && <span className="sec">{fmt(r[w.secondary], types[w.secondary])}</span>}{w.badge && r[w.badge] !== '' && r[w.badge] != null && <Cell v={r[w.badge]} type={types[w.badge]} tag />}</div>}</div>
          {w.rowCommand && <RowCmd rc={w.rowCommand} row={r} run={run} />}
        </div>)) : <Empty>Nothing yet.</Empty>}</div>
    </Panel>
  );
}

function BoardW({ w, inst, setRows, openRecord }) {
  const rows = inst.data?.[w.collection] || [];
  const col = inst.collections[w.collection];
  const specs = useFieldSpecs(inst, w.collection, col.fields);
  const [adding, setAdding] = useState(false);
  // The widget's lanes, plus any value rows actually have, so no card is hidden.
  const seen = [...new Set(rows.map(r => String(r[w.groupBy] || '').trim()).filter(Boolean))];
  const lanes = [...(w.lanes || []), ...seen.filter(s => !(w.lanes || []).some(l => l.toLowerCase() === s.toLowerCase()))].slice(0, 6);
  const types = col.types || {};
  const tags = tagFields(col, rows);
  // On a card: the two leading fields, then status-like fields (urgency), then a date.
  const rest = col.fields.filter(f => f !== w.groupBy);
  const show = [...new Set([...rest.slice(0, 2), ...rest.filter(f => tags.has(f)), ...rest.filter(f => types[f] === 'date' || /date|due/i.test(f))])].slice(0, 4);
  if (!lanes.length) return <Panel title={w.title || col.label}>{openRecord && urlFieldOf(col) && <PasteLink inst={inst} collection={w.collection} />}<Empty>Nothing to show yet.</Empty></Panel>;
  return (
    <Panel title={w.title || col.label} right={<div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><small>{rows.length}</small>
      {!adding && <button className="btn g sm" onClick={() => setAdding(true)}><Icon name="plus" />Add</button>}</div>}>
      {openRecord && urlFieldOf(col) && <PasteLink inst={inst} collection={w.collection} />}
      {adding && <AddRow fields={col.fields} specs={specs} listBase={`dl-${w.id || w.collection}`} onAdd={r => setRows(w.collection, [...rows, r])} onClose={() => setAdding(false)} />}
      <div className="pb">
        <Board rows={rows} stages={lanes} stageField={w.groupBy}
          onMove={(i, lane) => setRows(w.collection, rows.map((r, j) => j === i ? { ...r, [w.groupBy]: lane } : r))}
          toneOf={toneOf}
          render={(r) => {
            // A title, one quiet line of details, then the coloured tags together.
            const plain = show.slice(1).filter(f => !tags.has(f) && r[f] !== '' && r[f] != null).map(f => fmt(r[f], types[f]));
            const chips = show.slice(1).filter(f => tags.has(f) && r[f] !== '' && r[f] != null);
            return <><div className="t">{openRecord ? <button className="rp-open" onClick={() => openRecord(w.collection, rows.indexOf(r))}>{fmt(r[show[0]], types[show[0]])}</button> : fmt(r[show[0]], types[show[0]])}</div>
              {plain.length > 0 && <div className="m">{plain.join(' · ')}</div>}
              {chips.length > 0 && <div className="kt">{chips.map(f => <Cell key={f} v={r[f]} tag />)}</div>}</>;
          }} />
      </div>
    </Panel>
  );
}

function ChartW({ w, fit, inst }) {
  let rows = (inst.data?.[w.collection] || []).map(r => ({ x: String(r[w.x] ?? ''), y: num(r[w.y]) })).filter(p => p.y !== null);
  // Dates run left to right in time, however the rows happen to be stored.
  if (rows.length && rows.every(p => Number.isFinite(Date.parse(p.x)))) rows = [...rows].sort((a, b) => Date.parse(a.x) - Date.parse(b.x));
  rows = rows.slice(-24);
  const type = typeOf(inst, w.collection, w.y);
  const H = 150, W = 560, pad = 6;
  const max = Math.max(...rows.map(p => p.y), 0) || 1;
  const min = Math.min(...rows.map(p => p.y), 0);
  const span = max - min || 1;
  const yOf = (v) => H - pad - ((v - min) / span) * (H - pad * 2);
  const step = rows.length ? W / rows.length : W;
  return (
    <Panel title={w.title || `${label(w.y)} by ${label(w.x)}`} right={rows.length ? <small>max {fmt(max, type || 'number')}</small> : null}>
      {rows.length < 2 && w.kind !== 'bar' || !rows.length ? <Empty>The chart fills in as {inst.collections[w.collection].label.toLowerCase()} are added.</Empty> : (
        <div className="chart">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={w.title || 'Chart'}>
            <line x1="0" x2={W} y1={yOf(0)} y2={yOf(0)} className="axis" />
            {w.kind !== 'bar' ? <>
              {w.kind === 'area' && <polygon className="ar" points={`${step / 2},${yOf(0)} ${rows.map((p, i) => `${i * step + step / 2},${yOf(p.y)}`).join(' ')} ${(rows.length - 1) * step + step / 2},${yOf(0)}`} />}
              <polyline className="ln" points={rows.map((p, i) => `${i * step + step / 2},${yOf(p.y)}`).join(' ')} />
              {/* Points are zero-length round-capped lines: they stay circles however the chart stretches. */}
              {rows.map((p, i) => <line key={i} className="dot" x1={i * step + step / 2} x2={i * step + step / 2} y1={yOf(p.y)} y2={yOf(p.y)}><title>{`${p.x}: ${fmt(p.y, type || 'number')}`}</title></line>)}
            </> : rows.map((p, i) => (
              <rect key={i} className="br" x={i * step + step * 0.18} width={step * 0.64} y={Math.min(yOf(p.y), yOf(0))} height={Math.max(Math.abs(yOf(0) - yOf(p.y)), 1)} rx="3"><title>{`${p.x}: ${fmt(p.y, type || 'number')}`}</title></rect>
            ))}
          </svg>
          {/* A few labels, placed under their points and free to be wider than one bar. */}
          <div className="xl2">{rows.map((p, i) => {
            const every = Math.ceil(rows.length / (fit >= 3 ? 6 : 4));
            if ((rows.length - 1 - i) % every) return null;
            return <span key={i} title={p.x} style={{ left: `${((i + 0.5) / rows.length) * 100}%` }}>{shortLabel(p.x)}</span>;
          })}</div>
        </div>
      )}
    </Panel>
  );
}

function ProgressW({ w, inst }) {
  const rows = inst.data?.[w.collection] || [];
  const max = w.max || Math.max(100, ...rows.map(r => num(r[w.value]) || 0));
  const type = typeOf(inst, w.collection, w.value);
  return (
    <Panel title={w.title || inst.collections[w.collection].label}>
      <div className="pb">{rows.length ? rows.slice(0, 10).map((r, i) => {
        const v = num(r[w.value]) || 0;
        return (
          <div className="li" key={i} style={{ display: 'block' }}>
            <div className="prow"><span className="pl" title={String(r[w.label] ?? '')}>{r[w.label]}</span><span className="dim mono">{fmt(v, type)}{w.max ? ` / ${fmt(w.max, type)}` : ''}</span></div>
            <div className="bar" style={{ marginTop: 6 }}><i style={{ width: `${Math.max(0, Math.min(100, (v / max) * 100))}%` }} /></div>
          </div>);
      }) : <Empty>Nothing to track yet.</Empty>}</div>
    </Panel>
  );
}

function LatestW({ w, inst, outputs, onOpen }) {
  const out = outputs.find(o => o.status === 'done' && o.agentKey && (!w.agent || o.agentKey === w.agent));
  const agent = w.agent && inst.agents.find(a => a.key === w.agent);
  return (
    <Panel title={w.title || 'Latest result'} right={out ? <button className="btn g sm" onClick={() => onOpen(out.outputId)}>Open</button> : null}>
      {out ? (
        <div className="latest" onClick={() => onOpen(out.outputId)}>
          <div className="m">{out.agentName} · {timeAgo(out.createdAt)}</div>
          <div className="md clamp"><Markdown text={out.body} ctx={{ compact: true, instanceId: inst.instanceId, outputId: out.outputId }} /></div>
        </div>
      ) : <Empty>{agent ? `${agent.name}’s next result will show here.` : 'Results from this app’s agents will show here.'}</Empty>}
    </Panel>
  );
}

/**
 * What Noctus is doing: runs in progress (a batch shows how far along), what's
 * waiting on the user in recent results (emails to send, steps to approve,
 * pages to publish), and what runs next by itself (schedules, watches).
 */
function NowW({ w, inst, outputs, onOpen }) {
  const running = outputs.filter(o => o.status === 'running');
  const count = (body, kind) => (String(body || '').match(new RegExp('```\\s*noctus-' + kind, 'g')) || []).length;
  const waiting = outputs.filter(o => o.status === 'done').slice(0, 20).map(o => {
    const acted = o.acted || {};
    const left = (kind, n) => Array.from({ length: n }, (_, i) => i).filter(i => !acted[`${kind}:${i}`]).length;
    const steps = (() => { const m = String(o.body || '').match(/```\s*noctus-steps\s*\n([\s\S]*?)```/); try { return m ? (JSON.parse(m[1]).steps || []).length : 0; } catch { return 0; } })();
    const bits = [
      left('email', count(o.body, 'email')) && `${left('email', count(o.body, 'email'))} email${left('email', count(o.body, 'email')) === 1 ? '' : 's'} to send`,
      left('step', steps) && `${left('step', steps)} step${left('step', steps) === 1 ? '' : 's'} to approve`,
      left('page', count(o.body, 'page')) && 'a page to publish',
    ].filter(Boolean);
    return bits.length ? { o, text: bits.join(' · ') } : null;
  }).filter(Boolean).slice(0, 4);
  const next = (inst.agents || []).filter(a => a.enabled !== false).flatMap(a => (a.automations || []).filter(x => x.on !== false).map(x => ({
    a, when: x.type === 'schedule' ? x.label : x.type === 'data' ? `When ${x.text || 'the data changes'}` : 'When a file arrives', task: x.task,
  }))).slice(0, 5);
  const row = (key, icon, t, m, click) => (
    <div className={`li${click ? ' clk' : ''}`} key={key} onClick={click}>
      {icon === 'spin' ? <span className="spin" /> : <span className="oic"><Icon name={icon} /></span>}
      <div className="grow"><div className="t">{t}</div>{m && <div className="m">{m}</div>}</div>
    </div>);
  return (
    <Panel title={w.title || 'What Noctus is doing'}>
      <div className="pb now">
        {running.length > 0 && <div className="nowh">Working on it now</div>}
        {running.map(o => row(o.outputId, 'spin', o.progress ? `${o.agentName}: ${o.progress.done} of ${o.progress.total} ${o.progress.label}` : `${o.agentName} is working`, o.command ? `${o.command} ${o.args || ''}` : null, () => onOpen(o.outputId)))}
        {waiting.length > 0 && <div className="nowh">Waiting on you</div>}
        {waiting.map(({ o, text }) => row(`w-${o.outputId}`, 'check', text, o.title, () => onOpen(o.outputId)))}
        {next.length > 0 && <div className="nowh">Runs by itself</div>}
        {next.map(({ a, when, task }, i) => row(`n-${a.key}-${i}`, 'clock', `${when} · ${a.name}`, task ? String(task).slice(0, 110) : a.role))}
        {!running.length && !waiting.length && !next.length && <Empty>Nothing running. Run a command, or give an agent a schedule, and it shows here.</Empty>}
      </div>
    </Panel>
  );
}

function OutputsW({ w, outputs, onOpen }) {
  const list = outputs.filter(o => o.agentKey && (!w.agent || o.agentKey === w.agent)).slice(0, 6);
  return (
    <Panel title={w.title || 'Recent results'}>
      <div className="pb">{list.length ? list.map(o => (
        <div className="li clk" key={o.outputId} onClick={() => onOpen(o.outputId)}>
          {o.status === 'running' ? <span className="spin" /> : <span className="oic"><Icon name={o.status === 'failed' ? 'alert' : 'file'} /></span>}
          <div className="grow"><div className="t">{o.status === 'running' ? `${o.agentName} is working…` : o.title}</div><div className="m">{o.summary || `${o.type} · ${timeAgo(o.createdAt)}`}</div></div>
        </div>)) : <Empty>No results yet.</Empty>}</div>
    </Panel>
  );
}

function FilesW({ w, inst, onMoveFile }) {
  const cat = w.category && inst.uploads.find(u => u.key === w.category);
  const files = (inst.files || []).filter(f => !w.category || f.uploadKey === w.category);
  return (
    <Panel title={w.title || (cat ? cat.label : 'Files')} right={<small>{files.length}</small>}>
      <div className="pb">{files.length ? files.slice(0, 8).map(f => (
        <div className="li" key={f.id}><span className="oic"><Icon name="file" /></span>
          <div className="grow"><div className="t">{f.name}</div><div className="m">{timeAgo(f.uploadedAt)}{f.hasText ? ` · ${f.chars < 1000 ? f.chars : `${Math.round(f.chars / 1000)}k`} characters read` : ''}</div></div>
          <select className="field catsel" value={f.uploadKey} onChange={e => onMoveFile(f.id, e.target.value)} aria-label={`Category for ${f.name}`}>
            {inst.uploads.map(u => <option key={u.key} value={u.key}>{u.label}</option>)}
          </select>
        </div>)) : <Empty>{cat ? `Upload ${cat.label.toLowerCase()} and they’ll show here.` : 'Uploaded files show here.'}</Empty>}</div>
    </Panel>
  );
}

/** The agent a command runs, if any. */
export function agentFor(inst, command) {
  const name = String(command || '').trim().split(/\s+/)[0].toLowerCase();
  const cmd = (inst.commands || []).find(c => c.name.toLowerCase() === name);
  return cmd?.agent ? inst.agents.find(a => a.key === cmd.agent) || null : null;
}

function Banner({ w, inst, run }) {
  const buttons = w.buttons?.length ? w.buttons : (inst.commands || []).filter(c => c.agent).slice(0, 2).map(c => ({ label: c.description || c.name, command: `${c.name} ` }));
  return (
    <div className="banner-w">
      <AppTile app={inst} size="lg" />
      <div className="grow">
        <div className="bt">{inst.name}</div>
        <div className="bs">{w.subtitle || inst.tagline}</div>
      </div>
      <div className="bb">{buttons.map((b, i) => {
        const who = agentFor(inst, b.command);
        return <button key={i} className={`btn ${i === 0 ? 'acc' : 'g'} sm`} onClick={() => run(b.command)} title={who ? `Runs ${who.name}` : undefined}>{b.label}</button>;
      })}</div>
    </div>
  );
}

// ── goal ──────────────────────────────────────────────────────────────────────

const dayNum = (iso) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86400000);
const todayIso = () => new Date().toLocaleDateString('en-CA');

/**
 * What the app is for: a countdown to the goal's date, how far through the
 * run-up they are, the latest plan, and one button that plans the rest.
 * With no goal it asks for one (a name and a date), and it can be changed or
 * removed in place.
 */
function GoalW({ w, inst, outputs, run, onOpen }) {
  const g = inst.goal;
  const [editing, setEditing] = useState(!g);
  const [title, setTitle] = useState(g?.title || '');
  const [date, setDate] = useState(g?.date || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setTitle(g?.title || ''); setDate(g?.date || ''); setEditing(!g); }, [g?.title, g?.date]);   // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (body) => {
    setBusy(true);
    try { sendToApp({ type: 'view', view: await appsApi.setGoal(inst.instanceId, body) }); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  };
  if (editing) {
    return (
      <form className="goal-w edit" onSubmit={e => { e.preventDefault(); if (title.trim()) save({ title: title.trim(), date: date || null }); }}>
        <span className="gi"><Icon name="target" /></span>
        <div className="grow">
          <div className="gk">{g ? 'Change the goal' : 'What are you working toward?'}</div>
          <div className="gform">
            <input className="field" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Basketball tournament" aria-label="Goal" autoFocus={!!g} />
            <input className="field" type="date" value={date} min={todayIso()} onChange={e => setDate(e.target.value)} aria-label="Date" />
            <button className="btn acc sm" disabled={!title.trim() || busy}>{busy ? 'Saving…' : 'Set goal'}</button>
            {g && <button type="button" className="btn g sm" onClick={() => setEditing(false)}>Cancel</button>}
            {g && <button type="button" className="btn g sm" onClick={() => save({ clear: true })}>Remove goal</button>}
          </div>
        </div>
      </form>
    );
  }
  const today = todayIso();
  const start = g.start || today;
  const total = g.date ? Math.max(1, dayNum(g.date) - dayNum(start)) : 0;
  const done = g.date ? Math.min(total, Math.max(0, dayNum(today) - dayNum(start))) : 0;
  const left = g.date ? dayNum(g.date) - dayNum(today) : null;
  const weeks = Math.max(1, Math.ceil(total / 7));
  const week = Math.min(weeks, Math.floor(done / 7) + 1);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const plan = outputs.find(o => o.status === 'done' && (o.type === 'Plan' || /plan/i.test(`${o.command || ''} ${o.title || ''}`)));
  const when = g.date ? new Date(`${g.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '';
  const planIt = () => run(left !== null && left > 0
    ? `Build my full plan from today (${today}) to ${g.title} on ${g.date}: ${weeks > 1 ? `${weeks - week + 1} weeks, phased, ` : ''}with dated sessions I can add to my calendar.`
    : `Plan what to do next for ${g.title}.`);
  return (
    <div className="goal-wrap">
    <div className="goal-w">
      {left !== null && <div className="gcount">
        {left === null ? <b><Icon name="target" /></b> : left > 0 ? <><b>{left > 21 ? Math.round(left / 7) : left}</b><span>{left > 21 ? 'weeks to go' : left === 1 ? 'day to go' : 'days to go'}</span></> : left === 0 ? <><b>Today</b><span>is the day</span></> : <><b>Done</b><span>{-left} days ago</span></>}
      </div>}
      <div className="grow gmid">
        <div className="gk">Goal{when && ` · ${when}`}</div>
        <div className="gt">{g.title}</div>
        {g.date && left >= 0 && <>
          <div className="gbar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Time to the goal used"><i style={{ width: `${Math.max(pct, 2)}%` }} />
            {weeks > 1 && weeks <= 26 && Array.from({ length: weeks - 1 }, (_, i) => <s key={i} style={{ left: `${((i + 1) * 7 / total) * 100}%` }} />)}</div>
          <div className="gm">{weeks > 1 ? `Week ${week} of ${weeks}` : 'Final week'}{g.measure ? ` · ${g.measure}` : ''}</div>
        </>}
      </div>
      <div className="gbtns">
        <button className="btn acc sm" onClick={planIt}><Icon name="cal" />{plan ? 'Replan' : 'Plan it out'}</button>
        {plan && <button className="btn g sm" onClick={() => onOpen?.(plan.outputId)}>Latest plan</button>}
        <button className="btn g icon sm" onClick={() => setEditing(true)} aria-label="Change goal" title="Change goal"><Icon name="pen" /></button>
      </div>
    </div>
    {/* The goal loop: state, bottleneck, today's mission, what Noctus is doing (components/MissionPanel.jsx). */}
    <MissionPanel inst={inst} run={run} onOpen={onOpen} />
    </div>
  );
}

// Donut colours follow the same meaning as tags (urgent red, done green…);
// a colour already taken goes to the next free hue so slices stay distinct.
const TONE_COLOR = { gr: '#3fc47a', am: '#e5a13a', rd: '#ef6a6a', h0: '#8fa9ff', h1: '#c29bff', h2: '#3fd0bd', h3: '#f472b6', h4: '#38c9e4' };
const SPARE = ['#8fa9ff', '#c29bff', '#3fd0bd', '#f472b6', '#38c9e4', '#9aa3b2'];
function sliceColors(labels) {
  const used = new Set();
  return labels.map(l => {
    let c = TONE_COLOR[toneOf(l)];
    if (!c || used.has(c)) c = SPARE.find(x => !used.has(x)) || '#9aa3b2';
    used.add(c);
    return c;
  });
}

function DonutW({ w, inst }) {
  const rows = inst.data?.[w.collection] || [];
  const groups = {};
  for (const r of rows) {
    const k = String(r[w.groupBy] ?? '').trim() || 'Unset';
    groups[k] = (groups[k] || 0) + (w.value ? num(r[w.value]) || 0 : 1);
  }
  const entries = Object.entries(groups).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const type = w.value ? typeOf(inst, w.collection, w.value) || 'number' : 'number';
  const total = entries.reduce((n, e) => n + e[1], 0) || 1;
  const colors = sliceColors(entries.map(e => e[0]));
  const R = 46, C = 2 * Math.PI * R;
  let acc = 0;
  const short = (v) => type === 'money' || Math.abs(v) >= 10000
    ? new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1, ...(type === 'money' ? { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' } : {}) }).format(v)
    : fmt(v, type);
  return (
    <Panel title={w.title || `By ${label(w.groupBy)}`}>
      {entries.length ? (
        <div className="donut2">
          <svg viewBox="0 0 120 120" role="img" aria-label={`${w.title || label(w.groupBy)}: ${entries.map(e => `${e[0]} ${Math.round((e[1] / total) * 100)}%`).join(', ')}`}>
            <circle cx="60" cy="60" r={R} className="track" />
            {entries.map(([k, v], j) => {
              const len = (v / total) * C;
              const el = <circle key={k} cx="60" cy="60" r={R} fill="none" stroke={colors[j]} strokeWidth="16"
                strokeDasharray={`${entries.length > 1 ? Math.max(len - 1.5, 0.5) : len} ${C}`} strokeDashoffset={-acc} transform="rotate(-90 60 60)"><title>{`${k}: ${fmt(v, type)}`}</title></circle>;
              acc += len;
              return el;
            })}
            <text x="60" y="60" textAnchor="middle" className="v">{short(total)}</text>
            <text x="60" y="75" textAnchor="middle" className="g">total</text>
          </svg>
          <div className="lg">{entries.map(([k, v], j) => (
            <div key={k}><i style={{ background: colors[j] }} /><span className="k" title={k}>{k}</span><b>{short(v)}</b><span className="p">{Math.round((v / total) * 100)}%</span></div>
          ))}</div>
        </div>
      ) : <Empty>Fills in as {inst.collections[w.collection].label.toLowerCase()} are added.</Empty>}
    </Panel>
  );
}

const dayKey = (d) => d.toISOString().slice(0, 10);
function HeatmapW({ w, fit, inst }) {
  const rows = inst.data?.[w.collection] || [];
  const byDay = {};
  for (const r of rows) {
    const t = Date.parse(r[w.date]);
    if (!Number.isFinite(t)) continue;
    const k = dayKey(new Date(t));
    byDay[k] = (byDay[k] || 0) + (w.value ? num(r[w.value]) || 0 : 1);
  }
  // Wider tiles show more history rather than bigger squares.
  const weeks = Math.max(w.weeks || 16, { 3: 20, 4: 26 }[fit] || 0);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  // Columns are weeks starting on Monday, ending with the current week.
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - (weeks - 1) * 7 - (today.getUTCDay() + 6) % 7);
  const days = [];
  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) days.push(dayKey(d));
  const max = Math.max(...days.map(k => byDay[k] || 0), 0);
  const active = days.filter(k => byDay[k]).length;
  const total = days.reduce((n, k) => n + (byDay[k] || 0), 0);
  const level = (v) => !v ? 0 : max ? Math.min(4, Math.ceil((v / max) * 4)) : 1;
  const type = w.value ? typeOf(inst, w.collection, w.value) : 'number';
  return (
    <Panel title={w.title || 'Activity'} right={<small>{active} active days · {fmt(total, type || 'number')}{w.value ? ` ${label(w.value).toLowerCase()}` : ''}</small>}>
      <div className="heat">
        <div className="hwd"><span>Mon</span><span /><span>Wed</span><span /><span>Fri</span><span /><span /></div>
        <div className="hgrid" style={{ '--wk': Math.ceil(days.length / 7) }}>
          {days.map(k => <i key={k} className={`l${level(byDay[k])}`} title={`${k}: ${byDay[k] ? fmt(byDay[k], type || 'number') : 'nothing'}`} />)}
        </div>
      </div>
      <div className="hleg"><span>Less</span>{[0, 1, 2, 3, 4].map(l => <i key={l} className={`l${l}`} />)}<span>More</span></div>
    </Panel>
  );
}

function RingW({ w, inst, outputs }) {
  const v = Number(kpiValue({ collection: w.collection, agg: w.agg, field: w.field, within: w.within }, inst, outputs)) || 0;
  const pct = Math.min(100, Math.round((v / w.goal) * 100));
  const type = w.field ? typeOf(inst, w.collection, w.field) || 'number' : 'number';
  const r = 52, c = 2 * Math.PI * r;
  return (
    <Panel title={w.title || 'Goal'}>
      <div className="ringw">
        <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`${pct}% of goal`}>
          <circle cx="70" cy="70" r={r} className="track" />
          <circle cx="70" cy="70" r={r} className="val" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 70 70)" />
          <text x="70" y="68" textAnchor="middle" className="v">{fmt(v, type)}</text>
          <text x="70" y="88" textAnchor="middle" className="g">of {fmt(w.goal, type)}</text>
        </svg>
        <div>
          <div className="rl">{w.label || label(w.field || 'Total')}</div>
          <div className={`rp ${pct >= 100 ? 'gr' : pct >= 60 ? 'am' : ''}`}>{pct >= 100 ? 'Goal reached' : `${pct}% there`}</div>
          {w.within && <div className="dim" style={{ fontSize: 11.5 }}>Within {w.within.days} days of today</div>}
        </div>
      </div>
    </Panel>
  );
}

function FormW({ w, inst, setRows }) {
  const col = inst.collections[w.collection];
  const fields = w.fields?.length ? w.fields : col.fields;
  const types = col.types || {};
  const specs = useFieldSpecs(inst, w.collection, col.fields);
  const blank = () => Object.fromEntries(fields.map(f => [f, initialValue(specs[f])]));
  const [row, setRow] = useState(blank);
  const rows = inst.data?.[w.collection] || [];
  return (
    <Panel title={w.title || `Log ${col.label.toLowerCase()}`}>
      <form className="logf" onSubmit={e => {
        e.preventDefault();
        if (!fields.some(f => String(row[f] ?? '').trim() && String(row[f]) !== initialValue(specs[f]))) return;
        const full = Object.fromEntries(col.fields.map(f => [f, fields.includes(f) ? toStored(specs[f], row[f]) : '']));
        setRows(w.collection, [...rows, full]);
        setRow(blank());
        toast.success(`Logged to ${col.label}`);
      }}>
        {fields.map(f => (
          <label key={f} className="lf">
            <span>{label(f)}</span>
            {specs[f].kind === 'choice' && specs[f].options.length <= 5 ? (
              // A few choices: one tap each, in their colours.
              <div className="pills">{specs[f].options.map(o => <button type="button" key={o.value} className={`tag ${toneOf(o.value)}${row[f] === o.value ? ' sel' : ''}`} onClick={() => setRow(r => ({ ...r, [f]: r[f] === o.value ? '' : o.value }))}>{o.label}</button>)}</div>
            ) : (
              <FieldInput spec={specs[f]} value={row[f]} onChange={val => setRow(r => ({ ...r, [f]: val }))} placeholder={label(f)} listId={`dl-${w.id}-${f}`} />
            )}
          </label>
        ))}
        <button className="btn acc sm">{w.submit || 'Log it'}</button>
      </form>
    </Panel>
  );
}

// ── the grid ──────────────────────────────────────────────────────────────────

// Columns each widget type may take (mirrors SIZES in Backend/data/apps/dashboard.js,
// which is what actually enforces them when the dashboard is saved).
const SIZES = {
  banner: [4, 4], kpis: [4, 4], native: [4, 4], board: [4, 4], goal: [2, 4],
  table: [2, 4], heatmap: [2, 4], chart: [2, 4], latest: [2, 4],
  list: [1, 4], progress: [1, 4], files: [1, 4], actions: [1, 4],
  outputs: [1, 2], ring: [1, 2], donut: [1, 2], form: [1, 2], text: [1, 2],
  positions: [2, 4], statement: [2, 4], watchlist: [2, 4], pricechart: [2, 4], trend: [2, 4],
};
const colsOf = (w) => w.cols || (w.span === 1 ? 2 : 4);
// The words that say what a number counts ("Positions tracked" → position), for spotting repeats.
const keyWords = (s) => String(s || '').toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3 && !['total', 'count', 'this', 'week', 'month', 'sent', 'tracked', 'logged', 'scheduled', 'received', 'identified', 'number'].includes(w)).map(w => w.replace(/(ies)$/, 'y').replace(/s$/, ''));

/**
 * Each widget's span in a grid of `n` columns (4, 2 or 1: what the dashboard's
 * own width allows). Sizes scale down, then every row is closed by widening
 * the widgets in it, so no width ever leaves an empty corner.
 */
function spansFor(widgets, n) {
  const spans = widgets.map(w => n === 4 ? colsOf(w) : n === 2 ? (colsOf(w) >= 3 ? 2 : 1) : 1);
  let row = [], used = 0;
  const close = () => {
    for (let k = row.length - 1; used < n && k >= 0; k--) {
      const i = row[k], max = n === 4 ? (SIZES[widgets[i].type]?.[1] ?? 4) : n;
      const add = Math.min(max - spans[i], n - used);
      if (add > 0) { spans[i] += add; used += add; }
    }
    if (used < n && row.length) spans[row[row.length - 1]] += n - used;
    row = []; used = 0;
  };
  spans.forEach((s, i) => {
    if (used + s > n) close();
    row.push(i); used += s;
    if (used === n) close();
  });
  close();
  return spans;
}

/** The dashboard's own width (the rail changes it) and the columns that allows. */
function useGrid(ref) {
  const [width, setWidth] = useState(900);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return { width, n: width >= 760 ? 4 : width >= 480 ? 2 : 1 };
}

function Widget(props) {
  const { w, inst, outputs, run, setRows } = props;
  switch (w.type) {
    case 'native': { const L = LAYOUTS[inst.layout] || LAYOUTS.generic; return <div className="native"><L inst={inst} outputs={outputs} run={run} setRows={setRows} /></div>; }
    case 'kpis': return <Kpis items={w.items.map(k => {
      const v = kpiValue(k, inst, outputs);
      const type = k.format || (k.agg === 'count' ? 'number' : typeOf(inst, k.collection, k.field) || 'number');
      // The filter under the number only when the label doesn't already say it ("Applied" over "Applied").
      const eq = String(k.where?.equals ?? '');
      const sub = k.within ? `within ${k.within.days} days` : eq && !/^(yes|no|true|false)$/i.test(eq) && !String(k.label).toLowerCase().includes(eq.toLowerCase()) ? eq : '';
      return [k.label, fmt(v, k.agg === 'avg' && type === 'number' ? 'number' : type), sub];
    })} />;
    case 'table': return <TableW {...props} />;
    case 'list': return <ListW {...props} />;
    case 'board': return <BoardW {...props} />;
    case 'chart': return <ChartW {...props} />;
    case 'progress': return <ProgressW {...props} />;
    case 'actions': return (
      <Panel title={w.title || 'Actions'}><div className="acts-grid">{w.buttons.map((b, i) => {
        const who = agentFor(inst, b.command);
        return (
          <button key={i} className="actb" onClick={() => run(b.command)} title={who ? `Runs ${who.name}` : 'Updates the app'}>
            <span className="ai"><Icon name={b.icon || (who ? 'play' : 'plus')} /></span>
            <span className="grow"><span className="l">{b.label}</span><span className="w">{who ? who.name : 'Updates your data'}</span></span>
          </button>);
      })}</div></Panel>);
    case 'banner': return <Banner {...props} />;
    case 'goal': return <GoalW {...props} />;
    case 'donut': return <DonutW {...props} />;
    case 'heatmap': return <HeatmapW {...props} />;
    case 'ring': return <RingW {...props} />;
    case 'form': return <FormW {...props} />;
    case 'latest': return <LatestW {...props} />;
    case 'outputs': return <OutputsW {...props} />;
    case 'now': return <NowW {...props} />;
    case 'files': return <FilesW {...props} />;
    case 'watchlist': return <WatchlistW {...props} />;
    case 'positions': return <PositionsW {...props} />;
    case 'statement': return <StatementW {...props} />;
    case 'pricechart': return <PriceChartW {...props} />;
    case 'trend': return <TrendW {...props} />;
    case 'text': return <Panel title={w.title || 'Notes'}><div className="pb md"><Markdown text={w.markdown} /></div></Panel>;
    default: return null;
  }
}

export default function Dashboard({ inst, outputs, run, setRows, editing, onChange, onOpen, onMoveFile }) {
  // What Noctus is doing lives in the Activity feed beside the dashboard, so the old panel would repeat it.
  const all = inst.dashboard || [];
  // A number the mission panel already shows as a ring isn't repeated in a KPI row.
  const metricWords = (inst.goal ? inst.mission?.metrics || [] : []).map(m => keyWords(m.label));
  const dupe = (label) => metricWords.some(ws => keyWords(label).some(w => ws.includes(w)));
  const widgets = editing ? all : all.filter(w => w.type !== 'now').map(w => (w.type === 'kpis' && metricWords.length ? { ...w, items: w.items.filter(k => !dupe(k.label)) } : w)).filter(w => w.type !== 'kpis' || w.items.length > 1 || !metricWords.length);
  const move = (i, d) => { const next = [...widgets]; const [x] = next.splice(i, 1); next.splice(i + d, 0, x); onChange(next); };
  const resize = (i, d) => onChange(widgets.map((w, j) => j === i ? { ...w, cols: colsOf(w) + d } : w));
  const remove = (i) => onChange(widgets.filter((_, j) => j !== i));
  // The item whose page is open (components/RecordPage.jsx).
  const [rec, setRec] = useState(null);
  const openRecord = React.useCallback((collection, index) => { if (index >= 0) setRec({ collection, index }); }, []);
  const props = useMemo(() => ({ inst, outputs, run, setRows, onOpen, onMoveFile, openRecord: editing ? null : openRecord }), [inst, outputs, run, setRows, onOpen, onMoveFile, openRecord, editing]);
  const gridRef = useRef(null);
  const { width, n } = useGrid(gridRef);
  // How much a tile can hold, in quarter-dashboard units of about 200px, from its real width.
  const fitOf = (span) => Math.max(1, Math.min(4, Math.floor(((width + 14) * span / n - 14) / 200)));
  const spans = useMemo(() => spansFor(widgets, n), [widgets, n]);

  return (
    <div ref={gridRef} className={`dash${editing ? ' editing' : ''}`} style={{ '--gc': n }}>
      {widgets.map((w, i) => (
        <div key={w.id} className={`dw c${colsOf(w)} t-${w.type}`} style={{ gridColumn: `span ${spans[i]}` }}
          // Which widgets people actually use feeds the learning loop (lib/track.js).
          onClickCapture={e => !editing && trackWidget(inst.instanceId, w, e.target.closest('.rowcmd, .actb, .banner-w button') ? 'run' : e.target.closest('.kc .acts') ? 'move' : 'click')}
          onSubmitCapture={() => !editing && trackWidget(inst.instanceId, w, 'submit')}
          onChangeCapture={() => !editing && trackWidget(inst.instanceId, w, 'edit')}>
          {editing && (
            <div className="wtools">
              <span className="wt">{w.type === 'native' ? 'Built-in screen' : w.title || w.type}</span>
              <button className="btn g sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><Icon name="down" style={{ transform: 'rotate(180deg)' }} /></button>
              <button className="btn g sm" disabled={i === widgets.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><Icon name="down" /></button>
              {(() => { const [lo, hi] = SIZES[w.type] || [1, 4]; return lo < hi && <>
                <button className="btn g sm" disabled={colsOf(w) <= lo} onClick={() => resize(i, -1)}>Narrower</button>
                <button className="btn g sm" disabled={colsOf(w) >= hi} onClick={() => resize(i, 1)}>Wider</button>
              </>; })()}
              <button className="btn g sm" disabled={widgets.length === 1} onClick={() => remove(i)} aria-label="Remove widget"><Icon name="trash" /></button>
            </div>
          )}
          <Widget w={w} fit={fitOf(spans[i])} {...props} />
        </div>
      ))}
      {rec && <RecordPage inst={inst} collection={rec.collection} index={rec.index} outputs={outputs} setRows={setRows} run={run} onOpen={(id) => { setRec(null); onOpen?.(id); }} onClose={() => setRec(null)} />}
    </div>
  );
}
