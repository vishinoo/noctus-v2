/**
 * An app's Settings: the advanced view of the agents behind it.
 *
 * Agents — everything about each agent: name, model, what starts it, which
 *          upload categories it reads, which dashboard data it fills, its
 *          tools, schedule, where results go, instructions, and the workflow
 *          itself in the node editor. Agents can be added and deleted.
 * Integrations — which integrations the app uses (add / remove), with real
 *          connection state; Connect goes to the Integrations page.
 * Uploads & files — the upload categories (edit, add, remove) and every
 *          file, which can be moved to another category.
 * Commands, Sharing (rename, publish, delete).
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Icon } from '../lib/icons.jsx';
import { appsApi, timeAgo } from '../lib/appsApi.js';
import NodeEditor from '../../components/NodeEditor.jsx';
import ErrorBoundary from '../../components/ErrorBoundary.jsx';
import AgentBrief from './AgentBrief.jsx';
import { useV2 } from '../lib/v2store.js';

export const MODELS = [
  ['auto', 'Auto (fastest available)'],
  ['claude-opus-5-5', 'Claude Opus 5.5'],
  ['claude-sonnet-5', 'Claude Sonnet 5'],
  ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'],
];
const PRESETS = [
  ['0 8 * * 1-5', 'Weekdays 8:00 am'], ['0 8 * * *', 'Every day 8:00 am'], ['0 7 * * 1', 'Mondays 7:00 am'],
  ['0 17 * * 5', 'Fridays 5:00 pm'], ['0 18 * * 0', 'Sundays 6:00 pm'], ['0 9 1-7 * 1', 'First Monday, 9:00 am'],
];
const modelName = (m) => (MODELS.find(x => x[0] === m) || MODELS[0])[1];

function Chip({ on, onClick, children, title }) {
  return <button type="button" className={`ichip tg${on ? ' on' : ''}`} onClick={onClick} title={title}>{on && <Icon name="check" size={11} />}{children}</button>;
}
const toggleIn = (list, k) => (list.includes(k) ? list.filter(x => x !== k) : [...list, k]);

const OPS = [['<=', 'is at or below'], ['<', 'is below'], ['>=', 'is at or above'], ['>', 'is above'], ['==', 'is'], ['!=', 'is not']];
const ICON_FOR = { quiz: 'quiz', flashcards: 'clip', chart: 'chart', events: 'cal', checklist: 'checksq', email: 'mail', slack: 'share', interview: 'bulb' };
const plain = (f) => String(f || '').replace(/_/g, ' ');
const joinWords = (list) => list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** "When data changes" condition: list ▾ field ▾ is at or below ▾ [field ▾ | value]. */
function WatchEditor({ inst, when, onSave }) {
  const cols = Object.entries(inst.collections || {});
  const [w, setW] = useState(() => when?.collection ? { ...when } : { collection: cols[0]?.[0], field: inst.collections[cols[0]?.[0]]?.fields.find(f => inst.collections[cols[0][0]].types?.[f] === 'number') || inst.collections[cols[0]?.[0]]?.fields[0], op: '<=', value: '' });
  const fields = inst.collections?.[w.collection]?.fields || [];
  const set = (patch) => setW(x => ({ ...x, ...patch }));
  const complete = w.collection && w.field && w.op && (w.otherField || String(w.value ?? '').trim() !== '');
  const changed = JSON.stringify(w) !== JSON.stringify(when || {});
  return (
    <div className="watch">
      <span>When a row in</span>
      <select className="field" value={w.collection} onChange={e => set({ collection: e.target.value, field: inst.collections[e.target.value].fields[0], otherField: undefined })}>
        {cols.map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
      </select>
      <span>has</span>
      <select className="field" value={w.field} onChange={e => set({ field: e.target.value })}>{fields.map(f => <option key={f} value={f}>{plain(f)}</option>)}</select>
      <select className="field" value={w.op} onChange={e => set({ op: e.target.value })}>{OPS.map(([o, l]) => <option key={o} value={o}>{l}</option>)}</select>
      <select className="field" value={w.otherField ? `f:${w.otherField}` : 'v'} onChange={e => set(e.target.value === 'v' ? { otherField: undefined } : { otherField: e.target.value.slice(2), value: undefined })}>
        <option value="v">a value…</option>
        {fields.filter(f => f !== w.field).map(f => <option key={f} value={`f:${f}`}>its {plain(f)}</option>)}
      </select>
      {!w.otherField && <input className="field" style={{ width: 110 }} value={w.value ?? ''} onChange={e => set({ value: e.target.value })} placeholder="e.g. 5 or Overdue" />}
      {changed && <button className="btn w sm" disabled={!complete} onClick={() => onSave(w)}>Save</button>}
    </div>
  );
}

/** What an agent remembers: facts it always gets right (label → value). Edits join the agent's draft. */
function MemoryFacts({ agent, onChange }) {
  const rows = agent.facts || [];
  const set = (i, patch) => onChange({ facts: rows.map((r, j) => j === i ? { ...r, ...patch } : r) });
  return (
    <div className="facts">
      {rows.map((f, i) => (
        <div className={`fact-r${f.value ? '' : ' need'}`} key={i}>
          <input className="field" value={f.label} maxLength={60} onChange={e => set(i, { label: e.target.value })} aria-label="What it is" placeholder="e.g. Supplier email" />
          <input className="field" value={f.value || ''} maxLength={500} onChange={e => set(i, { value: e.target.value })} aria-label={`${f.label} value`} placeholder="Not set yet" />
          {f.learned ? <span className="tag h2" title="The agent learned this while working">learned</span> : <span />}
          <button className="btn g sm" onClick={() => onChange({ facts: rows.filter((_, j) => j !== i) })} aria-label={`Forget ${f.label}`}><Icon name="x" /></button>
        </div>
      ))}
      {!rows.length && <div className="dim hint" style={{ marginTop: 0 }}>Nothing yet. Add what it must always get right: an email address, a name, a cut-off time. Agents also save facts they learn.</div>}
      <button className="btn g sm" style={{ marginTop: 8 }} disabled={rows.length >= 12} onClick={() => onChange({ facts: [...rows, { label: '', value: '' }] })}><Icon name="plus" />Add a fact</button>
    </div>
  );
}

/**
 * The classic prompt when closing something with unsaved changes:
 * Keep editing · Discard · Save.
 */
export function SaveOrDiscard({ what, onKeep, onDiscard, onSave, saving }) {
  return (
    <div className="v2-modal-w" style={{ zIndex: 90 }} onMouseDown={e => { if (e.target === e.currentTarget) onKeep(); }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onKeep(); } }}>
      <div className="v2-modal" role="alertdialog" aria-label="Unsaved changes">
        <h3>Save your changes?</h3>
        <p>You changed {what} and haven&rsquo;t saved. Discarding puts it back the way it was.</p>
        <div className="acts">
          <button className="btn g" onClick={onKeep}>Keep editing</button>
          <span style={{ flex: 1 }} />
          <button className="btn danger" onClick={onDiscard} disabled={saving}>Discard</button>
          <button className="btn w" onClick={onSave} disabled={saving} autoFocus>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Every setting of one agent, one by one, in a pop-up (the brief and the node
 * editor cover the rest). Changes join the agent's draft; closing with
 * changes made here asks to save or discard them.
 */
function AgentAdvanced({ agent, draft, onRestore, onSave, onClose, children }) {
  const opened = useRef(draft);          // the agent's unsaved edits when the pop-up opened
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft || null) !== JSON.stringify(opened.current || null);
  const tryClose = () => (dirty ? setAsking(true) : onClose());
  const save = async () => { setSaving(true); const ok = await onSave(); setSaving(false); if (ok !== false) onClose(); };
  const discard = () => { onRestore(opened.current); onClose(); };
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !asking) { e.stopPropagation(); tryClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="v2-modal-w" style={{ zIndex: 70 }} onMouseDown={e => { if (e.target === e.currentTarget) tryClose(); }}>
      <div className="v2-modal advm" role="dialog" aria-label={`${agent.name}: advanced settings`}>
        <div className="advm-h">
          <div className="grow"><h3>{agent.name}</h3><p>Every setting, one by one. The brief sets these for you; change any of them here.</p></div>
          <button className="btn g icon" onClick={tryClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="advm-b ab simple">{children}</div>
        <div className="advm-f">
          <span className="dim">{dirty ? 'Unsaved changes' : 'No changes yet'}</span>
          <span style={{ flex: 1 }} />
          <button className="btn g" onClick={dirty ? discard : onClose}>{dirty ? 'Discard' : 'Close'}</button>
          <button className="btn w" onClick={save} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      {asking && <SaveOrDiscard what={`${agent.name}’s settings`} saving={saving} onKeep={() => setAsking(false)} onDiscard={discard} onSave={save} />}
    </div>
  );
}

function AgentCard({ inst, view, integrations, agent, edited, open, onToggleOpen, onChange, onRun, onEditWorkflow, onDelete, onUploadMemory, onUploadRef, onCompiled, draft, onRestore, onSave }) {
  // `agent` already carries this agent's unsaved edits; onChange adds to them.
  const [confirm, setConfirm] = useState(false);
  const [newWatch, setNewWatch] = useState(false);   // a data automation being set up, before it's saved
  const [advOpen, setAdvOpen] = useState(false);     // the Advanced pop-up
  const cmds = inst.commands.filter(c => c.agent === agent.key).map(c => c.name);
  const reads = agent.reads || [];
  const writes = agent.writes || [];
  const tools = agent.tools || [];
  const toolChoices = [...new Set([...(view.tools || ['Web search', 'Uploads']), ...tools])];
  const formats = agent.formats || [];
  const memory = (agent.memory || []).map(id => (inst.files || []).find(f => f.id === id)).filter(Boolean);
  const memFileRef = React.useRef(null);
  const deliver = typeof agent.deliver === 'string' ? { to: agent.deliver, when: 'schedule' } : agent.deliver || null;
  const readsCount = (inst.files || []).filter(f => !reads.length || reads.includes(f.uploadKey)).length;
  const F = view.formats || {};
  const acts = formats.includes('email') || formats.includes('slack');
  const gmailOk = integrations.some(x => x.binding === 'email' && x.state === 'connected');

  // The whole agent in one sentence, in the user's words.
  const autos = agent.automations || [];
  const autoText = (x) => x.type === 'schedule' ? x.label : x.type === 'data' ? `when ${x.text || 'your data changes'}` : `when you upload ${x.uploads?.length ? joinWords(x.uploads.map(k => inst.uploads.find(u => u.key === k)?.label || k)) : 'a file'}`;
  const live = autos.filter(x => x.on !== false);
  const auto = agent.formatMode !== 'custom';
  const does = [
    ...(auto ? ['picks the best way to show each result'] : formats.filter(f => F[f]?.group !== 'does').map(f => ({ quiz: 'quizzes you', flashcards: 'makes flashcards', chart: 'draws charts', checklist: 'gives you checklists', interview: 'runs practice with feedback' }[f]))),
    ...(!auto && formats.includes('email') ? [agent.autoSend ? 'sends emails' : 'writes emails for you to send'] : auto && agent.autoSend ? ['sends the emails it writes'] : []),
    ...(writes.length ? [`updates ${joinWords(writes.map(k => inst.collections[k]?.label || k))}`] : []),
  ].filter(Boolean);
  const summary = `Runs when you ask${cmds.length ? ` (${cmds.join(', ')})` : ''}${live.length ? `, and by itself ${joinWords(live.map(autoText))}` : ''}. ${does.length ? `It ${joinWords(does)}.` : ''}`;
  const saveAutos = (next) => onChange({ automations: next });
  // Data automations are set up in their own editor first (newWatch); these start ready to go.
  const addAuto = (type) => saveAutos([...autos, type === 'schedule'
    ? { type, cron: PRESETS[0][0], label: PRESETS[0][1], task: '', on: true }
    : { type: 'upload', uploads: [], task: '', on: true }]);

  return (
    <div className={`card agent${open ? ' open' : ''}`}>
      <div className="ah" onClick={onToggleOpen}>
        <span className="oic"><Icon name="bot" /></span>
        <div className="grow"><div className="t">{agent.name}</div><div className="m">{open ? agent.role : summary}</div></div>
        {edited && <span className="tag h2" title="Not saved yet">Edited</span>}
        {live.length > 0 && <span className="tag am">{live.length} automation{live.length === 1 ? '' : 's'}</span>}
        <button className={`toggle${agent.enabled === false ? '' : ' on'}`} aria-label={agent.enabled === false ? 'Turn on' : 'Turn off'} title={agent.enabled === false ? 'Off' : 'On'}
          onClick={e => { e.stopPropagation(); onChange({ enabled: agent.enabled === false }); }} />
      </div>
      {open && (
        <div className="ab simple">
          <div className="full">
            <AgentBrief inst={inst} agent={agent} onCompiled={onCompiled} onFacts={(facts) => onChange({ facts })} onOpenWorkflow={onEditWorkflow} onUploadRef={onUploadRef}
              onOpenAdvanced={() => setAdvOpen(true)}
              onAskIndy={() => useV2.getState().openIndyWith(`Change ${agent.name}: `)} />
          </div>

          <div className="full">
            <div className="step"><Icon name="bulb" size={13} />What it remembers<span className="dim" style={{ fontWeight: 400 }}> · hover an @ chip above to see its value</span></div>
            <MemoryFacts agent={agent} onChange={onChange} />
            {(() => {
              const works = [...new Set([...(agent.refs || []), ...(agent.memory || [])])].map(id => (inst.files || []).find(f => f.id === id)).filter(Boolean);
              return works.length > 0 && <div className="chips" style={{ marginTop: 10 }}><span className="dim" style={{ fontSize: 12 }}>Reads in full every run:</span>
                {works.map(f => <span key={f.id} className="ichip"><Icon name="file" size={11} />{f.name}</span>)}</div>;
            })()}
          </div>

          <div className="full arow">
            <div className="runs">
              {autos.length ? autos.map((x, i) => (
                <span key={x.id || i} className={`runc${x.on === false ? ' off' : ''}`}>
                  <Icon name={x.type === 'schedule' ? 'clock' : x.type === 'data' ? 'bolt' : 'upload'} size={12} />{autoText(x)}
                  <button className={`toggle sm${x.on === false ? '' : ' on'}`} aria-label={x.on === false ? 'Resume' : 'Pause'} title={x.on === false ? 'Paused: click to resume' : 'On: click to pause'} onClick={() => saveAutos(autos.map((y, j) => j === i ? { ...y, on: y.on === false } : y))} />
                </span>)) : <span className="dim" style={{ fontSize: 12 }}>Runs when you ask{cmds.length ? ` (${cmds.join(', ')})` : ''}</span>}
              {agent.after && <span className="runc then"><Icon name="check" size={12} />Then: {agent.after}</span>}
            </div>
            <button className="btn acc sm" onClick={onRun} disabled={agent.enabled === false}><Icon name="play" />Run it now</button>
          </div>
          {advOpen && (
            <AgentAdvanced agent={agent} draft={draft} onRestore={onRestore} onSave={onSave} onClose={() => { setAdvOpen(false); setNewWatch(false); }}>

          <div className="full">
            <div className="step"><Icon name="clock" size={13} />When it works on its own</div>
            <div className="autos">
              {autos.map((x, i) => (
                <div className={`auto${x.on === false ? ' off' : ''}`} key={x.id || i}>
                  <span className="ai2"><Icon name={x.type === 'schedule' ? 'clock' : x.type === 'data' ? 'bolt' : 'upload'} /></span>
                  <div className="grow">
                    {x.type === 'schedule' && (
                      <select className="field inl" value={x.cron} onChange={e => { const p = PRESETS.find(y => y[0] === e.target.value); saveAutos(autos.map((y, j) => j === i ? { ...y, cron: e.target.value, label: p ? p[1] : e.target.value } : y)); }}>
                        {!PRESETS.some(p => p[0] === x.cron) && <option value={x.cron}>{x.label}</option>}
                        {PRESETS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
                      </select>
                    )}
                    {x.type === 'data' && <WatchEditor key={JSON.stringify(x.when)} inst={inst} when={x.when} onSave={(w) => saveAutos(autos.map((y, j) => j === i ? { ...y, when: w } : y))} />}
                    {x.type === 'upload' && (
                      <div className="chips"><span className="dim" style={{ fontSize: 12 }}>When I upload</span>
                        <Chip on={!x.uploads?.length} onClick={() => saveAutos(autos.map((y, j) => j === i ? { ...y, uploads: [] } : y))}>any file</Chip>
                        {inst.uploads.map(u => <Chip key={u.key} on={(x.uploads || []).includes(u.key)} onClick={() => saveAutos(autos.map((y, j) => j === i ? { ...y, uploads: toggleIn(y.uploads || [], u.key) } : y))}>{u.label}</Chip>)}
                      </div>
                    )}
                    <input className="field task" value={x.task || ''} placeholder={x.type === 'data' ? 'What to do (e.g. email the supplier the order)' : x.type === 'upload' ? 'What to do with it (e.g. turn it into study notes)' : 'What to do each time (e.g. plan next week)'}
                      onChange={e => saveAutos(autos.map((y, j) => j === i ? { ...y, task: e.target.value } : y))} />
                  </div>
                  <button className={`toggle${x.on === false ? '' : ' on'}`} aria-label={x.on === false ? 'Resume' : 'Pause'} title={x.on === false ? 'Paused' : 'On'} onClick={() => saveAutos(autos.map((y, j) => j === i ? { ...y, on: y.on === false } : y))} />
                  <button className="btn g sm" onClick={() => saveAutos(autos.filter((_, j) => j !== i))} aria-label="Remove automation"><Icon name="x" /></button>
                </div>
              ))}
              {newWatch && <div className="auto"><span className="ai2"><Icon name="bolt" /></span><div className="grow"><WatchEditor inst={inst} onSave={(w) => { setNewWatch(false); saveAutos([...autos, { type: 'data', when: w, task: '', on: true }]); }} /></div>
                <button className="btn g sm" onClick={() => setNewWatch(false)} aria-label="Cancel"><Icon name="x" /></button></div>}
              {!autos.length && !newWatch && <div className="dim hint" style={{ marginTop: 0 }}>Only when you ask. Add an automation and it works without you.</div>}
            </div>
            <div className="addauto">
              <button className="btn g sm" onClick={() => addAuto('schedule')}><Icon name="clock" />On a schedule</button>
              {Object.keys(inst.collections || {}).length > 0 && <button className="btn g sm" onClick={() => setNewWatch(true)}><Icon name="bolt" />When my data changes</button>}
              <button className="btn g sm" onClick={() => addAuto('upload')}><Icon name="upload" />When a file arrives</button>
            </div>
          </div>

          <div className="full">
            <div className="step"><Icon name="spark" size={13} />How it shows results</div>
            <div className="also" style={{ marginTop: 0 }}>
              <button className={`toggle${auto ? ' on' : ''}`} aria-label="Choose automatically" onClick={() => onChange(auto ? { formatMode: 'custom', formats } : { formatMode: 'auto' })} />
              <span><b style={{ color: 'var(--n-text)' }}>Automatic</b> · it picks the best form for each request</span>
            </div>
            {auto ? (
              <div className="chips" style={{ marginTop: 10 }}>{Object.entries(F).map(([k, f]) => <span key={k} className="ichip"><Icon name={ICON_FOR[k] || 'spark'} size={11} />{f.label}</span>)}</div>
            ) : (
              <div className="fmts" style={{ marginTop: 10 }}>{Object.entries(F).map(([k, f]) => (
                <button type="button" key={k} className={`fmt${formats.includes(k) ? ' on' : ''}`} onClick={() => onChange({ formatMode: 'custom', formats: toggleIn(formats, k) })}>
                  <span className="fi"><Icon name={ICON_FOR[k] || 'spark'} /></span>
                  <span className="grow"><b>{f.label}</b><span>{f.help}</span></span>
                  <span className={`toggle${formats.includes(k) ? ' on' : ''}`} />
                </button>
              ))}</div>
            )}
            {formats.includes('email') && (
              <div className="also">
                <button className={`toggle${agent.autoSend ? ' on' : ''}`} aria-label="Send without asking" onClick={() => onChange({ autoSend: !agent.autoSend })} />
                <span>Send emails without asking</span>
                <span className="dim hint" style={{ margin: 0 }}>{agent.autoSend ? 'Emails with an address go out as soon as they’re written; each is logged on its result.' : 'Off: you check each one and press Send.'}{!gmailOk ? ' Connect Gmail in Integrations to send from here.' : ''}</span>
              </div>
            )}
          </div>

          <div className="full">
            <div className="step"><Icon name="file" size={13} />What it reads</div>
            <div className="chips">
              <Chip on={!reads.length} onClick={() => onChange({ reads: [] })}>All my files</Chip>
              {inst.uploads.map(u => <Chip key={u.key} on={reads.includes(u.key)} onClick={() => onChange({ reads: toggleIn(reads, u.key) })}>{u.label}</Chip>)}
            </div>
            <div className="dim hint">{readsCount} file{readsCount === 1 ? '' : 's'} it can read now, plus this app’s data{tools.some(t => /web|edgar|scholar/i.test(t)) ? ' and the web' : ''}.</div>
            <div className="mem" style={{ marginTop: 10 }}>
              <span className="lbl2">Always keeps in mind</span>
              {memory.map(f => (
                <div className="memf" key={f.id}><Icon name="file" size={14} /><span className="grow">{f.name}</span>
                  <button className="btn g sm" onClick={() => onChange({ memory: (agent.memory || []).filter(x => x !== f.id) })} aria-label={`Unpin ${f.name}`}><Icon name="x" /></button></div>
              ))}
              {memory.length < 2 && <>
                <select className="field" style={{ maxWidth: 230 }} value="" onChange={e => e.target.value && onChange({ memory: [...(agent.memory || []), e.target.value] })}>
                  <option value="">Pin a file…</option>
                  {(inst.files || []).filter(f => f.hasText && !(agent.memory || []).includes(f.id)).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
                <input ref={memFileRef} type="file" hidden accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.json" onChange={e => { const f = e.target.files?.[0]; if (f) onUploadMemory(f); e.target.value = ''; }} />
                <button className="btn g sm" onClick={() => memFileRef.current?.click()}><Icon name="upload" />Upload</button>
                <span className="dim" style={{ fontSize: 11.5 }}>up to 2: a style guide, a rubric, your training philosophy</span>
              </>}
            </div>
          </div>

            <div className="advg">
              <div><label className="lbl">Name</label><input className="field" value={agent.name} maxLength={40} onChange={e => onChange({ name: e.target.value })} /></div>
              <div><label className="lbl">What it does</label><input className="field" value={agent.role || ''} maxLength={160} onChange={e => onChange({ role: e.target.value })} /></div>
              <div><label className="lbl">Look things up with</label>
                <div className="chips">{toolChoices.map(t => <Chip key={t} on={tools.includes(t)} onClick={() => onChange({ tools: toggleIn(tools, t) })}>{t}</Chip>)}</div></div>
              {Object.keys(inst.collections || {}).length > 0 && (
                <div className="full"><label className="lbl">Adds results to</label>
                  <div className="chips">{Object.entries(inst.collections).map(([k, c]) => <Chip key={k} on={writes.includes(k)} onClick={() => onChange({ writes: toggleIn(writes, k) })}>{c.label}</Chip>)}</div></div>
              )}
              <div className="full"><label className="lbl">Also send me a copy</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <select className="field" style={{ maxWidth: 200 }} value={deliver?.to || ''} onChange={e => onChange({ deliver: e.target.value ? { to: e.target.value, when: deliver?.when || 'schedule' } : null })}>
                    <option value="">No</option><option value="email">By email</option><option value="slack">On Slack</option>
                  </select>
                  {deliver && <select className="field" style={{ maxWidth: 220 }} value={deliver.when} onChange={e => onChange({ deliver: { ...deliver, when: e.target.value } })}>
                    <option value="schedule">After scheduled runs</option><option value="always">After every run</option>
                  </select>}
                </div></div>
              <div className="full danger-row">
                <span className="dim">Deleting removes the agent and its commands. Its results stay.</span>
                {confirm ? <><button className="btn g sm" onClick={() => setConfirm(false)}>Cancel</button><button className="btn danger sm" onClick={onDelete}>Delete {agent.name}</button></>
                  : <button className="btn g sm" onClick={() => setConfirm(true)}><Icon name="trash" />Delete agent</button>}
              </div>
            </div>
            </AgentAdvanced>
          )}

        </div>
      )}
    </div>
  );
}

function NewAgent({ onCreate, onCancel }) {
  const [f, setF] = useState({ name: '', role: '', command: '', instructions: '' });
  const set = (k) => (e) => setF(x => ({ ...x, [k]: e.target.value }));
  return (
    <form className="card agent" onSubmit={e => { e.preventDefault(); onCreate(f); }}>
      <div className="ab">
        <div><label className="lbl">Name</label><input className="field" autoFocus value={f.name} onChange={set('name')} maxLength={40} placeholder="e.g. Weekly Reviewer" /></div>
        <div><label className="lbl">Command (optional)</label><input className="field mono" value={f.command} onChange={set('command')} maxLength={24} placeholder="review" /></div>
        <div className="full"><label className="lbl">What it does</label><input className="field" value={f.role} onChange={set('role')} maxLength={160} placeholder="One line" /></div>
        <div className="full"><label className="lbl">Instructions</label><textarea className="field mono" rows={5} value={f.instructions} onChange={set('instructions')} style={{ fontSize: 12 }} placeholder="Exactly how to do the job, what to include, what never to do." /></div>
        <div className="full" style={{ display: 'flex', gap: 6 }}>
          <button className="btn w sm" disabled={!f.name.trim() || !f.instructions.trim()}>Add agent</button>
          <button type="button" className="btn g sm" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </form>
  );
}

const EXT_CHOICES = ['pdf', 'docx', 'txt', 'md', 'csv', 'xlsx', 'json', 'html'];

/** Tell Settings about unsaved edits in a section, so closing it can offer to save them. */
function useUnsaved(register, key, dirty, label, save, discard) {
  useEffect(() => { register?.(key, dirty ? { label, save, discard } : null); });
  useEffect(() => () => register?.(key, null), [register, key]);
}

function Categories({ inst, onSave, register }) {
  const [list, setList] = useState(inst.uploads);
  useEffect(() => { setList(inst.uploads); }, [inst.uploads]);
  const dirty = JSON.stringify(list) !== JSON.stringify(inst.uploads);
  useUnsaved(register, 'uploads', dirty, 'the upload categories', () => onSave(list), () => setList(inst.uploads));
  const set = (i, patch) => setList(l => l.map((u, j) => j === i ? { ...u, ...patch } : u));
  const usedBy = (k) => inst.agents.filter(a => (a.reads || []).includes(k) || (a.trigger?.uploads || []).includes(k)).map(a => a.name);
  return (
    <div className="card cats">
      {list.map((u, i) => (
        <div className="cat" key={u.key || i}>
          <div className="row">
            <input className="field" value={u.label} maxLength={40} onChange={e => set(i, { label: e.target.value })} aria-label="Category name" />
            <input className="field" value={u.to} maxLength={80} onChange={e => set(i, { to: e.target.value })} placeholder="What it’s used for" aria-label="What it’s used for" />
            <button className="btn g sm" disabled={list.length === 1} onClick={() => setList(l => l.filter((_, j) => j !== i))} aria-label={`Remove ${u.label}`}><Icon name="trash" /></button>
          </div>
          <div className="row2">
            <div className="chips">{EXT_CHOICES.map(x => <Chip key={x} on={(u.exts || []).includes(x)} onClick={() => set(i, { exts: toggleIn(u.exts || [], x) })}>{x.toUpperCase()}</Chip>)}</div>
            {Object.keys(inst.collections || {}).length > 0 && (
              <select className="field" style={{ maxWidth: 230 }} value={u.linkTo || ''} onChange={e => set(i, { linkTo: e.target.value || null })}>
                <option value="">Match each file to any record it’s about</option>
                {Object.entries(inst.collections).map(([k, c]) => <option key={k} value={k}>Each file belongs to one of {c.label}</option>)}
              </select>
            )}
            {Object.keys(inst.collections || {}).length > 0 && (
              <select className="field" style={{ maxWidth: 230 }} value={u.importTo || ''} onChange={e => set(i, { importTo: e.target.value || null })}>
                <option value="">Spreadsheets: keep as files</option>
                {Object.entries(inst.collections).map(([k, c]) => <option key={k} value={k}>Spreadsheets: import rows into {c.label}</option>)}
              </select>
            )}
          </div>
          <div className="m">{(inst.files || []).filter(f => f.uploadKey === u.key).length} files{usedBy(u.key).length ? ` · used by ${usedBy(u.key).join(', ')}` : u.key ? ' · read by agents set to All files' : ' · new'}</div>
        </div>
      ))}
      <div className="srow">
        <button className="btn g sm" onClick={() => setList(l => [...l, { key: '', label: 'New category', to: 'Knowledge', exts: ['pdf', 'docx', 'txt', 'md'], importTo: null }])}><Icon name="plus" />Add category</button>
        <span className="grow" />
        {dirty && <button className="btn g sm" onClick={() => setList(inst.uploads)}>Undo</button>}
        <button className="btn w sm" disabled={!dirty} onClick={() => onSave(list)}>Save categories</button>
      </div>
    </div>
  );
}

function WorkflowEditor({ inst, agent, onClose, onSaved }) {
  const [workflow, setWorkflow] = useState(agent.workflow);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(workflow) !== JSON.stringify(agent.workflow);
  const tryClose = () => (dirty ? setAsking(true) : onClose());
  async function save(wf) {
    setSaving(true);
    try {
      const view = await appsApi.saveWorkflow(inst.instanceId, agent.key, wf || workflow);
      toast.success('Workflow saved: its schedule, steps and brief are in step');
      onSaved(view);
    } catch (e) { toast.error(e.message); }
    finally { setSaving(false); }
  }
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !asking && !document.querySelector('.v2-editor input:focus, .v2-editor textarea:focus')) { e.stopPropagation(); tryClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="v2-editor">
      <div className="eh">
        <button className="btn g icon" onClick={tryClose} aria-label="Back"><Icon name="back" /></button>
        <div style={{ flex: 1 }}><div style={{ fontWeight: 700 }}>{agent.name}</div><div className="dim" style={{ fontSize: 11.5 }}>{inst.name} · the same agent as its brief. Edits to the AI step’s prompt become its instructions. Save is in the toolbar.</div></div>
      </div>
      <div className="eb">
        <ErrorBoundary message="The workflow editor hit an error." onReset={onClose}>
          <NodeEditor workflow={workflow} onWorkflowChange={setWorkflow} agentTitle={agent.name} saveLabel="Save" fitOnOpen
            knowledgeFiles={(inst.files || []).filter(f => f.hasText).map(f => ({ id: f.id, name: f.name }))}
            onSaveWithoutInstance={(wf) => save(wf)} />
        </ErrorBoundary>
      </div>
      {dirty && <div className="eh-dirty">Unsaved changes</div>}
      {asking && <SaveOrDiscard what={`${agent.name}’s workflow`} saving={saving} onKeep={() => setAsking(false)} onDiscard={onClose} onSave={() => save()} />}
    </div>
  );
}

const SWATCHES = ['#5b8aff', '#a78bfa', '#2dd4bf', '#f472b6', '#38bdf8', '#f59e0b', '#34d399', '#fb7185'];

/** Settings → Categories: what the app is organised by, and each category's name, place, colour and notes. */
function CategoriesSettings({ inst, cats, onSave, onOpen, register }) {
  const initial = () => [...(cats.items || []).map(c => ({ key: c.key, label: c.label, parent: c.parent || '', description: c.description || '', color: c.color })),
    ...(cats.hidden || []).map(c => ({ key: c.key, label: c.label, parent: '', description: '', color: SWATCHES[0], hidden: true }))];
  const [items, setItems] = useState(initial);
  const [newLabel, setNewLabel] = useState('');
  useEffect(() => { setItems(initial()); }, [cats]);   // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(items) !== JSON.stringify(initial());
  useUnsaved(register, 'categories', dirty, 'the categories', () => onSave({ items }), () => setItems(initial()));
  const set = (i, patch) => setItems(l => l.map((x, j) => j === i ? { ...x, ...patch } : x));
  const basisKey = cats.basis ? `${cats.basis.kind}:${cats.basis.collection}${cats.basis.field ? `:${cats.basis.field}` : ''}` : '';
  const options = Object.entries(inst.collections || {}).flatMap(([k, c]) => [
    { v: `record:${k}`, l: `Each of your ${c.label.toLowerCase()}` },
    ...c.fields.filter(f => c.options?.[f]?.length || /^(category|type|kind|group|department|area|section|subject|project|location|station)$/i.test(f))
      .map(f => ({ v: `field:${k}:${f}`, l: `${c.label} by ${f.replace(/_/g, ' ')}` })),
  ]);
  const pickBasis = (v) => { const [kind, collection, field] = v.split(':'); onSave({ basis: { kind, collection, field }, items: [] }); };
  return (
    <>
      <div className="card" style={{ padding: 14, marginBottom: 12 }}>
        <label className="lbl">Organise this app by</label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select className="field" style={{ maxWidth: 320 }} value={basisKey} onChange={e => pickBasis(e.target.value)}>
            {!cats.basis && <option value="">Nothing yet</option>}
            {options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
          {inst.categories && <button className="btn g sm" onClick={() => onSave({ reset: true })}>Back to automatic</button>}
        </div>
        <div className="dim hint">{inst.categories ? 'Set by you.' : 'Chosen automatically from your data.'} New {cats.basis?.kind === 'record' ? cats.basis.label.toLowerCase() : 'values'} show up as categories on their own.</div>
      </div>
      <div className="card cats">
        {items.map((c, i) => (
          <div className={`cat catrow${c.hidden ? ' off' : ''}`} key={c.key}>
            <div className="row" style={{ gridTemplateColumns: 'auto minmax(0,.9fr) minmax(0,.8fr) auto auto' }}>
              <button className="swatch" style={{ background: c.color }} onClick={() => set(i, { color: SWATCHES[(SWATCHES.indexOf(c.color) + 1) % SWATCHES.length] })} aria-label="Change colour" title="Change colour" />
              <input className="field" value={c.label} maxLength={60} onChange={e => set(i, { label: e.target.value })} aria-label="Name" />
              <select className="field" value={c.parent} onChange={e => set(i, { parent: e.target.value })} aria-label="Inside">
                <option value="">Top level</option>
                {items.filter(x => x.key !== c.key && !x.parent).map(x => <option key={x.key} value={x.key}>Inside {x.label}</option>)}
              </select>
              <button className="btn g sm" onClick={() => set(i, { hidden: !c.hidden })}>{c.hidden ? 'Show' : 'Hide'}</button>
              {(() => {
                // Its page: what's in it, its files, and commands run just for it.
                const live = !c.hidden && cats.items.find(x => x.key === c.key);
                if (!live || !onOpen) return <span />;
                const n = Object.values(live.counts || {}).reduce((a, b) => a + b, 0);
                return <button className="btn g sm" onClick={() => onOpen(c.key)} title={`Open ${c.label}: its data, files and commands`}>
                  Open{n || live.files ? <small className="dim"> {[n && `${n}`, live.files && `${live.files} file${live.files === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</small> : null}</button>;
              })()}
            </div>
            <input className="field" value={c.description} maxLength={300} onChange={e => set(i, { description: e.target.value })} placeholder="Notes agents should know (e.g. professor, exam format, supplier cut-off time)" />
          </div>
        ))}
        <div className="srow">
          <input className="field" style={{ maxWidth: 240 }} value={newLabel} onChange={e => setNewLabel(e.target.value)} placeholder="New category or subcategory" />
          <button className="btn g sm" disabled={!newLabel.trim()} onClick={() => { setItems(l => [...l, { key: newLabel.trim(), label: newLabel.trim(), parent: '', description: '', color: SWATCHES[l.length % SWATCHES.length] }]); setNewLabel(''); }}><Icon name="plus" />Add</button>
          <span className="grow" />
          {dirty && <button className="btn g sm" onClick={() => setItems(initial())}>Undo</button>}
          <button className="btn w sm" disabled={!dirty} onClick={() => onSave({ items })}>Save categories</button>
        </div>
      </div>
    </>
  );
}

export default function AppSettings({ view, setView, sec, setSec, onBack, onPublish, onRunAgent, onDeleted, focusAgent, onFocusAgent, onOpenCategory, guardRef }) {
  const navigate = useNavigate();
  const inst = view.instance;
  const [openKeyLocal, setOpenKeyLocal] = useState(inst.agents[0]?.key);
  // Which agent is open is shared with the page, so Indy knows (and can open one).
  const openKey = focusAgent ?? openKeyLocal;
  const setOpenKey = (fn) => { const k = typeof fn === 'function' ? fn(openKey) : fn; setOpenKeyLocal(k); onFocusAgent?.(k); };
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState(inst.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState(false);

  // Edits to an agent are held here until Save, so closing Settings can offer
  // to save or discard them. key → { field: new value }; a field set back to
  // its saved value drops out, so undoing by hand leaves nothing to save.
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState(false);
  // What an unset field means, so switching something back to it counts as no change.
  const UNSET = { enabled: true, formatMode: 'auto', autoSend: false, reads: [], writes: [], tools: [], formats: [], memory: [], automations: [], facts: [], role: '', instructions: '', deliver: null };
  const same = (f, a, b) => JSON.stringify(a ?? UNSET[f] ?? null) === JSON.stringify(b ?? UNSET[f] ?? null);
  function changeAgent(key, patch) {
    const saved = inst.agents.find(a => a.key === key) || {};
    setDrafts(d => {
      const next = { ...d[key], ...patch };
      for (const f of Object.keys(next)) if (same(f, next[f], saved[f])) delete next[f];
      const { [key]: _, ...rest } = d;
      return Object.keys(next).length ? { ...rest, [key]: next } : rest;
    });
  }
  const withDraft = (a) => drafts[a.key] ? { ...a, ...drafts[a.key] } : a;
  const dirtyKeys = Object.keys(drafts).filter(k => inst.agents.some(a => a.key === k));
  const dirtyNames = dirtyKeys.map(k => withDraft(inst.agents.find(a => a.key === k)).name || 'agent');

  // Saves agent by agent; one the server rejects keeps its draft and says why.
  async function saveDrafts(keys = dirtyKeys) {
    setSaving(true);
    let ok = true;
    for (const key of keys) {
      try {
        const patch = { ...drafts[key] };
        if (typeof patch.name === 'string' && !patch.name.trim()) delete patch.name;   // an emptied name keeps the old one
        setView(await appsApi.updateAgent(inst.instanceId, key, patch));
        setDrafts(d => { const { [key]: _, ...rest } = d; return rest; });
      } catch (e) { ok = false; toast.error(`${withDraft(inst.agents.find(a => a.key === key) || {}).name || 'Agent'}: ${e.message}`); }
    }
    setSaving(false);
    if (ok && keys.length) toast.success('Changes saved');
    return ok;
  }
  const discardDrafts = () => setDrafts({});
  // The page asks before closing Settings with unsaved agent edits.
  // Other sections (upload categories, categories, the app's name) report unsaved edits here.
  const unsaved = useRef({});
  const registerUnsaved = React.useCallback((key, entry) => { if (entry) unsaved.current[key] = entry; else delete unsaved.current[key]; }, []);
  useUnsaved(registerUnsaved, 'name', name.trim() && name !== inst.name, 'the app’s name', rename, () => setName(inst.name));
  // Read live, so an edit made a moment ago in any section counts.
  if (guardRef) guardRef.current = {
    get dirty() { return dirtyKeys.length > 0 || Object.keys(unsaved.current).length > 0; },
    get names() { return [...dirtyNames, ...Object.values(unsaved.current).map(u => u.label)]; },
    save: async () => {
      let ok = dirtyKeys.length ? await saveDrafts() : true;
      for (const u of Object.values(unsaved.current)) ok = (await u.save()) !== false && ok;
      return ok;
    },
    discard: () => { discardDrafts(); Object.values(unsaved.current).forEach(u => u.discard()); },
  };

  async function runAgent(agent) {
    // A run uses the agent as saved, so save its edits first.
    if (drafts[agent.key] && !(await saveDrafts([agent.key]))) return;
    try {
      const { output } = await appsApi.runAgent(inst.instanceId, agent.key);
      setView(v => ({ ...v, outputs: [output, ...v.outputs] }));
      onRunAgent(output);
      toast.success(`${agent.name} is running`);
    } catch (e) { toast.error(e.message); }
  }
  async function rename() {
    try { setView(await appsApi.update(inst.instanceId, { name })); toast.success('Renamed'); return true; }
    catch (e) { toast.error(e.message); return false; }
  }
  async function removeFile(f) {
    try { setView(await appsApi.deleteFile(inst.instanceId, f.id)); }
    catch (e) { toast.error(e.message); }
  }
  async function addAgent(body) {
    try {
      const v = await appsApi.addAgent(inst.instanceId, body);
      setView(v); setAdding(false);
      setOpenKey(v.instance.agents[v.instance.agents.length - 1]?.key);
      toast.success(`${body.name} added`);
    } catch (e) { toast.error(e.message); }
  }
  async function deleteAgent(agent) {
    try {
      setView(await appsApi.deleteAgent(inst.instanceId, agent.key)); toast.success(`${agent.name} deleted`);
      setDrafts(d => { const { [agent.key]: _, ...rest } = d; return rest; });
    }
    catch (e) { toast.error(e.message); }
  }
  async function setIntegrations(keys) {
    try { setView(await appsApi.setIntegrations(inst.instanceId, keys)); }
    catch (e) { toast.error(e.message); }
  }
  async function saveCategories(list) {
    try { setView(await appsApi.setUploads(inst.instanceId, list)); toast.success('Categories saved'); return true; }
    catch (e) { toast.error(e.message); return false; }
  }
  async function uploadMemory(agent, file) {
    try {
      const res = await appsApi.upload(inst.instanceId, file, null, { pinTo: agent.key });
      setView({ instance: res.instance, integrations: res.integrations, outputs: res.outputs, availableIntegrations: res.availableIntegrations, tools: res.tools, formats: res.formats });
      toast.success(res.file.hasText ? `${file.name} pinned to ${agent.name}` : `${file.name} has no readable text, so it can’t be pinned`);
    } catch (e) { toast.error(e.message); }
  }
  // A file uploaded from a brief's "/" menu: stored like any upload; the brief names it.
  async function uploadRef(file) {
    try {
      const res = await appsApi.upload(inst.instanceId, file, null, {});
      setView(v => ({ ...v, instance: res.instance, outputs: res.outputs, categories: res.categories }));
      if (!res.file.hasText) { toast.error(`${file.name} has no readable text, so an agent can’t read it`); return null; }
      toast.success(`${file.name} uploaded`);
      return res.file.name;
    } catch (e) { toast.error(e.message); return null; }
  }
  async function moveFile(f, uploadKey) {
    try { setView(await appsApi.moveFile(inst.instanceId, f.id, uploadKey)); }
    catch (e) { toast.error(e.message); }
  }
  async function removeApp() {
    try { await appsApi.remove(inst.instanceId); toast.success(`${inst.name} deleted`); onDeleted(); }
    catch (e) { toast.error(e.message); }
  }

  const secs = [['agents', 'Agents'], ['categories', 'Categories'], ['integrations', 'Integrations'], ['files', 'Uploads & files'], ['commands', 'Commands'], ['sharing', 'Sharing']];
  const inApp = new Set([...inst.integrations, ...(view.integrations || []).map(x => x.key)]);
  const addable = (view.availableIntegrations || []).filter(x => !inApp.has(x.key));
  const agentFor = (c) => inst.agents.find(a => a.key === c.agent)?.name;

  return (
    <div className="set">
      <nav className="snav">
        {secs.map(([k, l]) => <button key={k} className={sec === k ? 'on' : ''} onClick={() => setSec(k)}>{l}</button>)}
        <button onClick={onBack} style={{ marginTop: 10, color: 'var(--v-dim)' }}>← Back to app</button>
      </nav>
      <div>
        {sec === 'agents' && <>
          <h2>Agents</h2>
          <p className="lead">The agents that run {inst.name}. Say what each one does in plain words; saving sets the agent up from it. The node button opens the same agent as a workflow for precise edits.</p>
          {inst.agents.map(a => (
            <AgentCard key={a.key} inst={inst} view={view} integrations={view.integrations} agent={withDraft(a)} edited={!!drafts[a.key]} open={openKey === a.key} onUploadMemory={(f) => uploadMemory(a, f)} onUploadRef={uploadRef}
              onCompiled={(v) => { setView(v); setDrafts(d => { const { [a.key]: _, ...rest } = d; return rest; }); }}
              draft={drafts[a.key]} onSave={() => (drafts[a.key] ? saveDrafts([a.key]) : true)}
              onRestore={(snap) => setDrafts(d => { const { [a.key]: _, ...rest } = d; return snap ? { ...rest, [a.key]: snap } : rest; })}
              onToggleOpen={() => setOpenKey(k => k === a.key ? null : a.key)}
              onChange={(patch) => changeAgent(a.key, patch)} onRun={() => runAgent(a)} onEditWorkflow={() => setEditing(a.key)}
              onDelete={() => deleteAgent(a)} />
          ))}
          {adding ? <NewAgent onCreate={addAgent} onCancel={() => setAdding(false)} />
            : <button className="btn g" onClick={() => setAdding(true)} disabled={inst.agents.length >= 8}><Icon name="plus" />Add an agent</button>}
        </>}

        {sec === 'categories' && <>
          <h2>Categories</h2>
          <p className="lead">The sections {inst.name} is organised into. Each one has its own page with its files, its data and commands run just for it, so agents work on exactly that. Notes you add here are given to the agents.</p>
          <CategoriesSettings inst={inst} cats={view.categories || { items: [] }} onOpen={onOpenCategory} register={registerUnsaved} onSave={async (body) => {
            try { setView(await appsApi.setCategories(inst.instanceId, body)); toast.success('Categories saved'); return true; }
            catch (e) { toast.error(e.message); return false; }
          }} />
        </>}

        {sec === 'integrations' && <>
          <h2>Integrations</h2>
          <p className="lead">What {inst.name} uses, worked out from its agents, so it stays up to date as you (or Indy) change them. Your accounts are never shared when you publish.</p>
          <div className="card">{view.integrations.length ? view.integrations.map(x => (
            <div className="srow" key={x.key}><span className="oic"><Icon name={x.state === 'builtin' ? 'globe' : x.state === 'import' ? 'upload' : 'plug'} /></span>
              <div className="grow">{x.label}<div className="m">{x.state === 'import' ? `${x.note} It has its own upload category.` : x.note || (x.state === 'builtin' ? 'Works with no account' : x.state === 'connected' ? 'Connected' : 'Connect your account so agents can use it')}</div></div>
              {x.needed ? <span className="tag nt" title="An agent in this app uses it">In use</span> : null}
              {x.state === 'connected' ? <span className="tag gr">Connected</span> : x.state === 'builtin' ? <span className="tag pu">Built in</span> : null}
              {x.state === 'disconnected' && <button className="btn w sm" onClick={() => navigate('/settings?section=integrations')}>Connect</button>}
              {!x.needed && <button className="btn g sm" onClick={() => setIntegrations(inst.integrations.filter(k => k !== x.key))} aria-label={`Remove ${x.label}`}><Icon name="x" /></button>}
            </div>)) : <div className="empty">This app doesn&rsquo;t need any accounts. Its agents work from your data and files.</div>}</div>
          {(() => {
            // Four worth adding: accounts you've connected first, then the most useful ones.
            const ORDER = ['gmail', 'gcal', 'gsheets', 'slack', 'higgsfield', 'hubspot', 'stripe', 'notion', 'rss', 'linkedin'];
            const rank = (x) => (x.state === 'connected' ? 0 : 1) * 100 + (ORDER.includes(x.key) ? ORDER.indexOf(x.key) : 50);
            const picks = addable.filter(x => x.state !== 'planned' && x.state !== 'import').sort((a, b) => rank(a) - rank(b)).slice(0, 4);
            return picks.length > 0 && <>
              <div className="sec-h2" style={{ display: 'flex', alignItems: 'center' }}>Add one<button className="linkbtn" style={{ marginLeft: 'auto' }} onClick={() => navigate('/settings?section=integrations')}>All integrations →</button></div>
              <div className="intg4">{picks.map(x => (
                <button key={x.key} className="intc" onClick={() => setIntegrations([...inst.integrations, x.key])}>
                  <span className="oic"><Icon name={x.state === 'builtin' ? 'globe' : 'plug'} /></span>
                  <span className="grow"><b>{x.label}</b><span>{x.state === 'connected' ? 'Connected' : x.state === 'builtin' ? 'No account needed' : x.group}</span></span>
                  <Icon name="plus" />
                </button>))}</div>
            </>;
          })()}
        </>}

        {sec === 'files' && <>
          <h2>Uploads &amp; files</h2>
          <p className="lead">Every upload is sorted into a category. Each agent reads only the categories you give it (set in Agents), so moving a file changes which agents see it.</p>
          <div className="sec-h2">Categories</div>
          <Categories inst={inst} onSave={saveCategories} register={registerUnsaved} />
          <div className="sec-h2">Files</div>
          <div className="card">{(inst.files || []).length ? inst.files.map(f => (
            <div className="srow" key={f.id}><span className="oic"><Icon name="file" /></span>
              <div className="grow"><div className="t">{f.name}</div><div className="m">{timeAgo(f.uploadedAt)}{f.hasText ? ` · ${f.chars.toLocaleString()} characters` : ''}{f.sortedBy === 'noctus' ? ' · sorted by Noctus' : ''}{f.note ? ` · ${f.note}` : ''}</div></div>
              <select className="field catsel" value={f.uploadKey} onChange={e => moveFile(f, e.target.value)} aria-label={`Category for ${f.name}`}>
                {inst.uploads.map(u => <option key={u.key} value={u.key}>{u.label}</option>)}
                {!inst.uploads.some(u => u.key === f.uploadKey) && <option value={f.uploadKey}>{f.uploadLabel}</option>}
              </select>
              <button className="btn g sm" onClick={() => removeFile(f)} aria-label={`Delete ${f.name}`}><Icon name="trash" /></button>
            </div>)) : <div className="empty">No files yet.</div>}</div>
        </>}

        {sec === 'commands' && <>
          <h2>Commands</h2>
          <p className="lead">Type these in the command bar, or ask Indy in plain words.</p>
          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="tbl cmdtbl"><thead><tr><th>Command</th><th>What it does</th><th>Run by</th></tr></thead>
              <tbody>{inst.commands.map(c => <tr key={c.name}><td>{c.name} <span className="dim">{c.args}</span></td><td>{c.description}</td><td>{agentFor(c) || <span className="dim">Updates the app</span>}</td></tr>)}</tbody></table>
          </div>
        </>}

        {sec === 'sharing' && <>
          <h2>Sharing</h2>
          <p className="lead">Publishing shares the app&rsquo;s structure, agents and commands. Your files, outputs, data and accounts stay private.</p>
          <div className="card">
            <div className="srow"><div className="grow">Visibility<div className="m">{inst.published ? (inst.published.visibility === 'public' ? 'Public on Explore' : 'Anyone with the link') : 'Only you'}</div></div>
              {inst.published && <button className="btn g sm" onClick={() => navigate(`/explore/${inst.published.appId}`)}>View listing</button>}
              {inst.published && <button className="btn g sm" onClick={async () => {
                try { await appsApi.unpublish(inst.published.appId); setView(await appsApi.get(inst.instanceId)); toast.success('Removed from Explore'); }
                catch (e) { toast.error(e.message); }
              }}>Remove from Explore</button>}
              <button className="btn w sm" onClick={onPublish}>{inst.published ? 'Update' : 'Publish'}</button></div>
            <div className="srow"><div className="grow">Name<input className="field" style={{ marginTop: 6, maxWidth: 360 }} value={name} onChange={e => setName(e.target.value)} maxLength={48} /></div>
              <button className="btn g sm" disabled={!name.trim() || name === inst.name} onClick={rename}>Save</button></div>
            {inst.basedOn && <div className="srow"><div className="grow">Based on<div className="m">{inst.basedOn.name}{inst.basedOn.by ? ` by @${inst.basedOn.by}` : ''}</div></div></div>}
            {inst.prompt && <div className="srow"><div className="grow">Built from<div className="m">{inst.prompt}</div></div></div>}
            <div className="srow"><div className="grow" style={{ color: '#f87171' }}>Delete this app<div className="m">Removes its data, files and outputs. A published listing stays up until you unpublish it.</div></div>
              {confirmDelete ? <><button className="btn g sm" onClick={() => setConfirmDelete(false)}>Cancel</button><button className="btn danger sm" onClick={removeApp}>Delete</button></>
                : <button className="btn danger sm" onClick={() => setConfirmDelete(true)}>Delete…</button>}</div>
          </div>
        </>}
      </div>

      {dirtyKeys.length > 0 && (
        <div className="savebar" role="status">
          <Icon name="pen" size={14} />
          <span className="grow">Unsaved changes to <b>{joinWords(dirtyNames)}</b></span>
          <button className="btn g sm" onClick={discardDrafts} disabled={saving}>Discard</button>
          <button className="btn w sm" onClick={() => saveDrafts()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>
      )}

      {editing && <WorkflowEditor inst={inst} agent={inst.agents.find(a => a.key === editing)}
        onClose={() => setEditing(null)} onSaved={(v) => { setView(v); setEditing(null); }} />}
    </div>
  );
}
