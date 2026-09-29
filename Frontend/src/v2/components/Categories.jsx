/**
 * One category's page (Backend/engine/categories.js), opened from Settings →
 * Categories: what's in it (each course, stock category, supplier), its files
 * (upload straight into it), and the app's commands run for it, so the agent
 * works on just that.
 */
import React, { useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { timeAgo } from '../lib/appsApi.js';
import { sameValue } from '../lib/fields.jsx';

const plain = (s) => String(s || '').replace(/_/g, ' ');

/** Rows of the app's data that belong to a category (mirrors the server's rule closely enough to show). */
function rowsIn(inst, basis, key) {
  const out = {};
  const inField = basis.kind === 'field' ? (inst.data?.[basis.collection] || []).filter(r => sameValue(r[basis.field], key)) : [];
  const names = inField.map(r => r[inst.collections[basis.collection].fields[0]]);
  for (const [k, rows] of Object.entries(inst.data || {})) {
    const list = (rows || []).filter(r => basis.kind === 'field'
      ? (k === basis.collection ? sameValue(r[basis.field], key) : Object.values(r).some(v => names.some(n => sameValue(v, n))))
      : Object.values(r).some(v => sameValue(v, key)));
    if (list.length) out[k] = list;
  }
  return out;
}

// A command whose argument names what the app is organised by (<course> in a courses app) takes the category directly.
function takesCategory(cmd, basis) {
  const a = String(cmd.args || '').toLowerCase();
  const words = [basis.label, basis.collection, basis.field].filter(Boolean).map(w => String(w).toLowerCase().replace(/_/g, ' ').replace(/s$/, ''));
  return words.some(w => w && a.includes(w));
}
const needsOther = (cmd) => /<[^>]+>/.test(String(cmd.args || ''));

export function CategoryPanel({ inst, cats, catKey, outputs, onClose, onOpenKey, run, upload, onOpenOutput }) {
  const cat = cats.items.find(c => c.key === catKey);
  const [asking, setAsking] = useState(null);   // a command waiting for its other argument
  const [arg, setArg] = useState('');
  const fileRef = useRef(null);
  const rows = useMemo(() => (cat ? rowsIn(inst, cats.basis, cat.key) : {}), [inst, cats, cat]);
  if (!cat) return null;
  const parent = cat.parent && cats.items.find(x => sameValue(x.key, cat.parent));
  const kids = cats.items.filter(x => x.parent && sameValue(x.parent, cat.key));
  const files = (inst.files || []).filter(f => sameValue(f.ref, cat.key));
  const results = outputs.filter(o => o.agentKey && o.status === 'done' && (sameValue(o.args, cat.key) || String(o.title).toLowerCase().includes(String(cat.label).toLowerCase()))).slice(0, 5);
  const cmds = (inst.commands || []).filter(c => c.agent && !c.hidden);
  const go = (c) => {
    if (takesCategory(c, cats.basis)) return run(`${c.name} ${cat.key}`, 'command', cat.key);
    if (needsOther(c)) { setAsking(c); setArg(''); return; }
    run(c.name, 'command', cat.key);
  };

  return (
    <>
      <div className="v2-scrim light" onClick={onClose} />
      <div className="v2-drawer catpanel" style={{ '--cat': cat.color }} role="dialog" aria-label={cat.label}>
        <div className="dh">
          <span className="catdot" />
          <div style={{ flex: 1, minWidth: 0 }}>
            {parent && <button className="crumb" onClick={() => onOpenKey(parent.key)}>{parent.label} ›</button>}
            <h3>{cat.label}</h3>
            <div className="m">{[cat.subtitle, plain(cats.basis.label)].filter(Boolean).join(' · ')}</div>
          </div>
          <button className="btn g icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="dbody">
          {cat.description && <p className="catdesc">{cat.description}</p>}
          {kids.length > 0 && <div className="chips" style={{ marginBottom: 14 }}>{kids.map(k => <button key={k.key} className="ichip tg" onClick={() => onOpenKey(k.key)}>{k.label}</button>)}</div>}

          <div className="csec">Do it for {cat.label}</div>
          <div className="acts-grid tight">{cmds.map(c => {
            const who = inst.agents.find(a => a.key === c.agent);
            return (
              <button key={c.name} className="actb" onClick={() => go(c)}>
                <span className="ai"><Icon name="play" /></span>
                <span className="grow"><span className="l">{c.description}</span><span className="w">{who?.name}</span></span>
              </button>);
          })}</div>
          {asking && (
            <form className="askarg" onSubmit={e => { e.preventDefault(); if (!arg.trim()) return; run(`${asking.name} ${arg.trim()}`, 'command', cat.key); setAsking(null); }}>
              <span>{asking.description} for {cat.label}:</span>
              <input className="field" autoFocus value={arg} onChange={e => setArg(e.target.value)} placeholder={String(asking.args).replace(/[<>[\]]/g, '')} />
              <button className="btn acc sm">Run</button>
              <button type="button" className="btn g sm" onClick={() => setAsking(null)}>Cancel</button>
            </form>
          )}

          <div className="csec">Files <small>{files.length}</small>
            <button className="btn g sm" style={{ marginLeft: 'auto' }} onClick={() => fileRef.current?.click()}><Icon name="upload" />Add to {cat.label}</button></div>
          <input ref={fileRef} type="file" multiple hidden onChange={e => { [...e.target.files].forEach(f => upload(f, null, { ref: cat.key })); e.target.value = ''; }} />
          <div className="catfiles">{files.length ? files.map(f => (
            <div className="li" key={f.id}><span className="oic"><Icon name="file" /></span>
              <div className="grow"><div className="t">{f.name}</div><div className="m">{f.uploadLabel} · {timeAgo(f.uploadedAt)}</div></div></div>
          )) : <div className="empty">Nothing filed under {cat.label} yet. Add files here and agents working on {cat.label} read them first.</div>}</div>

          {Object.entries(rows).map(([k, list]) => {
            const col = inst.collections[k];
            const show = col.fields.slice(0, 4);
            return (
              <React.Fragment key={k}>
                <div className="csec">{col.label} <small>{list.length}</small></div>
                <div className="catrows">{list.slice(0, 12).map((r, i) => (
                  <div className="cr" key={i}>{show.map((f, j) => <span key={f} className={j === 0 ? 'b' : ''}>{String(r[f] ?? '') || '—'}</span>)}</div>
                ))}</div>
              </React.Fragment>);
          })}

          {results.length > 0 && <>
            <div className="csec">Recent results</div>
            {results.map(o => (
              <div className="li clk" key={o.outputId} onClick={() => onOpenOutput(o.outputId)}><span className="oic"><Icon name="file" /></span>
                <div className="grow"><div className="t">{o.title}</div><div className="m">{o.summary || timeAgo(o.createdAt)}</div></div></div>
            ))}
          </>}
        </div>
      </div>
    </>
  );
}
