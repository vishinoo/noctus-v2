/** The output viewer and the publish dialog, shared by the app page. */
import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Icon, outputIcon } from '../lib/icons.jsx';
import { appsApi, timeAgo } from '../lib/appsApi.js';
import { Markdown } from '../lib/markdown.jsx';
import { sendToApp } from '../lib/v2store.js';

/** The emails in a result, as written (addresses, to count what "Send all" can send). */
const emailsIn = (text) => [...String(text || '').matchAll(/```\s*noctus-email\s*\n([\s\S]*?)```/g)]
  .map(m => { try { return JSON.parse(m[1]); } catch { return {}; } });

/**
 * A result with several emails (a campaign, a round of follow-ups): send them
 * all in one go, as they read on the page. Asks once before sending.
 */
function SendAll({ instanceId, out, edits, onSent }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const emails = emailsIn(out.body);
  if (emails.length < 2) return null;
  const unsent = emails.map((e, i) => i).filter(i => !out.acted?.[`email:${i}`]);
  const ready = unsent.filter(i => String(edits[i]?.to ?? emails[i]?.to ?? '').includes('@'));
  const sentCount = emails.length - unsent.length;
  const go = async () => {
    setBusy(true);
    try {
      const r = await appsApi.actAll(instanceId, out.outputId, edits);
      onSent(r.acted);
      if (r.view) sendToApp({ type: 'view', view: r.view, keepMode: true });
      const extra = [r.skipped && `${r.skipped} without an address left for you`, r.failed?.length && `${r.failed.length} didn’t go: ${r.failed[0].error}`].filter(Boolean).join(' · ');
      (r.failed?.length ? toast.error : toast.success)(`Sent ${r.sent} email${r.sent === 1 ? '' : 's'}${extra ? ` · ${extra}` : ''}`, { duration: 6000 });
    } catch (e) { toast.error(e.message, { duration: 6000 }); }
    finally { setBusy(false); setConfirm(false); }
  };
  return (
    <div className={`sendall${unsent.length ? '' : ' done'}`}>
      <Icon name={unsent.length ? 'mail' : 'check'} />
      <span className="grow"><b>{unsent.length ? `${ready.length} email${ready.length === 1 ? '' : 's'} ready to send` : `All ${emails.length} sent`}</b>
        {sentCount > 0 && unsent.length > 0 && <span className="dim"> · {sentCount} sent</span>}
        {unsent.length > ready.length && <span className="dim"> · {unsent.length - ready.length} need an address</span>}</span>
      {ready.length > 0 && (confirm
        ? <><button className="btn g sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
            <button className="btn acc sm" disabled={busy} onClick={go}>{busy ? <><span className="spin" />Sending…</> : `Send ${ready.length} now`}</button></>
        : <button className="btn acc sm" onClick={() => setConfirm(true)}><Icon name="send" />Send all {ready.length}</button>)}
    </div>
  );
}

export function OutputDrawer({ instanceId, outputId, outputs, inst, onClose, onRerun, onDeleted, onRevised }) {
  const listed = outputs.find(o => o.outputId === outputId);
  const [out, setOut] = useState(listed || null);
  const [ask, setAsk] = useState('');          // the chat under the result
  const [revising, setRevising] = useState(false);
  // Each email's text as it reads on the page (edits included), for "Send all".
  const edits = useRef({}).current;
  const [sentAll, setSentAll] = useState(0);   // redraws the emails after "Send all"

  // The list carries the latest status; fetch once for the full body.
  // A trimmed list entry (older results carry a preview) only updates the status, never the full text.
  useEffect(() => { if (listed) setOut(o => (listed.trimmed && o?.outputId === listed.outputId && !o.trimmed ? { ...o, status: listed.status, title: listed.title, acted: listed.acted ?? o.acted } : listed)); }, [listed]);
  useEffect(() => { appsApi.output(instanceId, outputId).then(d => setOut(d.output)).catch(() => {}); }, [instanceId, outputId]);
  // A batch run fills in as it goes (emails appear as they're written): fetch it while it runs.
  const running = out?.status === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => appsApi.output(instanceId, outputId).then(d => setOut(d.output)).catch(() => {}), 2500);
    return () => clearInterval(t);
  }, [running, instanceId, outputId]);
  // Escape closes it. The panel takes focus so the key lands here first; the
  // window listener (through a ref, so it's registered once) is the backup.
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => { panelRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  if (!out) return null;
  const copy = () => navigator.clipboard?.writeText(out.body || '').then(() => toast.success('Copied'), () => toast.error('Couldn’t copy'));
  const download = () => {
    const blob = new Blob([out.body || ''], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(out.title || 'output').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'output'}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  // Chat with the result: its agent revises it, and the app's rows follow the new version.
  const revise = async (e) => {
    e?.preventDefault();
    const m = ask.trim();
    if (!m || revising) return;
    setRevising(true);
    try { const { output } = await appsApi.revise(instanceId, out.outputId, m); setAsk(''); onRevised?.(output); }
    catch (err) { toast.error(err.message); }
    finally { setRevising(false); }
  };
  const remove = async () => {
    try { await appsApi.deleteOutput(instanceId, out.outputId); onDeleted(out.outputId); }
    catch (e) { toast.error(e.message); }
  };

  return (
    <>
      {/* A light click-catcher, not a dark overlay: the app stays visible beside the result. */}
      <div className="v2-scrim light" onClick={onClose} />
      <div className="v2-drawer" role="dialog" aria-label={out.title} tabIndex={-1} ref={panelRef} style={{ outline: 'none' }}>
        <div className="dh">
          <span className="oic" style={{ width: 36, height: 36 }}><Icon name={out.status === 'failed' ? 'alert' : outputIcon(out.type)} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3>{out.status === 'running' ? 'Working on it…' : out.title}</h3>
            <div className="m">{out.type} · {timeAgo(out.createdAt)}{out.agentName ? ` · ${out.agentName}` : ''}{out.model ? ` · ${out.model}` : ''}</div>
          </div>
          <button className="btn g icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="dbody">
          {out.status === 'running' && !out.progress && <div style={{ display: 'flex', gap: 10, alignItems: 'center' }} className="muted"><span className="spin" />{out.agentName} is running <span className="mono">{out.command} {out.args}</span>. This usually takes 10–40 seconds.</div>}
          {out.status === 'running' && out.progress && (
            <div className="batchp">
              <div className="bp-h"><span className="spin" /><b>{out.agentName}</b> is working through {out.progress.label}: {out.progress.done} of {out.progress.total} done</div>
              <div className="bp-bar"><span style={{ width: `${Math.round(100 * out.progress.done / Math.max(1, out.progress.total))}%` }} /></div>
              {out.body && <Markdown text={out.body} ctx={{ compact: true }} />}
            </div>
          )}
          {out.status === 'done' && <SendAll instanceId={instanceId} out={out} edits={edits} onSent={(acted) => { setOut(o => ({ ...o, acted })); setSentAll(n => n + 1); }} />}
          {out.status === 'waiting' && <p className="muted">{out.body} Approve it from your approvals and the run will finish here.</p>}
          {out.status === 'failed' && (
            <div>
              <p style={{ color: '#ef6a6a', marginTop: 0 }}>{out.error || 'The run failed.'}</p>
              {out.steps?.length > 0 && <div className="steps">{out.steps.map((s, i) => (
                <div className="stp" key={i}><span className="n">{i + 1}</span><span style={{ flex: 1 }}>{s.label}</span><span className={`tag ${s.status === 'success' ? 'gr' : s.status === 'error' ? 'rd' : 'nt'}`}>{s.status}</span></div>
              ))}</div>}
            </div>
          )}
          {out.status === 'done' && <Markdown key={sentAll} text={out.body} ctx={{ instanceId, outputId: out.outputId, title: out.title, acted: out.acted, edits, onActed: (acted) => setOut(o => ({ ...o, acted })) }} />}
        </div>
        {out.status === 'done' && out.agentKey && (
          <form className="dchat" onSubmit={revise}>
            <textarea className="field" rows={1} value={ask} disabled={revising} onChange={e => setAsk(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) revise(e); }}
              placeholder={`Change this: "start at 3 pm", "go deeper on chapter 7", "make it shorter"…`} aria-label="Ask for a change to this result" />
            <button className="btn acc sm" disabled={!ask.trim() || revising}>{revising ? <span className="spin" /> : <Icon name="send" />}{revising ? 'Revising…' : 'Revise'}</button>
          </form>
        )}
        <div className="df">
          {out.status === 'done' && <>
            <button className="btn g sm" onClick={copy}><Icon name="copy" />Copy</button>
            <button className="btn g sm" onClick={download}><Icon name="download" />Download</button>
          </>}
          <button className="btn g sm" onClick={remove} title="Delete this output"><Icon name="trash" /></button>
          {out.command && out.status !== 'running' && <button className="btn w sm" style={{ marginLeft: 'auto' }} onClick={() => onRerun(out)}><Icon name="refresh" />{out.status === 'failed' ? 'Try again' : 'Regenerate'}</button>}
        </div>
      </div>
    </>
  );
}

export function PublishModal({ inst, onClose, onDone }) {
  const [name, setName] = useState(inst.name);
  const [tagline, setTagline] = useState(inst.tagline || '');
  const [vis, setVis] = useState(inst.published?.visibility || 'public');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await appsApi.publish(inst.instanceId, { name, tagline, visibility: vis });
      toast.success(vis === 'public' ? `${name} is live on Explore` : `${name} is published. Anyone with the link can add it.`);
      onDone();
    } catch (e) { toast.error(e.message); setBusy(false); }
  }
  return (
    <div className="v2-modal-w" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="v2-modal">
        <h3>{inst.published ? 'Update' : 'Publish'} {inst.name}</h3>
        <p>The structure, agents and commands are shared. Your files, outputs, data and connected accounts are not.</p>
        <div className="fld"><label className="lbl">Name</label><input className="field" value={name} onChange={e => setName(e.target.value)} maxLength={48} /></div>
        <div className="fld"><label className="lbl">One line about it</label><input className="field" value={tagline} onChange={e => setTagline(e.target.value)} maxLength={140} /></div>
        <div className="fld"><label className="lbl">Who can see it</label>
          <div className="vis">
            <button className={vis === 'public' ? 'on' : ''} onClick={() => setVis('public')}><b>Public</b>Anyone on Explore</button>
            <button className={vis === 'link' ? 'on' : ''} onClick={() => setVis('link')}><b>Link only</b>People with the link</button>
          </div></div>
        <div className="acts"><button className="btn g" onClick={onClose}>Cancel</button><button className="btn w" onClick={go} disabled={busy || !name.trim()}>{busy ? 'Publishing…' : inst.published ? 'Update' : 'Publish'}</button></div>
      </div>
    </div>
  );
}
