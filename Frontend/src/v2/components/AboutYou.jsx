/**
 * What Noctus knows about you (Backend/engine/userMemory.js), read by every
 * agent in every app.
 *
 *   <MemorySettings />  Settings → Memory: every fact, add or delete, and a
 *                       resume upload that fills it in
 *   <AboutYouAsk />     mounted once in the shell: when an agent that writes
 *                       as you (outreach, applications) is run before Noctus
 *                       knows the basics, the server answers 428 and this
 *                       form opens asking for exactly what's missing
 */
import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../lib/api.js';
import { Icon } from '../lib/icons.jsx';

export const NEEDS_PROFILE = 'v2:needs-profile';
const get = () => api.get('/apps/me/memory').then(r => r.data);
const add = (facts) => api.post('/apps/me/memory', { facts }).then(r => r.data);
const del = (id) => api.delete(`/apps/me/memory/${id}`).then(r => r.data);
const resume = (file) => { const fd = new FormData(); fd.append('file', file); return api.post('/apps/me/memory/resume', fd).then(r => r.data); };
const errOf = (e) => e.response?.data?.error || e.message;

function ResumeButton({ onDone, label = 'Upload your resume' }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f) => {
    if (!f) return;
    setBusy(true);
    try { const r = await resume(f); onDone(r); toast.success(r.learned ? `Learned ${r.learned} things from your resume` : 'Read your resume'); }
    catch (e) { toast.error(errOf(e)); }
    finally { setBusy(false); if (ref.current) ref.current.value = ''; }
  };
  return <>
    <input ref={ref} type="file" accept=".pdf,.docx,.txt,.md" hidden onChange={e => pick(e.target.files?.[0])} />
    <button type="button" className="btn g sm" disabled={busy} onClick={() => ref.current?.click()}>{busy ? <span className="spin" /> : <Icon name="upload" />}{busy ? 'Reading…' : label}</button>
  </>;
}

export function MemorySettings() {
  const [data, setData] = useState(null);
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  useEffect(() => { get().then(setData).catch(() => setData({ facts: [], basics: [] })); }, []);
  if (!data) return <div className="dim"><span className="spin" /></div>;
  const save = async (e) => {
    e.preventDefault();
    if (!label.trim() || !value.trim()) return;
    try { setData(await add([{ label: label.trim(), value: value.trim() }])); setLabel(''); setValue(''); } catch (er) { toast.error(errOf(er)); }
  };
  return (
    <div className="mem">
      <div className="mem-acts"><ResumeButton onDone={setData} /></div>
      {data.facts.length ? data.facts.map(f => (
        <div key={f.id} className="mem-f">
          <span className="ml">{f.label}</span><span className="mv">{f.value}</span>
          <span className="ms">{f.source === 'resume' ? 'From your resume' : f.source === 'you' ? '' : f.source}</span>
          <button className="btn g icon sm" aria-label={`Forget ${f.label}`} onClick={async () => setData(await del(f.id))}><Icon name="x" size={13} /></button>
        </div>
      )) : <div className="dim">Nothing yet. Upload your resume, or tell Indy about yourself, and it shows up here.</div>}
      <form className="mem-add" onSubmit={save}>
        <input className="field" value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. School" aria-label="What it is" />
        <input className="field" value={value} onChange={e => setValue(e.target.value)} placeholder="e.g. University of Alberta, 3rd-year Commerce" aria-label="Value" />
        <button className="btn w sm" disabled={!label.trim() || !value.trim()}>Add</button>
      </form>
    </div>
  );
}

export function AboutYouAsk() {
  const [missing, setMissing] = useState(null);   // [{ label, ask }] while open
  const [vals, setVals] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const on = (e) => { setMissing(e.detail?.missing?.length ? e.detail.missing : null); setVals({}); };
    window.addEventListener(NEEDS_PROFILE, on);
    return () => window.removeEventListener(NEEDS_PROFILE, on);
  }, []);
  if (!missing) return null;
  const save = async (e) => {
    e.preventDefault();
    const facts = missing.map(m => ({ label: m.label, value: String(vals[m.label] || '').trim() })).filter(f => f.value);
    if (!facts.length) return;
    setBusy(true);
    try { await add(facts); toast.success('Got it. Run it again and it’ll write as you.'); setMissing(null); }
    catch (er) { toast.error(errOf(er)); }
    finally { setBusy(false); }
  };
  return (
    <div className="rp-wrap ay-wrap" onClick={() => setMissing(null)}>
      <form className="ay" onClick={e => e.stopPropagation()} onSubmit={save}>
        <div className="ay-h"><Icon name="user" /><div><h3>Tell Noctus about you</h3><p>It writes as you, so it needs this first. Every app remembers it.</p></div></div>
        {missing.map((m, i) => (
          <label key={m.label} className="ay-f"><span>{m.ask}</span>
            <input className="field" autoFocus={i === 0} value={vals[m.label] || ''} onChange={e => setVals(v => ({ ...v, [m.label]: e.target.value }))} />
          </label>
        ))}
        <div className="ay-b">
          <ResumeButton label="Or upload your resume" onDone={() => { toast.success('Read your resume. Run it again.'); setMissing(null); }} />
          <span className="grow" />
          <button type="button" className="btn g sm" onClick={() => setMissing(null)}>Later</button>
          <button className="btn acc sm" disabled={busy}>Save</button>
        </div>
      </form>
    </div>
  );
}
