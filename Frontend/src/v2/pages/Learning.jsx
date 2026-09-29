/**
 * What Noctus has learned (admins): per kind of app, which generated
 * features go with apps people keep using, which get removed or ignored,
 * where people keep having to fix things, and the generator rules waiting
 * for review. Knobs live in Backend/learning/config.js.
 */
import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../lib/api.js';
import { Icon } from '../lib/icons.jsx';

const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const signed = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`;

function Bar({ value, tone }) {
  return <span className={`lr-bar ${tone || ''}`}><i style={{ width: `${Math.max(2, Math.min(100, Math.abs(value) * 100))}%` }} /></span>;
}

function FeatureRow({ f, minApps }) {
  const thin = f.n < minApps;
  return (
    <div className={`lr-row${thin ? ' thin' : ''}`} title={thin ? `Only ${f.n} apps so far; a verdict needs ${minApps}.` : undefined}>
      <div className="grow">
        <div className="t">{f.label}</div>
        <div className="m">{f.n} apps · {f.data?.removed ? `removed ${f.data.removed}× · ` : ''}{f.data?.added ? `added ${f.data.added}× · ` : ''}{f.data?.used ? `used often in ${f.data.used} · ` : ''}score {pct(f.mean)}</div>
      </div>
      <Bar value={f.lift} tone={f.lift >= 0 ? 'gr' : 'rd'} />
      <span className={`lr-lift ${f.lift >= 0 ? 'gr' : 'rd'}`}>{signed(f.lift)}</span>
    </div>
  );
}

function RuleCard({ r, onChange }) {
  const [text, setText] = useState(r.text);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(r.text), [r.text]);
  const act = async (fn, done) => {
    setBusy(true);
    try { const { data } = await fn(); onChange(data.rule); if (done) toast.success(done); }
    catch (e) { toast.error(e.response?.data?.error || e.message); }
    finally { setBusy(false); }
  };
  const ev = r.evidence || {};
  return (
    <div className={`lr-rule ${r.polarity}`}>
      <div className="lr-rh">
        <span className={`tag ${r.polarity === 'prefer' ? 'gr' : r.polarity === 'avoid' ? 'rd' : 'am'}`}>{r.polarity}</span>
        <span className="k">{r.kind}</span>
        <span className="ev">{ev.n ?? '?'} apps{ev.lift != null ? ` · ${signed(ev.lift)}` : ''}{ev.frictionRate ? ` · edited in ${pct(ev.frictionRate)}` : ''}</span>
      </div>
      {r.status === 'proposed'
        ? <textarea className="field" rows={3} value={text} onChange={e => setText(e.target.value)} aria-label="Rule text" />
        : <p>{r.text}</p>}
      {(ev.rewrites || []).length > 0 && r.status === 'proposed' && (
        <details className="lr-ex"><summary>What people added when they rewrote it ({ev.rewrites.length})</summary>
          <ul>{ev.rewrites.map((x, i) => <li key={i}>{x}</li>)}</ul></details>
      )}
      <div className="lr-ra">
        {r.status === 'proposed' ? <>
          <button className="btn w sm" disabled={busy} onClick={() => act(() => api.patch(`/learning/rules/${encodeURIComponent(r.id)}`, { status: 'approved', text }), 'Approved. New apps follow it now.')}>Approve</button>
          <button className="btn g sm" disabled={busy} onClick={() => act(() => api.patch(`/learning/rules/${encodeURIComponent(r.id)}`, { status: 'rejected' }), 'Rejected')}>Reject</button>
          <button className="btn g sm" disabled={busy} onClick={() => act(() => api.post(`/learning/rules/${encodeURIComponent(r.id)}/draft`), 'Drafted. Review it, then approve.')} title="Ask the model to turn this pattern into a concrete rule">
            <Icon name="spark" />Draft with AI</button>
        </> : (
          <button className="btn g sm" disabled={busy} onClick={() => act(() => api.patch(`/learning/rules/${encodeURIComponent(r.id)}`, { status: 'proposed' }))}>Move back to review</button>
        )}
      </div>
    </div>
  );
}

export default function Learning() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState('all');
  const [running, setRunning] = useState(false);
  const [tab, setTab] = useState('proposed');

  const load = () => api.get('/learning/insights').then(r => { setData(r.data); setError(null); })
    .catch(e => setError(e.response?.data?.error || e.message));
  useEffect(() => { load(); }, []);

  const run = async () => {
    setRunning(true);
    try {
      const { data: r } = await api.post('/learning/run');
      toast.success(`Learned from ${r.scoredApps} apps · ${r.newRules} new rule${r.newRules === 1 ? '' : 's'} to review`);
      await load();
    } catch (e) { toast.error(e.response?.data?.error || e.message); }
    finally { setRunning(false); }
  };

  const view = useMemo(() => {
    if (!data) return null;
    const fs = data.features.filter(f => f.kind === kind);
    // Win/lose lists are about which widgets and agents to generate; sizes show up as friction.
    const known = fs.filter(f => f.n >= data.config.minApps && !/@\d$/.test(f.feature));
    return {
      winners: known.filter(f => f.lift >= data.config.minLift).sort((a, b) => b.lift - a.lift).slice(0, 10),
      losers: known.filter(f => f.lift <= -data.config.minLift).sort((a, b) => a.lift - b.lift).slice(0, 10),
      friction: fs.filter(f => f.n >= data.config.friction.minApps && f.data?.frictionRate >= data.config.friction.minRate)
        // A widget's resizes are shown on its size variant ("ring 1 column wide → 2"), not twice.
        .filter((f, _, list) => !/^widget:[a-z]+$/.test(f.feature) || !list.some(g => g.feature.startsWith(`${f.feature}@`) && Object.keys(g.data?.resizedTo || {}).length))
        .sort((a, b) => b.data.frictionRate - a.data.frictionRate).slice(0, 10),
      emerging: fs.filter(f => f.n > 0 && f.n < data.config.minApps && !/@\d$/.test(f.feature)).sort((a, b) => b.n - a.n).slice(0, 6),
    };
  }, [data, kind]);

  if (error) return <div className="page"><div className="empty">{error}</div></div>;
  if (!data) return <div className="page"><div className="empty">Loading…</div></div>;

  const all = data.kinds.reduce((a, k) => ({ apps: a.apps + k.apps, sum: a.sum + (k.average || 0) * k.apps }), { apps: 0, sum: 0 });
  const kinds = [{ kind: 'all', apps: all.apps, average: all.apps ? all.sum / all.apps : null }, ...data.kinds];
  const current = kinds.find(k => k.kind === kind) || kinds[0];
  const rules = data.rules.filter(r => r.status === tab && (kind === 'all' || r.kind === kind || r.kind === 'all'));
  const setRule = (rule) => setData(d => ({ ...d, rules: d.rules.map(r => r.id === rule.id ? rule : r) }));
  const proposedCount = data.rules.filter(r => r.status === 'proposed').length;

  return (
    <div className="page lr">
      <div className="lr-head">
        <div className="grow">
          <h1>What Noctus has learned</h1>
          <p>Which generated dashboards and agents people keep using, by kind of app. The app builder reads this before designing every new app.</p>
        </div>
        <div className="lr-hm">{data.updatedAt ? `Updated ${new Date(data.updatedAt).toLocaleString()}` : 'Not run yet'}</div>
        <button className="btn w" onClick={run} disabled={running}><Icon name="refresh" />{running ? 'Learning…' : 'Run now'}</button>
      </div>

      <div className="lr-kinds" role="tablist" aria-label="Kind of app">
        {kinds.map(k => (
          <button key={k.kind} role="tab" aria-selected={kind === k.kind} className={`lr-kind${kind === k.kind ? ' on' : ''}`} onClick={() => setKind(k.kind)}>
            <span className="n">{k.kind}</span><span className="c">{k.apps} apps · {pct(k.average)}</span>
          </button>
        ))}
      </div>

      <div className="lr-grid">
        <div className="card panel lr-score">
          <div className="ph"><h3>{kind === 'all' ? 'All apps' : `${kind[0].toUpperCase()}${kind.slice(1)} apps`}</h3><small>average success</small></div>
          <div className="pb">
            <div className="lr-big">{pct(current.average)}</div>
            {current.parts && Object.entries(current.parts).map(([p, v]) => (
              <div className="lr-part" key={p}><span>{p}</span><Bar value={v || 0} /><b>{pct(v)}</b></div>
            ))}
            <div className="lr-note">Success blends retention ({pct(data.config.weights.retention)}), consistency ({pct(data.config.weights.consistency)}) and engagement ({pct(data.config.weights.engagement)}). A verdict needs {data.config.minApps} apps and a {pct(data.config.minLift)} difference. {pct(data.config.exploreRate)} of builds still try the losers.</div>
          </div>
        </div>
        <div className="card panel">
          <div className="ph"><h3>Works</h3><small>generated more</small></div>
          <div className="pb">{view.winners.length ? view.winners.map(f => <FeatureRow key={f.feature} f={f} minApps={data.config.minApps} />)
            : <div className="empty">Nothing clear yet. Verdicts appear once {data.config.minApps} apps of this kind have been used for a week.</div>}</div>
        </div>
        <div className="card panel">
          <div className="ph"><h3>Doesn’t work</h3><small>left out of new apps</small></div>
          <div className="pb">{view.losers.length ? view.losers.map(f => <FeatureRow key={f.feature} f={f} minApps={data.config.minApps} />)
            : <div className="empty">No clear losers yet.</div>}</div>
        </div>
        <div className="card panel">
          <div className="ph"><h3>Friction</h3><small>people keep changing it</small></div>
          <div className="pb">{view.friction.length ? view.friction.map(f => (
            <div className="lr-row" key={f.feature}>
              <div className="grow"><div className="t">{f.label}</div>
                <div className="m">edited in {pct(f.data.frictionRate)} of {f.n} apps{Object.keys(f.data.resizedTo || {}).length ? ` · resized to ${Object.entries(f.data.resizedTo).map(([c, n]) => `${c} col (${n})`).join(', ')}` : ''}</div></div>
              <Bar value={f.data.frictionRate} tone="am" />
            </div>)) : <div className="empty">Nothing people keep fixing. Good.</div>}
            {view.emerging.length > 0 && <>
              <div className="lr-sub">Still gathering evidence</div>
              {view.emerging.map(f => <FeatureRow key={f.feature} f={f} minApps={data.config.minApps} />)}
            </>}
          </div>
        </div>
      </div>

      <div className="card panel lr-rules">
        <div className="ph">
          <h3>Generator rules</h3>
          <div className="lr-tabs">
            {['proposed', 'approved', 'rejected'].map(t => (
              <button key={t} className={`btn ${tab === t ? 'w' : 'g'} sm`} onClick={() => setTab(t)}>
                {t === 'proposed' ? `To review${proposedCount ? ` (${proposedCount})` : ''}` : t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="pb lr-rlist">
          {rules.length ? rules.map(r => <RuleCard key={r.id} r={r} onChange={setRule} />)
            : <div className="empty">{tab === 'proposed' ? 'Nothing to review. Strong patterns show up here after a learning run.' : `No ${tab} rules${kind === 'all' ? '' : ` for ${kind} apps`}.`}</div>}
        </div>
      </div>
    </div>
  );
}
