/**
 * An app, open: its own UI (layouts/), the command bar, uploads, outputs, and
 * Settings — the advanced view of every agent behind it, including its
 * workflow in the node editor.
 *
 * Agent runs are asynchronous on the server: a command returns a 'running'
 * output at once, and this page polls until it finishes, then opens the
 * result if the user started it here.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Icon, AppTile, outputIcon } from '../lib/icons.jsx';
import { appsApi, timeAgo } from '../lib/appsApi.js';
import { useV2, APP_EVENT } from '../lib/v2store.js';
import { Panel } from '../layouts/index.jsx';
import Dashboard from '../layouts/Dashboard.jsx';
import { CategoryPanel } from '../components/Categories.jsx';
import CommandForm, { needsInputs } from '../components/CommandForm.jsx';
import { OutputDrawer, PublishModal } from '../components/AppPieces.jsx';
import AppSettings from '../components/AppSettings.jsx';

// ── command bar ───────────────────────────────────────────────────────────────
/**
 * One box for everything: type "/" to pick a command (one that needs details
 * opens as a form with the right input for each), or just say what you need
 * in plain words and the app works out what to do.
 */
function CommandBar({ inst, commands, agents = [], onRun, prefillRef }) {
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [form, setForm] = useState(null);     // { cmd, initial }
  const inputRef = useRef(null);
  const find = (name) => commands.find(c => c.name.toLowerCase() === String(name || '').toLowerCase());

  // A command to start: straight away if it needs nothing, else its form.
  const start = (c, initial = '') => {
    setOpen(false);
    if (needsInputs(inst, c)) { setValue(''); setForm({ cmd: c, initial }); }
    else { setValue(''); setForm(null); onRun(c.name); }
  };
  useEffect(() => {
    prefillRef.current = (text) => {
      const [name, ...rest] = String(text || '').trim().split(/\s+/);
      const c = find(name);
      if (c) return start(c, rest.join(' '));
      setValue(text); setOpen(false); setTimeout(() => inputRef.current?.focus(), 0);
    };
  });
  // "/" anywhere on the page focuses the bar, like GitHub's search.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      e.preventDefault(); setForm(null); setValue('/'); setOpen(true); inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const v = value.trim().toLowerCase();
  const slash = v.startsWith('/');
  const list = useMemo(() => (!slash && v ? [] : v.includes(' ') ? [] : commands.filter(c => !v || c.name.startsWith(v.split(' ')[0]) || c.description.toLowerCase().includes(v.replace('/', '')))), [commands, v, slash]);

  return (
    <div className="cmdk">
      <form autoComplete="off" onSubmit={e => {
        e.preventDefault();
        const t = value.trim();
        if (!t) return;
        if (open && list[sel] && slash && !t.includes(' ')) return start(list[sel]);
        if (slash) {
          const [name, ...rest] = t.split(/\s+/);
          const c = find(name);
          // A command typed without its details opens its form rather than failing.
          if (c && !rest.length && needsInputs(inst, c)) return start(c);
        }
        onRun(t); setValue(''); setOpen(false);
      }}>
        <Icon name={slash ? 'slash' : 'spark'} />
        <input ref={inputRef} value={value} placeholder={`Tell ${inst.name} what you need, or type / for commands`}
          onChange={e => { setValue(e.target.value); setSel(0); setOpen(true); setForm(null); }}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={e => {
            if (!open || !list.length) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => (s + 1) % list.length); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => (s - 1 + list.length) % list.length); }
            if (e.key === 'Tab') { e.preventDefault(); start(list[sel]); }
            if (e.key === 'Escape') setOpen(false);
          }} />
        <kbd>/</kbd>
      </form>
      {open && !form && list.length > 0 && (
        <div className="cmd-menu">
          {list.map((c, i) => (
            <div key={c.name} className={`cmi${i === sel ? ' on' : ''}`} onMouseDown={e => { e.preventDefault(); start(c); }}>
              <span className="c">{c.name}</span><span className="d">{c.description}</span>
              <span className="who">{c.agent ? `→ ${agents.find(a => a.key === c.agent)?.name || c.agent}` : 'updates data'}</span>
            </div>
          ))}
        </div>
      )}
      {open && !form && v && !slash && (
        <div className="cmd-menu">
          <div className="cmi on" onMouseDown={e => { e.preventDefault(); onRun(value.trim()); setValue(''); setOpen(false); }}>
            <span className="c">Ask</span><span className="d">{value.trim()}</span><span className="who">↵</span>
          </div>
        </div>
      )}
      {form && <CommandForm key={form.cmd.name} inst={inst} cmd={form.cmd} initial={form.initial}
        agentName={form.cmd.agent ? agents.find(a => a.key === form.cmd.agent)?.name : null}
        onRun={(text) => { setForm(null); onRun(text); }} onClose={() => setForm(null)} />}
    </div>
  );
}

// ── uploads ───────────────────────────────────────────────────────────────────

/**
 * A Google Sheet behind a spreadsheet upload kind: paste its link once and
 * the collection follows the sheet (synced on open and every 15 minutes).
 */
function SheetLink({ inst, collection, onLink }) {
  const s = inst.sheets?.[collection];
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(s?.url || '');
  const [busy, setBusy] = useState(false);
  const go = async (u) => { setBusy(true); try { await onLink(collection, u); setOpen(false); } finally { setBusy(false); } };
  if (s?.url && !open) {
    return (
      <div className={`sheetl${s.error ? ' bad' : ''}`}>
        <Icon name="grid" /><span className="grow">{s.error ? s.error : `From Google Sheets · ${s.rows ?? 0} rows · ${s.syncedAt ? timeAgo(s.syncedAt) : 'not synced'}`}</span>
        <button className="btn g sm" disabled={busy} onClick={() => go(s.url)} title="Sync now">{busy ? <span className="spin" /> : <Icon name="refresh" />}</button>
        <button className="btn g sm" onClick={() => setOpen(true)}>Change</button>
      </div>
    );
  }
  if (!open) return <button className="sheetl add" onClick={() => setOpen(true)}><Icon name="grid" />Keep it synced from a Google Sheet</button>;
  return (
    <form className="sheetl form" onSubmit={e => { e.preventDefault(); if (url.trim()) go(url.trim()); }}>
      <input className="field" autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder="Paste the sheet's link (shared: anyone with the link)" />
      <button className="btn acc sm" disabled={!url.trim() || busy}>{busy ? 'Syncing…' : 'Link'}</button>
      {s?.url && <button type="button" className="btn g sm" onClick={() => go('')}>Unlink</button>}
      <button type="button" className="btn g sm" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}
function Uploads({ inst, targets = {}, onUpload, uploading, onPatchFile, onLinkSheet }) {
  const fileRef = useRef(null);
  const [kind, setKind] = useState(null);
  const [over, setOver] = useState(false);
  const [overCat, setOverCat] = useState(null);   // a category row a file is dragged over
  // The records a file in category `u` can belong to, grouped by collection.
  const recordsFor = (u) => (targets[u?.key] || (u?.linkTo ? [u.linkTo] : [])).map(k => {
    const col = inst.collections?.[k];
    return col && { key: k, label: col.label || k, ids: [...new Set((inst.data?.[k] || []).map(r => String(r[col.fields[0]] ?? '')).filter(Boolean))] };
  }).filter(g => g?.ids.length);
  const askFor = (u, groups) => groups.length === 1 ? `Which ${groups[0].label.toLowerCase().replace(/s$/, '')}?` : 'Belongs to…';
  const pick = (k) => {
    setKind(k);
    const u = inst.uploads.find(x => x.key === k);
    const all = [...new Set(inst.uploads.flatMap(x => x.exts || []))];
    fileRef.current.accept = (u ? u.exts : all).map(e => `.${e}`).join(',');
    fileRef.current.value = '';
    fileRef.current.click();
  };
  return (
    <Panel title="Upload" right={<small>{inst.uploads.length} kinds</small>}>
      <input ref={fileRef} type="file" multiple hidden onChange={e => { [...e.target.files].forEach(f => onUpload(f, kind)); }} />
      <div className={`drop${over ? ' over' : ''}`} onClick={() => pick(null)}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); [...e.dataTransfer.files].forEach(f => onUpload(f, null)); }}>
        <b>Drop files here</b> and Noctus sorts them,<br />or drop onto a category below.
      </div>
      <div className="pb">
        {inst.uploads.map(u => (
          <div className={`utype${overCat === u.key ? ' over' : ''}`} key={u.key}
            onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOverCat(u.key); }} onDragLeave={() => setOverCat(null)}
            onDrop={e => { e.preventDefault(); e.stopPropagation(); setOverCat(null); [...e.dataTransfer.files].forEach(f => onUpload(f, u.key)); }}>
            <div className="grow"><div className="ul">{u.label}</div>
              <div className="x">{u.to && u.to !== 'Knowledge' ? u.to : 'Agents read these'}{u.linkTo ? ` · each one filed under its ${String(inst.collections?.[u.linkTo]?.label || u.linkTo).toLowerCase().replace(/s$/, '')}` : ''}</div>
              <div className="exts">{(u.exts || []).map(e => <span key={e}>{e.toUpperCase()}</span>)}</div></div>
            <button className="btn g sm" onClick={() => pick(u.key)} title={`Upload ${u.label}`}><Icon name="upload" /></button>
            {u.importTo && inst.collections?.[u.importTo] && <SheetLink inst={inst} collection={u.importTo} onLink={onLinkSheet} />}
          </div>
        ))}
        {uploading.map(f => (
          <div className="urow" key={f.key}><div className="top"><span className="nm">{f.name}</span><span className="st">{f.error ? 'Failed' : 'Uploading…'}</span></div>
            {f.error ? <div className="note" style={{ color: '#ef6a6a' }}>{f.error}</div> : <div className="bar"><i style={{ width: '70%' }} /></div>}</div>
        ))}
        {(inst.files || []).slice(0, 5).map(f => (
          <div className="urow" key={f.id}>
            <div className="top"><span className="nm">{f.name}</span><span className={`st${f.hasText || f.imported ? ' ok' : ''}`}>{f.hasText || f.imported ? '✓ Read' : 'Stored'}</span></div>
            <div className="ucat">
              <select className="field catsel" value={f.uploadKey} onChange={e => onPatchFile(f.id, { uploadKey: e.target.value })} aria-label={`Category for ${f.name}`}>
                {inst.uploads.map(u => <option key={u.key} value={u.key}>{u.label}</option>)}
              </select>
              {(() => {
                const u = inst.uploads.find(x => x.key === f.uploadKey);
                const groups = recordsFor(u);
                if (!groups.length) return null;
                const opts = (g) => g.ids.map(r => <option key={`${g.key}:${r}`} value={r}>{r}</option>);
                return (
                  <select className={`field catsel${f.ref ? ' set' : u?.linkTo ? ' unset' : ''}`} value={f.ref || ''} onChange={e => onPatchFile(f.id, { ref: e.target.value || null })} aria-label={`Which one ${f.name} belongs to`}>
                    <option value="">{u?.linkTo ? askFor(u, groups) : 'Not about one record'}</option>
                    {groups.length === 1 ? opts(groups[0]) : groups.map(g => <optgroup key={g.key} label={g.label}>{opts(g)}</optgroup>)}
                  </select>
                );
              })()}
            </div>
            {f.note && <div className="note">{f.note}</div>}
          </div>
        ))}
      </div>
    </Panel>
  );
}

// ── the side panel ────────────────────────────────────────────────────────────
/**
 * Uploads and results beside the dashboard, always the same panel: drag its
 * edge to make it wider or narrower. Dragged almost shut (or double-clicked)
 * it folds to a slim edge that still takes dropped files; the width is
 * remembered.
 */
const RAIL_MIN = 240, RAIL_SLIM = 14, RAIL_DEFAULT = 330;
function Rail({ width, onResize, outputs, fresh, onUpload, children }) {
  const [over, setOver] = useState(false);
  const [dragging, setDragging] = useState(false);
  const slim = width <= RAIL_SLIM;
  const lastOpen = useRef(slim ? RAIL_DEFAULT : width);
  if (!slim) lastOpen.current = width;
  const max = () => Math.min(720, Math.round(window.innerWidth * 0.5));
  const startDrag = (e) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = slim ? 0 : width;
    setDragging(true);
    const move = (ev) => {
      const w = w0 + (x0 - ev.clientX);
      onResize(w < RAIL_MIN * 0.6 ? RAIL_SLIM : Math.max(RAIL_MIN, Math.min(max(), w)), false);
    };
    const up = () => { setDragging(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); onResize(null, true); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const toggle = () => onResize(slim ? lastOpen.current || RAIL_DEFAULT : RAIL_SLIM, true);
  const busy = outputs.some(o => o.status === 'running');
  return (
    <aside className={`arail${slim ? ' slim' : ''}${over ? ' over' : ''}${dragging ? ' dragging' : ''}`} aria-label="Uploads and results"
      onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
      onDrop={e => { if (!slim) return; e.preventDefault(); setOver(false); [...e.dataTransfer.files].forEach(f => onUpload(f, null)); }}>
      <div className="rgrip" role="separator" aria-orientation="vertical" aria-label="Resize the panel" tabIndex={0}
        title={slim ? 'Drag or double-click to open' : 'Drag to resize · double-click to fold away'}
        onPointerDown={startDrag} onDoubleClick={toggle}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') onResize(Math.min(max(), (slim ? RAIL_MIN : width) + 40), true);
          if (e.key === 'ArrowRight') onResize(width - 40 < RAIL_MIN ? RAIL_SLIM : width - 40, true);
          if (e.key === 'Enter') toggle();
        }}>
        <i />{slim && (busy || fresh.size > 0) && <b className={busy ? 'spin' : 'dot'} />}
      </div>
      {!slim && <div className="rbody">{children}</div>}
    </aside>
  );
}

// ── outputs ───────────────────────────────────────────────────────────────────
function Outputs({ outputs, onOpen, fresh }) {
  return (
    <Panel title="Outputs" right={<small>{outputs.filter(o => o.status === 'done').length}</small>}>
      <div className="pb">
        {outputs.length ? outputs.slice(0, 40).map(o => (
          <div key={o.outputId} className={`orow${o.status === 'failed' ? ' failed' : ''}${fresh.has(o.outputId) ? ' new' : ''}`} onClick={() => onOpen(o.outputId)}>
            {o.status === 'running' ? <span className="spin" /> : <span className="oic"><Icon name={o.status === 'failed' ? 'alert' : outputIcon(o.type)} /></span>}
            <div className="grow">
              <div className="t">{o.status === 'running' ? <>Running <span className="mono">{o.command ? `${o.command} ${o.args || ''}` : o.agentName}</span>…</> : o.title}</div>
              <div className="m">{o.status === 'running' ? o.agentName : `${o.status === 'failed' ? 'Failed' : o.status === 'waiting' ? 'Waiting for approval' : o.type} · ${timeAgo(o.createdAt)}${o.dataNote ? ` · ${o.dataNote}` : ''}`}</div>
              {o.status === 'done' && o.summary && <div className="s">{o.summary}</div>}
            </div>
          </div>
        )) : <div className="empty">Nothing yet. Run a command, or upload a file.</div>}
      </div>
    </Panel>
  );
}

// ── the page ──────────────────────────────────────────────────────────────────
export default function AppPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { setCurrent, refreshMyApps } = useV2();
  const [view, setView] = useState(null);       // { instance, integrations, outputs }
  const [error, setError] = useState(null);
  const [mode, setMode] = useState('ui');        // ui | settings
  const [sec, setSec] = useState('agents');
  const [drawer, setDrawer] = useState(null);    // outputId
  const [publishing, setPublishing] = useState(false);
  const [uploading, setUploading] = useState([]);
  const [fresh, setFresh] = useState(new Set());
  // The side panel's width (dragged by its edge); remembered between visits.
  const [railW, setRailW] = useState(() => { try { const n = Number(localStorage.getItem('noctus.railW')); return n > 0 ? n : 330; } catch { return 330; } });
  const railRef = useRef(railW); railRef.current = railW;
  const resizeRail = useCallback((w, done) => {
    if (w !== null) setRailW(w);
    if (done) { try { localStorage.setItem('noctus.railW', String(w ?? railRef.current)); } catch { /* private mode */ } }
  }, []);
  const [focusAgent, setFocusAgent] = useState(null);  // agent to open in Settings
  // Settings reports unsaved agent edits here; closing with any asks Save or Discard.
  const settingsGuard = useRef(null);
  const [askClose, setAskClose] = useState(false);
  const [catOpen, setCatOpen] = useState(null);        // a category's page
  const [params, setParams] = useSearchParams();
  const watch = useRef(new Set());               // outputs started from this page
  const prefillRef = useRef(null);
  const seenNotes = useRef(new Set());

  const inst = view?.instance;
  const outputs = view?.outputs || [];

  const load = useCallback(async () => {
    try {
      const v = await appsApi.get(id);
      v.outputs.forEach(o => o.dataNote && seenNotes.current.add(o.outputId));
      setView(v); setError(null);
      // Linked Google Sheets pull fresh rows on open (if they're more than a few minutes old).
      if (Object.keys(v.instance.sheets || {}).length) {
        appsApi.syncSheets(id, true).then(r => { if (r.changed && r.instance) setView(cur => cur && cur.instance.instanceId === id ? r : cur); }).catch(() => {});
      }
      // Apps that track tickers get fresh prices on open (quietly, in the background).
      if (Object.values(v.instance.collections || {}).some(c => c.fields?.some(f => /^(ticker|symbol|stock)$/i.test(f)))) {
        appsApi.marketRefresh(id).then(r => { if (r.changed) setView(cur => cur && cur.instance.instanceId === id ? { ...cur, instance: r.instance } : cur); }).catch(() => {});
      }
    }
    catch (e) { setError(e.message); }
  }, [id]);

  useEffect(() => { setView(null); setMode('ui'); setAskClose(false); setDrawer(null); load(); }, [load]);
  // ?settings=1 (from the sidebar's menu) opens Settings once the app has
  // loaded — held in a ref so the load reset above can't undo it.
  const wantSettings = useRef(null);
  useEffect(() => {
    if (!params.get('settings')) return;
    wantSettings.current = params.get('settings') === '1' ? 'agents' : params.get('settings');
    params.delete('settings'); setParams(params, { replace: true });
  }, [params, setParams]);
  useEffect(() => {
    if (!inst || !wantSettings.current) return;
    setMode('settings'); setSec(wantSettings.current); wantSettings.current = null;
  }, [inst]);
  // Indy knows where you are: the app, the screen, the agent or output open.
  const openAgentName = focusAgent && inst?.agents.find(a => a.key === focusAgent)?.name;
  useEffect(() => {
    if (inst) setCurrent({ instanceId: inst.instanceId, name: inst.name, where: mode === 'settings' ? sec : 'dashboard', agent: mode === 'settings' && sec === 'agents' ? openAgentName : null, outputId: drawer });
  }, [inst?.instanceId, inst?.name, mode, sec, drawer, openAgentName, setCurrent]);
  useEffect(() => () => setCurrent(null), [setCurrent]);
  // Every way out of Settings comes through here: the X, the scrim, Escape,
  // the gear, "Back to app", running an agent.
  const closeSettings = useCallback(() => {
    if (settingsGuard.current?.dirty) setAskClose(true);
    else setMode('ui');
  }, []);
  async function saveAndClose() {
    if (await settingsGuard.current?.save()) { setAskClose(false); setMode('ui'); }
  }
  function discardAndClose() { settingsGuard.current?.discard(); setAskClose(false); setMode('ui'); }
  // Escape closes Settings (unless the workflow editor is open on top); with
  // the save prompt up, it goes back to editing.
  useEffect(() => {
    if (mode !== 'settings') return;
    const onKey = (e) => {
      if (e.key !== 'Escape' || document.querySelector('.v2-editor') || document.querySelector('.v2-drawer')) return;
      if (askClose) setAskClose(false); else closeSettings();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, askClose, closeSettings]);

  // Poll while anything is running; open results the user started here.
  const running = outputs.some(o => o.status === 'running');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        const { outputs: next } = await appsApi.outputs(id);
        setView(v => v && ({ ...v, outputs: next }));
        const finished = next.filter(o => watch.current.has(o.outputId) && o.status !== 'running');
        // A run that wrote rows changed the dashboard's data: fetch it again.
        if (next.some(o => o.dataNote && !seenNotes.current.has(o.outputId))) {
          next.forEach(o => o.dataNote && seenNotes.current.add(o.outputId));
          appsApi.get(id).then(v => setView(v)).catch(() => {});
        }
        if (finished.length) {
          finished.forEach(o => watch.current.delete(o.outputId));
          setFresh(new Set(finished.map(o => o.outputId)));
          setDrawer(finished[0].outputId);
          if (finished[0].status === 'failed') toast.error(finished[0].error || 'The run failed.');
        }
      } catch { /* next tick */ }
    }, 2000);
    return () => clearInterval(t);
  }, [running, id]);

  // `scope`: a category the command was run for (from its page); the agent works on just that.
  const run = useCallback(async (text, source = 'command', scope = null) => {
    const t = String(text || '');
    // A command that still needs its details opens its form in the bar.
    if (t.endsWith(' ') || t.trim() === '') { if (mode !== 'ui') closeSettings(); prefillRef.current?.(t); return; }
    if (mode !== 'ui') closeSettings();
    try {
      // Plain words go to the app, which works out what to do (set a goal, log it, hand it to an agent).
      const { output, note, instance } = t.trim().startsWith('/')
        ? await appsApi.command(id, t.trim(), source, scope)
        : await appsApi.ask(id, t.trim());
      if (!output) {
        setView(v => ({ ...v, instance: { ...instance, dashboard: instance.dashboard?.length ? instance.dashboard : v.instance.dashboard } }));
        if (note) toast.success(note);
        return;
      }
      if (note && output.status === 'running') toast.success(note);
      // Never let a partial instance blank the dashboard: keep the layout we have.
      setView(v => ({ ...v, instance: { ...instance, dashboard: instance.dashboard?.length ? instance.dashboard : v.instance.dashboard }, outputs: [output, ...v.outputs.filter(o => o.outputId !== output.outputId)] }));
      if (output.status === 'running') watch.current.add(output.outputId);
      else { if (note) toast.success(note); setFresh(new Set([output.outputId])); }
    } catch (e) {
      toast.error(e.message);
      if (e.requiresPayment) navigate('/profile?tab=billing');
    }
  }, [id, mode, navigate, closeSettings]);

  // Indy acts inside the open app through these events.
  useEffect(() => {
    const onAct = (e) => {
      const a = e.detail || {};
      if (a.type === 'run_command') run(a.command, 'indy');
      if (a.type === 'view' && a.view?.instance?.instanceId === id) { setView(a.view); if (!a.keepMode) closeSettings(); }
      if (a.type === 'open') {
        if (a.target === 'output' && a.outputId) { closeSettings(); setDrawer(a.outputId); }
        else if (a.target === 'outputs') { closeSettings(); if (outputs[0]) setDrawer(outputs[0].outputId); }
        else { setMode('settings'); setSec(['files', 'integrations', 'commands', 'sharing'].includes(a.target) ? a.target : 'agents'); if (a.agent) setFocusAgent(a.agent); }
      }
    };
    window.addEventListener(APP_EVENT, onAct);
    return () => window.removeEventListener(APP_EVENT, onAct);
  }, [run, outputs, id, closeSettings]);

  async function upload(file, uploadKey, extra = {}) {
    const key = `${file.name}-${Date.now()}-${Math.random()}`;
    setUploading(u => [...u, { key, name: file.name }]);
    try {
      const res = await appsApi.upload(id, file, uploadKey, extra);
      setView(v => ({ ...v, instance: res.instance, integrations: res.integrations, outputs: res.outputs, linkTargets: res.linkTargets, categories: res.categories }));
      setUploading(u => u.filter(x => x.key !== key));
      res.runs?.forEach(r => watch.current.add(r.outputId));
      toast.success(res.file.imported ? `${file.name}: ${res.file.note}` : `${file.name} → ${res.file.uploadLabel}${res.runs?.length ? ` · ${res.runs.map(r => r.agentName).join(', ')} is on it` : ''}`);
    } catch (e) {
      setUploading(u => u.map(x => x.key === key ? { ...x, error: e.message } : x));
      setTimeout(() => setUploading(u => u.filter(x => x.key !== key)), 6000);
    }
  }

  async function setRows(collection, rows) {
    const prev = view;
    setView(v => ({ ...v, instance: { ...v.instance, data: { ...v.instance.data, [collection]: rows } } }));
    try { setView(await appsApi.setRows(id, collection, rows)); }
    catch (e) { setView(prev); toast.error(e.message); }
  }

  async function saveDashboard(widgets) {
    const prev = view;
    setView(v => ({ ...v, instance: { ...v.instance, dashboard: widgets } }));
    try { setView(await appsApi.saveDashboard(id, widgets)); }
    catch (e) { setView(prev); toast.error(e.message); }
  }

  const patchFile = useCallback(async (fileId, patch) => {
    try {
      const v = await appsApi.patchFile(id, fileId, patch);
      setView(v);
      toast.success(patch.uploadKey ? `Moved to ${v.instance.uploads.find(u => u.key === patch.uploadKey)?.label}` : patch.ref ? `Linked to ${patch.ref}` : 'Updated');
    } catch (e) { toast.error(e.message); }
  }, [id]);
  const linkSheet = useCallback(async (collection, url) => {
    try {
      const v = await appsApi.linkSheet(id, collection, url);
      setView(v);
      if (!url) toast.success('Unlinked');
      else if (v.sheet?.error) toast.error(v.sheet.error);
      else toast.success(`Synced ${v.sheet?.rows ?? 0} rows from Google Sheets`);
    } catch (e) { toast.error(e.message); }
  }, [id]);
  const moveFile = useCallback((fileId, uploadKey) => patchFile(fileId, { uploadKey }), [patchFile]);

  async function clearSample() {
    try { setView(await appsApi.clearSample(id)); toast.success('Sample data cleared. It’s all yours now.'); }
    catch (e) { toast.error(e.message); }
  }

  if (error) return <div className="page"><div className="empty">{error}</div></div>;
  if (!inst) return <div className="page"><div className="empty">Loading…</div></div>;
  const agentsOn = inst.agents.filter(a => a.enabled !== false).length;

  return (
    <div className="app-root" style={{ '--app-accent': inst.tint || '#5b8aff' }}>
      <div className="abar">
        <AppTile app={inst} size="md" />
        <div><div className="nm">{inst.name}</div><div className="sub">{inst.published ? 'Published' : 'Private'} · {agentsOn} agent{agentsOn === 1 ? '' : 's'} on</div></div>
        {/* Typed add/remove for tickers is replaced by the search box; Indy can still use them. */}
        <CommandBar inst={inst} commands={inst.commands.filter(c => !c.hidden && !(c.effect && Object.entries(inst.collections || {}).some(([k, col]) => k === c.effect.collection && col.fields?.some(f => /^(ticker|symbol)$/i.test(f)))))} agents={inst.agents} onRun={(t) => run(t)} prefillRef={prefillRef} />
        <div style={{ display: 'flex', gap: 6 }}>
          <button className={`btn ${mode === 'settings' ? 'w' : 'g'} icon`} onClick={() => mode === 'settings' ? closeSettings() : setMode('settings')} title="Settings" aria-label="Settings"><Icon name="cog" /></button>
          <button className="btn w" onClick={() => setPublishing(true)}>{inst.published ? 'Published' : 'Publish'}</button>
        </div>
      </div>

      {mode === 'settings' && (
        <div className="v2-sheet-w" onMouseDown={e => { if (e.target === e.currentTarget) closeSettings(); }}>
          <div className="v2-sheet" role="dialog" aria-label={`${inst.name} settings`}>
            <div className="sh-h">
              <AppTile app={inst} />
              <div className="grow"><b>{inst.name}</b><span>Settings</span></div>
              <button className="btn g icon" onClick={closeSettings} aria-label="Close settings"><Icon name="x" /></button>
            </div>
            <AppSettings view={view} setView={setView} sec={sec} setSec={setSec} onBack={closeSettings} guardRef={settingsGuard} focusAgent={focusAgent} onFocusAgent={setFocusAgent} onOpenCategory={setCatOpen}
              onPublish={() => setPublishing(true)} onRunAgent={(o) => { watch.current.add(o.outputId); closeSettings(); }}
              onDeleted={async () => { await refreshMyApps(); navigate('/apps'); }} />
          </div>
        </div>
      )}
      {(
        <div className="abody" style={{ '--rail': `${railW}px` }}>
          <div className="acol">
            {inst.sampleData && (
              <div className="banner"><Icon name="alert" size={16} /><span className="grow">This is <b>sample data</b> so you can see how {inst.name} works. Clear it when you&rsquo;re ready to add your own.</span>
                <button className="btn g sm" onClick={clearSample}>Clear sample data</button></div>
            )}
            <Dashboard inst={inst} outputs={outputs} run={run} setRows={setRows}
              onChange={saveDashboard} onOpen={setDrawer} onMoveFile={moveFile} />
          </div>
          <Rail width={railW} onResize={resizeRail} outputs={outputs} fresh={fresh} onUpload={upload}>
            <Uploads inst={inst} targets={view.linkTargets} onUpload={upload} uploading={uploading} onPatchFile={patchFile} onLinkSheet={linkSheet} />
            <Outputs outputs={outputs} onOpen={setDrawer} fresh={fresh} />
          </Rail>
        </div>
      )}

      {catOpen && !drawer && view.categories && <CategoryPanel inst={inst} cats={view.categories} catKey={catOpen} outputs={outputs}
        onClose={() => setCatOpen(null)} onOpenKey={setCatOpen} upload={upload} onOpenOutput={setDrawer}
        run={(t, s, scope) => { run(t, s, scope); }} />}
      {drawer && <OutputDrawer instanceId={id} outputId={drawer} outputs={outputs} inst={inst}
        onClose={() => setDrawer(null)} onRerun={(o) => { setDrawer(null); run(o.command ? `${o.command} ${o.args || ''}`.trim() : ''); }}
        onDeleted={(oid) => { setDrawer(null); setView(v => ({ ...v, outputs: v.outputs.filter(o => o.outputId !== oid) })); }}
        onRevised={(o) => { watch.current.add(o.outputId); setView(v => ({ ...v, outputs: [o, ...v.outputs] })); setDrawer(o.outputId); }} />}
      {askClose && mode === 'settings' && (
        <div className="v2-modal-w" onClick={e => { if (e.target === e.currentTarget) setAskClose(false); }}>
          <div className="v2-modal" role="alertdialog" aria-label="Unsaved changes">
            <h3>Save your changes?</h3>
            {(() => {
              const n = settingsGuard.current?.names || [];
              const list = n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
              return <p>You changed {list || 'some settings'} and haven&rsquo;t saved. Discarding puts {n.length === 1 ? 'it' : 'them'} back the way {n.length === 1 ? 'it was' : 'they were'}.</p>;
            })()}
            <div className="acts">
              <button className="btn g" onClick={() => setAskClose(false)}>Keep editing</button>
              <span style={{ flex: 1 }} />
              <button className="btn danger" onClick={discardAndClose}>Discard</button>
              <button className="btn w" onClick={saveAndClose} autoFocus>Save</button>
            </div>
          </div>
        </div>
      )}
      {publishing && <PublishModal inst={inst} onClose={() => setPublishing(false)}
        onDone={async () => { setPublishing(false); await load(); await refreshMyApps(); }} />}
    </div>
  );
}
