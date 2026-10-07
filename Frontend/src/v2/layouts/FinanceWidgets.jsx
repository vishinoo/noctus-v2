/**
 * Dashboard widgets for money, markets and anything measured over time
 * (specs: Backend/data/apps/dashboard.js; live data: Backend/routes/finance.js).
 *
 *   WatchlistW   every ticker in a list: live price, day move, a sparkline
 *   PositionsW   holdings at live prices: value, P&L, today, allocation, totals
 *   StatementW   line items by period (a P&L, a budget) with totals and change
 *   PriceChartW  a price history with a range picker, and the user's trades on it
 *   TrendW       a metric per day / week / month against a target
 *
 * Prices refresh every minute while the dashboard is open; the server caches
 * quotes for five minutes, so a busy dashboard costs nothing extra.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { appsApi } from '../lib/appsApi.js';
import { Panel, Empty } from './index.jsx';

// ── values ────────────────────────────────────────────────────────────────────

const num = (v) => { if (typeof v === 'number') return v; const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };
const sym = (v) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9.\-=^]/g, '');
const label = (f) => String(f || '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
const money = (n, d) => (n === null || n === undefined ? '—' : n.toLocaleString(undefined, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: d ?? (Math.abs(n) >= 1000 ? 0 : 2), minimumFractionDigits: d ?? (Math.abs(n) >= 1000 ? 0 : 2) }));
const compact = (n, isMoney) => (n === null ? '—' : new Intl.NumberFormat(undefined, { notation: Math.abs(n) >= 10000 ? 'compact' : 'standard', maximumFractionDigits: Math.abs(n) >= 10000 ? 1 : 2, ...(isMoney ? { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' } : {}) }).format(n));
const pct = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(Math.abs(n) >= 100 ? 0 : 2)}%`);
const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'dn' : '');

/** Live quotes for `symbols`, refreshed every minute. */
function useQuotes(symbols) {
  const key = [...new Set(symbols)].sort().join(',');
  const [q, setQ] = useState({});
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    const load = () => appsApi.quotes(key.split(',')).then(r => live && setQ(r.quotes || {})).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => { live = false; clearInterval(t); };
  }, [key]);
  return q;
}

function useHistories(symbols, range = '1mo') {
  const key = [...new Set(symbols)].sort().join(',');
  const [h, setH] = useState({});
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    appsApi.histories(key.split(','), range).then(r => live && setH(r.histories || {})).catch(() => {});
    return () => { live = false; };
  }, [key, range]);
  return h;
}

function Spark({ points, w = 90, h = 26 }) {
  if (!points?.length || points.length < 2) return <span className="spk none" />;
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1;
  const d = points.map((p, i) => `${(i / (points.length - 1)) * w},${h - 2 - ((p - min) / span) * (h - 4)}`).join(' ');
  return (
    <svg className={`spk ${tone(points.at(-1) - points[0])}`} viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <polyline points={d} />
    </svg>
  );
}

// Sample rows included: a template shows what it will look like (the app page labels them as samples).
const rowsOf = (inst, c) => inst.data?.[c] || [];

// ── Watchlist ─────────────────────────────────────────────────────────────────

export function WatchlistW({ w, inst }) {
  const rows = rowsOf(inst, w.collection).filter(r => sym(r[w.symbol]));
  const symbols = rows.map(r => sym(r[w.symbol]));
  const q = useQuotes(symbols);
  const h = useHistories(symbols, w.range || '1mo');
  return (
    <Panel title={w.title || 'Watchlist'} right={<small>{(w.range || '1mo').toUpperCase()} trend · live</small>}>
      {!rows.length ? <Empty>Add tickers to {inst.collections[w.collection].label.toLowerCase()} and their prices show here, live.</Empty> : (
        <div className="fin-list">
          {rows.slice(0, 20).map((r, i) => {
            const s = sym(r[w.symbol]), x = q[s];
            return (
              <div className="fin-row" key={`${s}-${i}`}>
                <div className="fs"><b>{s}</b><span>{x?.name && x.name !== s ? x.name : w.note ? r[w.note] : ''}</span></div>
                <Spark points={h[s]?.points} />
                <div className="fp"><b>{x ? money(x.price) : '…'}</b><span className={tone(x?.dayPct)}>{x ? pct(x.dayPct) : ''}</span></div>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

// ── Positions ─────────────────────────────────────────────────────────────────

export function PositionsW({ w, inst }) {
  const rows = rowsOf(inst, w.collection).filter(r => sym(r[w.symbol]) && num(r[w.shares]));
  const q = useQuotes(rows.map(r => sym(r[w.symbol])));
  const lines = rows.map(r => {
    const s = sym(r[w.symbol]), shares = num(r[w.shares]), x = q[s];
    const basis = w.costType === 'total' ? num(r[w.cost]) : (num(r[w.cost]) ?? null) !== null ? num(r[w.cost]) * shares : null;
    const value = x?.price != null ? x.price * shares : null;
    const pnl = value !== null && basis !== null ? value - basis : null;
    const today = value !== null && x?.dayPct != null ? value - value / (1 + x.dayPct / 100) : null;
    return { s, name: x?.name, shares, price: x?.price ?? null, basis, value, pnl, pnlPct: pnl !== null && basis ? (pnl / basis) * 100 : null, today, dayPct: x?.dayPct ?? null };
  });
  const sum = (k) => lines.reduce((a, l) => (l[k] === null ? a : a + l[k]), 0);
  const total = sum('value'), basis = sum('basis'), pnl = sum('pnl'), today = sum('today');
  const priced = lines.some(l => l.value !== null);
  return (
    <Panel title={w.title || 'Portfolio'} right={<small>live prices</small>}>
      {!rows.length ? <Empty>Add holdings (ticker, shares, cost) to {inst.collections[w.collection].label.toLowerCase()} to see them valued live.</Empty> : <>
        <div className="fin-tot">
          <div><span>Value</span><b>{priced ? money(total, 0) : '…'}</b></div>
          <div><span>Total P&amp;L</span><b className={tone(pnl)}>{priced ? `${money(pnl, 0)} · ${pct(basis ? (pnl / basis) * 100 : null)}` : '…'}</b></div>
          <div><span>Today</span><b className={tone(today)}>{priced ? `${money(today, 0)} · ${pct(total ? (today / (total - today)) * 100 : null)}` : '…'}</b></div>
        </div>
        <div className="fin-tbl-wrap"><table className="tbl fin-tbl">
          <thead><tr><th>Holding</th><th className="r">Shares</th><th className="r">Price</th><th className="r">Value</th><th className="r">P&amp;L</th><th className="r">Today</th><th>Weight</th></tr></thead>
          <tbody>{[...lines].sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).map((l, i) => (
            <tr key={`${l.s}-${i}`}>
              <td><b>{l.s}</b>{l.name && l.name !== l.s && <div className="sub">{l.name}</div>}</td>
              <td className="r">{l.shares.toLocaleString()}</td>
              <td className="r">{money(l.price)}</td>
              <td className="r">{money(l.value, 0)}</td>
              <td className={`r ${tone(l.pnl)}`}>{money(l.pnl, 0)}<div className="sub">{pct(l.pnlPct)}</div></td>
              <td className={`r ${tone(l.dayPct)}`}>{pct(l.dayPct)}</td>
              <td className="wcol"><div className="wbar"><i style={{ width: `${total && l.value ? (l.value / total) * 100 : 0}%` }} /></div><span>{total && l.value ? `${Math.round((l.value / total) * 100)}%` : ''}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
      </>}
    </Panel>
  );
}

// ── Statement ─────────────────────────────────────────────────────────────────

export function StatementW({ w, inst }) {
  const col = inst.collections[w.collection];
  const isMoney = (f) => ['money'].includes(col.types?.[f]) || /revenue|sales|cost|cogs|expense|income|profit|spend|cash|price|rent|salary|payroll|marketing|budget|amount|total/i.test(f);
  const { periods, table } = useMemo(() => {
    const by = new Map();
    for (const r of rowsOf(inst, w.collection)) {
      const p = String(r[w.period] ?? '').trim();
      if (!p) continue;
      const acc = by.get(p) || Object.fromEntries(w.items.map(f => [f, 0]));
      for (const f of w.items) acc[f] += num(r[f]) ?? 0;
      by.set(p, acc);
    }
    let ps = [...by.keys()];
    if (ps.every(p => Number.isFinite(Date.parse(p.length === 7 ? `${p}-01` : p)))) ps.sort((a, b) => Date.parse(a.length === 7 ? `${a}-01` : a) - Date.parse(b.length === 7 ? `${b}-01` : b));
    ps = ps.slice(-(w.periods || 6));
    const t = ps.map(p => {
      const v = by.get(p);
      for (const tot of w.totals || []) v[`__${tot.label}`] = tot.plus.reduce((a, f) => a + (v[f] || 0), 0) - tot.minus.reduce((a, f) => a + (v[f] || 0), 0);
      return v;
    });
    return { periods: ps, table: t };
  }, [inst, w]);
  // A cost going up is bad news: its change shows red. (Totals and income lines: up is good.)
  const isCost = (f) => /cost|cogs|expense|payroll|salar|wage|marketing|software|rent|other|spend|fee|tax|interest|travel|util/i.test(f) && !/revenue|income|profit/i.test(f);
  const lines = [...w.items.map(f => ({ key: f, label: label(f), money: isMoney(f), cost: isCost(f) })), ...(w.totals || []).map(t => ({ key: `__${t.label}`, label: t.label, money: true, total: true }))];
  // One format for the whole table: whole amounts, compact only for millions.
  const cell = (v, m) => (v === null || v === undefined ? '—' : Math.abs(v) >= 1e6 ? compact(v, m) : m ? money(v, 0) : v.toLocaleString(undefined, { maximumFractionDigits: 1 }));
  const change = (k) => {
    if (table.length < 2) return null;
    const a = table.at(-2)[k], b = table.at(-1)[k];
    return a ? ((b - a) / Math.abs(a)) * 100 : null;
  };
  const shortP = (p) => { const d = Date.parse(p.length === 7 ? `${p}-01` : p); return Number.isFinite(d) && /^\d{4}-\d{2}/.test(p) ? new Date(p.length === 7 ? `${p}-01T12:00:00` : `${p}T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : p; };
  return (
    <Panel title={w.title || 'Statement'} right={periods.length ? <small>{periods.length} periods</small> : null}>
      {!periods.length ? <Empty>Add rows to {col.label.toLowerCase()} with a {label(w.period).toLowerCase()} and the statement builds itself.</Empty> : (
        <div className="fin-tbl-wrap"><table className="tbl fin-tbl stmt">
          <thead><tr><th />{periods.map(p => <th key={p} className="r">{shortP(p)}</th>)}{periods.length > 1 && <th className="r">Change</th>}</tr></thead>
          <tbody>{lines.map(l => {
            const c = change(l.key);
            return (
              <tr key={l.key} className={l.total ? 'tot' : ''}>
                <td>{l.label}</td>
                {table.map((v, i) => <td key={i} className={`r${v[l.key] < 0 ? ' dn' : ''}`}>{cell(v[l.key], l.money)}</td>)}
                {periods.length > 1 && <td className={`r ${tone(l.cost ? -c : c)}`}>{pct(c)}</td>}
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </Panel>
  );
}

// ── Price chart ───────────────────────────────────────────────────────────────

const RANGES = ['5d', '1mo', '3mo', '6mo', '1y', '5y'];

export function PriceChartW({ w, inst }) {
  const choices = w.collection ? [...new Set(rowsOf(inst, w.collection).map(r => sym(r[w.field])).filter(Boolean))] : [w.symbol];
  const [pick, setPick] = useState(choices[0] || '');
  const [range, setRange] = useState(w.range || '6mo');
  const [h, setH] = useState(null);
  const [hover, setHover] = useState(null);
  const s = choices.includes(pick) ? pick : choices[0] || '';
  useEffect(() => {
    if (!s) return undefined;
    let live = true;
    setH(null);
    appsApi.history(s, range).then(r => live && setH(r.history || false)).catch(() => live && setH(false));
    return () => { live = false; };
  }, [s, range]);
  const pts = h?.points || [];
  const W = 560, H = 170, pad = 8;
  const min = pts.length ? Math.min(...pts.map(p => p.c)) : 0, max = pts.length ? Math.max(...pts.map(p => p.c)) : 1, span = max - min || 1;
  const t0 = pts[0]?.t, t1 = pts.at(-1)?.t;
  const xOf = (t) => ((t - t0) / ((t1 - t0) || 1)) * W;
  const yOf = (v) => H - pad - ((v - min) / span) * (H - pad * 2);
  const marks = w.markers ? rowsOf(inst, w.markers.collection).filter(r => (!w.markers.symbol || sym(r[w.markers.symbol]) === s) && num(r[w.markers.price]) !== null && Date.parse(r[w.markers.date]) >= t0 && Date.parse(r[w.markers.date]) <= t1) : [];
  const up = pts.length > 1 && pts.at(-1).c >= pts[0].c;
  const shown = hover !== null ? pts[hover] : pts.at(-1);
  return (
    <Panel title={w.title || `${s} price`} right={choices.length > 1 ? (
      <select className="field fin-pick" value={s} onChange={e => setPick(e.target.value)} aria-label="Ticker">{choices.map(c => <option key={c}>{c}</option>)}</select>
    ) : null}>
      <div className="chart fin-chart">
        {!s ? <Empty>Add a ticker to see its price history.</Empty> : h === null ? <div className="fin-load"><span className="spin" /></div> : !pts.length ? <Empty>No price history for {s}.</Empty> : <>
          <div className="fin-head">
            <b>{money(shown.c)}</b>
            <span className={up ? 'up' : 'dn'}>{pct(h.changePct)} · {range.toUpperCase()}</span>
            <span className="dim">{new Date(shown.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: range === '5y' || range === '1y' ? '2-digit' : undefined })}</span>
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${s} price, ${range}`}
            onMouseMove={e => { const b = e.currentTarget.getBoundingClientRect(); const x = ((e.clientX - b.left) / b.width) * W; let best = 0; for (let i = 0; i < pts.length; i++) if (Math.abs(xOf(pts[i].t) - x) < Math.abs(xOf(pts[best].t) - x)) best = i; setHover(best); }}
            onMouseLeave={() => setHover(null)}>
            <polygon className={`fa ${up ? 'up' : 'dn'}`} points={`0,${H} ${pts.map(p => `${xOf(p.t)},${yOf(p.c)}`).join(' ')} ${W},${H}`} />
            <polyline className={`fl ${up ? 'up' : 'dn'}`} points={pts.map(p => `${xOf(p.t)},${yOf(p.c)}`).join(' ')} />
            {marks.map((r, i) => <line key={i} className="mk" x1={xOf(Date.parse(r[w.markers.date]))} x2={xOf(Date.parse(r[w.markers.date]))} y1={yOf(num(r[w.markers.price]))} y2={yOf(num(r[w.markers.price]))}><title>{`${r[w.markers.date]} · ${money(num(r[w.markers.price]))}`}</title></line>)}
            {hover !== null && <line className="hv" x1={xOf(pts[hover].t)} x2={xOf(pts[hover].t)} y1="0" y2={H} />}
          </svg>
          <div className="fin-ranges">{RANGES.map(r => <button key={r} className={r === range ? 'on' : ''} onClick={() => setRange(r)}>{r.toUpperCase()}</button>)}{marks.length > 0 && <span className="dim">● your trades</span>}</div>
        </>}
      </div>
    </Panel>
  );
}

// ── Trend ─────────────────────────────────────────────────────────────────────

function bucketOf(iso, period) {
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  if (period === 'month') return String(iso).slice(0, 7);
  if (period === 'week') { const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day); }
  return d.toISOString().slice(0, 10);
}
const bucketLabel = (b, period) => period === 'month'
  ? new Date(`${b}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short' })
  : new Date(`${b}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function TrendW({ w, inst }) {
  const col = inst.collections[w.collection];
  const isMoney = w.format === 'money' || col.types?.[w.value] === 'money';
  const f = (n) => (n === null ? '—' : w.format === 'percent' ? `${Math.round(n * 10) / 10}%` : compact(n, isMoney));
  const today = new Date().toISOString().slice(0, 10);
  const points = useMemo(() => {
    const by = new Map();
    for (const r of rowsOf(inst, w.collection)) {
      // A month ("2026-09") counts as its first day.
      const raw = String(r[w.date] || '').trim();
      const d = /^\d{4}-\d{2}$/.test(raw) ? `${raw}-01` : raw.slice(0, 10);
      if (!d || d > today) continue;                       // the plan ahead isn't a result
      const b = bucketOf(d, w.period);
      if (!b) continue;
      const v = w.agg === 'count' ? 1 : num(r[w.value]);
      if (v === null) continue;
      const a = by.get(b) || { sum: 0, n: 0, last: null, lastD: '' };
      a.sum += v; a.n += 1; if (d >= a.lastD) { a.last = v; a.lastD = d; }
      by.set(b, a);
    }
    let pts = [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([b, a]) => ({ b, v: w.agg === 'avg' ? a.sum / a.n : w.agg === 'last' ? a.last : a.sum }));
    if (w.cumulative) { let run = 0; pts = pts.map(p => ({ ...p, v: (run += p.v) })); }
    return pts.slice(-12);
  }, [inst, w, today]);
  const W = 560, H = 150, pad = 6;
  const max = Math.max(...points.map(p => p.v), w.target || 0, 0) || 1;
  const yOf = (v) => H - pad - (v / max) * (H - pad * 2);
  const step = points.length ? W / points.length : W;
  const cur = points.at(-1)?.v ?? null;
  const prev = points.at(-2)?.v ?? null;
  const per = { day: 'today', week: 'this week', month: 'this month' }[w.period];
  return (
    <Panel title={w.title || `${w.agg === 'count' ? col.label : label(w.value)} per ${w.period}`} right={cur !== null ? <small><b>{f(cur)}</b> {w.cumulative ? 'to date' : per}{w.target ? ` · target ${f(w.target)}` : ''}</small> : null}>
      {!points.length ? <Empty>The trend fills in as {col.label.toLowerCase()} are logged.</Empty> : (
        <div className="chart fin-trend">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={w.title || 'Trend'}>
            <line x1="0" x2={W} y1={yOf(0)} y2={yOf(0)} className="axis" />
            {points.map((p, i) => (
              <rect key={p.b} className={`br${w.target && p.v >= w.target ? ' hit' : ''}${i === points.length - 1 ? ' cur' : ''}`} x={i * step + step * 0.18} width={step * 0.64} y={yOf(p.v)} height={Math.max(yOf(0) - yOf(p.v), 1)} rx="3"><title>{`${bucketLabel(p.b, w.period)}: ${f(p.v)}`}</title></rect>
            ))}
            {w.target > 0 && <line className="tg" x1="0" x2={W} y1={yOf(w.target)} y2={yOf(w.target)} />}
          </svg>
          <div className="xl2">{points.map((p, i) => {
            const every = Math.ceil(points.length / 6);
            if ((points.length - 1 - i) % every) return null;
            return <span key={p.b} style={{ left: `${((i + 0.5) / points.length) * 100}%` }}>{bucketLabel(p.b, w.period)}</span>;
          })}</div>
          {prev !== null && cur !== null && !w.cumulative && <div className="fin-note"><span className={tone(cur - prev)}>{pct(prev ? ((cur - prev) / Math.abs(prev)) * 100 : null)}</span> vs last {w.period}{w.target ? ` · ${cur >= w.target ? 'on target' : `${f(w.target - cur)} to go`}` : ''}</div>}
        </div>
      )}
    </Panel>
  );
}
