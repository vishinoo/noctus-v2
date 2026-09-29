/**
 * An agent's brief: what it does, in plain words, with its files and facts
 * inline — "Every day at 5:00 am, read /[Email style guide.pdf] to learn how I
 * write, then email @[Supplier email] the order…".
 *
 * The app's own lists show as live #[List] chips with their row count: the
 * agent reads a list's current rows on every run, so nothing is copied into
 * it and a row added a minute ago is in its next run.
 *
 * Reading it: files and facts show as chips; hovering a fact shows what the
 * agent remembers (the supplier's actual address), and one that has no value
 * yet is amber and fillable in place. Editing it: "/" picks a file (or uploads
 * one), "@" picks or adds a fact. Saving sets the whole agent up from it on
 * the server (Backend/engine/agentBrief.js): when it runs, its instructions,
 * its memory, what it updates, and its workflow graph, which the node button
 * beside it opens.
 */
import React, { useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Icon } from '../lib/icons.jsx';
import { appsApi } from '../lib/appsApi.js';

const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Split a brief into text, file, fact and list pieces. */
function pieces(text) {
  const out = [];
  const re = /\/\[([^\]]+)\]|@\[([^\]]+)\]|#\[([^\]]+)\]/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    out.push(m[1] ? { t: 'file', v: m[1] } : m[2] ? { t: 'fact', v: m[2] } : { t: 'list', v: m[3] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

/** One of the app's lists, live: it shows how many rows the agent will see on its next run. */
function ListChip({ inst, label }) {
  const key = Object.keys(inst.collections || {}).find(k => flat(inst.collections[k].label) === flat(label) || flat(k) === flat(label));
  if (!key) return label;
  const rows = (inst.data?.[key] || []).length;
  return (
    <span className="bchip list" tabIndex={0}>
      <Icon name="list" size={11} />{inst.collections[key].label}<span className="cnt">{rows}</span>
      <span className="tip"><b>Live list</b>{rows ? `${rows} ${rows === 1 ? 'row' : 'rows'} now.` : 'Empty so far.'} It reads whatever is in {inst.collections[key].label} each time it runs, so anything you add is included next run.</span>
    </span>
  );
}

/** A fact chip: hover shows the value; a missing one is filled in place. */
function FactChip({ label, fact, onSet }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(fact?.value || '');
  const missing = !fact?.value;
  if (editing) {
    return (
      <form className="bchip fact edit" onSubmit={e => { e.preventDefault(); onSet(label, v.trim()); setEditing(false); }}>
        <span>@{label}</span>
        <input className="field" autoFocus value={v} onChange={e => setV(e.target.value)} onBlur={() => setEditing(false)} placeholder="Its value" aria-label={label} />
      </form>
    );
  }
  return (
    <button type="button" className={`bchip fact${missing ? ' need' : ''}`} onClick={() => { setV(fact?.value || ''); setEditing(true); }}>
      @{label}
      <span className="tip">{missing ? 'Not set yet. Click to fill it in.' : <><b>{label}</b>{fact.value}<em>Click to change</em></>}</span>
    </button>
  );
}

/** Where a "/", "@" or "#" being typed starts, and what's typed after it. */
function trigger(text, caret) {
  const m = text.slice(0, caret).match(/(^|\s)([/@#])([^\s/@#[\]]*)$/);
  return m ? { kind: m[2], query: m[3], start: caret - m[3].length - 1 } : null;
}

export default function AgentBrief({ inst, agent, onCompiled, onFacts, onOpenWorkflow, onOpenAdvanced, onAskIndy, onUploadRef }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(agent.brief || '');
  const [menu, setMenu] = useState(null);       // { kind, query, start }
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const taRef = useRef(null);
  const fileRef = useRef(null);
  const files = (inst.files || []).filter(f => f.hasText);
  const facts = agent.facts || [];
  const factOf = (label) => facts.find(f => flat(f.label) === flat(label));
  const fileOf = (name) => files.find(f => flat(f.name) === flat(name));

  const options = useMemo(() => {
    if (!menu) return [];
    const q = flat(menu.query);
    if (menu.kind === '/') {
      return [...files.filter(f => !q || flat(f.name).includes(q)).slice(0, 7).map(f => ({ label: f.name, insert: `/[${f.name}] `, icon: 'file' })),
        { label: 'Upload a file…', upload: true, icon: 'upload' }];
    }
    if (menu.kind === '#') {
      return Object.entries(inst.collections || {}).filter(([k, c]) => !q || flat(c.label).includes(q) || flat(k).includes(q)).slice(0, 8)
        .map(([k, c]) => ({ label: c.label, sub: `${(inst.data?.[k] || []).length} rows`, insert: `#[${c.label}] `, icon: 'list' }));
    }
    const known = facts.filter(f => !q || flat(f.label).includes(q)).slice(0, 7).map(f => ({ label: f.label, sub: f.value, insert: `@[${f.label}] `, icon: 'bulb' }));
    const fresh = menu.query && !facts.some(f => flat(f.label) === q) ? [{ label: `Remember “${menu.query.replace(/[-_]/g, ' ')}”`, insert: `@[${menu.query.replace(/[-_]/g, ' ')}] `, icon: 'plus' }] : [];
    // "@Stocks" means the app's live list, not a fact to remember: offer the list first.
    const lists = q ? Object.entries(inst.collections || {}).filter(([k, c]) => flat(c.label).startsWith(q) || flat(k).startsWith(q)).slice(0, 3)
      .map(([k, c]) => ({ label: `${c.label} (live list)`, sub: `${(inst.data?.[k] || []).length} rows`, insert: `#[${c.label}] `, icon: 'list' })) : [];
    return [...lists, ...known, ...(lists.length ? [] : fresh)];
  }, [menu, files, facts]);

  const insert = (o) => {
    if (o.upload) { setMenu(null); fileRef.current?.click(); return; }
    const before = text.slice(0, menu.start), after = text.slice(taRef.current?.selectionStart ?? menu.start);
    const next = before + o.insert + after;
    setText(next); setMenu(null);
    setTimeout(() => { const el = taRef.current; if (el) { el.focus(); const p = (before + o.insert).length; el.setSelectionRange(p, p); } }, 0);
  };

  async function save() {
    setBusy(true);
    try {
      const v = await appsApi.compileBrief(inst.instanceId, agent.key, { brief: text.trim() });
      onCompiled(v); setEditing(false);
      const c = v.compiled || {};
      toast.success(c.summary || 'Agent set up', { duration: 5000 });
      if (c.needs?.length) toast(`It still needs ${c.needs.join(', ')}. Click the amber chips to fill them in.`, { icon: '✏️', duration: 7000 });
      if (c.missingFiles?.length) toast(`Upload ${c.missingFiles.join(', ')} so it can read ${c.missingFiles.length === 1 ? 'it' : 'them'}.`, { icon: '📄', duration: 7000 });
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  // A fact filled in from its chip joins the agent's other unsaved edits.
  const setFact = (label, value) => onFacts(factOf(label) ? facts.map(f => flat(f.label) === flat(label) ? { ...f, value } : f) : [...facts, { label, value }]);

  const upload = <input ref={fileRef} type="file" hidden accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.json" onChange={async e => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    const name = await onUploadRef(f);
    if (name) setText(t => `${t.replace(/(^|\s)\/[^\s]*$/, '$1')}${/\s$|^$/.test(t) ? '' : ' '}/[${name}] `);
  }} />;

  if (!editing) {
    return (
      <div className="brief">
        <div className="brief-h">
          <span className="bl"><Icon name="spark" size={13} />What it does</span>
          {!agent.briefWritten && <span className="dim">written from its settings</span>}
          <span className="grow" />
          <button className="btn g sm" onClick={() => { setText(agent.brief || ''); setEditing(true); setTimeout(() => taRef.current?.focus(), 0); }}><Icon name="pen" />Edit</button>
          <button className="btn g sm" onClick={onAskIndy} title="Ask Indy to help write or change it"><Icon name="spark" />Ask Indy</button>
          <button className="btn g sm nodeb" onClick={onOpenWorkflow} title="Open the workflow in the node editor" aria-label="Open the node editor"><Icon name="flow" />Nodes</button>
          <button className="btn g sm" onClick={onOpenAdvanced} title="Every setting, one by one"><Icon name="cog" />Advanced</button>
        </div>
        <p className="brief-t">{pieces(agent.brief || '').map((p, i) => p.t === 'text' ? <React.Fragment key={i}>{p.v}</React.Fragment>
          : p.t === 'file' ? (fileOf(p.v)
            ? <span key={i} className="bchip file" title={`Read in full on every run${fileOf(p.v).chars ? ` · ${fileOf(p.v).chars.toLocaleString()} characters` : ''}`}><Icon name="file" size={11} />{p.v}</span>
            : <button key={i} type="button" className="bchip file need" onClick={() => fileRef.current?.click()} title="Not uploaded yet. Click to upload it."><Icon name="upload" size={11} />{p.v}</button>)
            : p.t === 'list' ? <ListChip key={i} inst={inst} label={p.v} />
            : <FactChip key={i} label={p.v} fact={factOf(p.v)} onSet={setFact} />)}</p>
        {upload}
      </div>
    );
  }
  return (
    <div className="brief editing">
      <div className="brief-h"><span className="bl"><Icon name="spark" size={13} />What it does</span><span className="dim">Type <kbd>#</kbd> for one of this app&rsquo;s lists, <kbd>/</kbd> to use a file, <kbd>@</kbd> for something it should remember</span></div>
      <div className="brief-in">
        <textarea ref={taRef} className="field" rows={5} value={text} disabled={busy}
          placeholder="e.g. Every day at 5:00 am, read /[Email style guide.pdf] to learn how I write, then email @[Supplier email] an order for everything below its reorder level, and mark the order Sent."
          onChange={e => { setText(e.target.value); setMenu(trigger(e.target.value, e.target.selectionStart)); setSel(0); }}
          onKeyDown={e => {
            // Escape closes the menu, then the edit, never the Settings sheet around it.
            if (e.key === 'Escape') { e.stopPropagation(); if (menu) setMenu(null); else if (!busy) setEditing(false); return; }
            if (menu && options.length) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => (s + 1) % options.length); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => (s - 1 + options.length) % options.length); return; }
              if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(options[sel]); return; }
            }
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
          }}
          onBlur={() => setTimeout(() => setMenu(null), 150)} />
        {menu && options.length > 0 && (
          <div className="bmenu">{options.map((o, i) => (
            <button type="button" key={o.label} className={i === sel ? 'on' : ''} onMouseDown={e => { e.preventDefault(); insert(o); }}>
              <Icon name={o.icon} size={13} /><span className="grow">{o.label}</span>{o.sub && <span className="dim">{o.sub}</span>}
            </button>))}</div>
        )}
      </div>
      <div className="brief-f">
        <span className="dim">{busy ? 'Setting up the agent: its schedule, memory, steps and workflow…' : 'Saving sets up the whole agent from this, and redraws its workflow.'}</span>
        <button className="btn g sm" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        <button className="btn acc sm" disabled={busy || !text.trim()} onClick={save}>{busy ? <><span className="spin" />Setting up…</> : 'Save & set up'}</button>
      </div>
      {upload}
    </div>
  );
}
