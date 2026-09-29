/**
 * Add a company by searching for it ("nvid" → NVDA · NVIDIA Corporation)
 * instead of typing a command. Picking one hands the symbol to `onPick`; the
 * server fills in the name and live price (lib/market.js).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { appsApi } from '../lib/appsApi.js';

export default function TickerSearch({ onPick, have = [], placeholder = 'Add a company or ticker' }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const owned = new Set(have.map(s => String(s).toUpperCase()));

  useEffect(() => {
    const text = q.trim();
    if (!text) { setResults([]); return; }
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const { results: r } = await appsApi.marketSearch(text);
        if (n === seq.current) { setResults(r); setSel(0); setOpen(true); }
      } catch { /* keep the last results */ }
      finally { if (n === seq.current) setBusy(false); }
    }, 220);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (r) => { if (!r || owned.has(r.symbol.toUpperCase())) return; onPick(r.symbol, r.name); setQ(''); setResults([]); setOpen(false); };

  return (
    <div className="tks">
      <Icon name="search" />
      <input className="field" value={q} placeholder={placeholder} onChange={e => setQ(e.target.value)}
        onFocus={() => results.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, results.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); pick(results[sel] || (q.trim() && { symbol: q.trim().toUpperCase(), name: '' })); }
          if (e.key === 'Escape') setOpen(false);
        }} aria-label="Search companies" />
      {busy && <span className="spin" />}
      {open && results.length > 0 && (
        <div className="tks-menu">{results.map((r, i) => {
          const got = owned.has(r.symbol.toUpperCase());
          return (
            <button key={r.symbol} className={`${i === sel ? 'on' : ''}${got ? ' got' : ''}`} onMouseDown={e => { e.preventDefault(); pick(r); }} disabled={got}>
              <b>{r.symbol}</b><span className="grow">{r.name}</span><span className="dim">{got ? 'Added' : `${r.exchange}${r.type !== 'EQUITY' ? ` · ${r.type.toLowerCase()}` : ''}`}</span>
            </button>);
        })}</div>
      )}
    </div>
  );
}
