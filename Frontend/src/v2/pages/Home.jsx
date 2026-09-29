/**
 * The launcher: "What are you trying to accomplish?" — describe an app, or
 * start from a /slash template. Also where you pick up recent apps and see
 * what's popular on Explore.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Icon, AppTile } from '../lib/icons.jsx';
import { appsApi, fmtCount } from '../lib/appsApi.js';
import { useV2 } from '../lib/v2store.js';

const EXAMPLE = 'Every Monday, research the companies I follow, analyze their earnings, compare valuation changes, and send me a briefing.';

export function AppCard({ app, onClick, to }) {
  const inner = (
    <>
      <div className="top"><AppTile app={app} size="md" /><div style={{ minWidth: 0 }}><div className="t">{app.name}</div><div className="a">{app.by === 'noctus' && <img className="byav" src="/noctus_avatar.png" alt="" />}@{app.by}</div></div></div>
      <p>{app.tagline}</p>
      <div className="stats">
        <span><Icon name="plus" />{fmtCount(app.adds)}</span>
        <span><Icon name="heart" />{fmtCount(app.likes)}</span>
        <span className="tag nt">{app.category}</span>
      </div>
    </>
  );
  return to ? <Link className="card acard" to={to}>{inner}</Link> : <button className="card acard" onClick={onClick}>{inner}</button>;
}

export default function Home() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { myApps } = useV2();
  const [text, setText] = useState('');
  const [popular, setPopular] = useState([]);
  const ref = useRef(null);

  useEffect(() => {
    appsApi.catalog().then(d => setPopular([...d.apps].sort((a, b) => b.adds - a.adds).slice(0, 6))).catch(() => {});
  }, []);
  useEffect(() => { if (params.get('focus')) ref.current?.focus(); }, [params]);

  // The box is for describing an app; templates live on Explore.
  function submit() {
    const v = text.trim();
    if (!v) return;
    navigate(`/build?prompt=${encodeURIComponent(v)}`);
  }
  function typeExample() {
    let i = 0;
    ref.current?.focus();
    const t = () => { i += 2; setText(EXAMPLE.slice(0, i)); if (i < EXAMPLE.length) setTimeout(t, 12); };
    t();
  }

  return (
    <div className="launch">
      <h1>What are you trying to accomplish?</h1>
      <p className="lede">Describe it and Noctus builds an AI app that remembers your work, uses your tools and keeps running after you close the tab.</p>
      <div className="card ask">
        <textarea ref={ref} rows={2} value={text} placeholder="Describe what you want to get done…"
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} />
        <div className="ask-bar">
          <span className="hint">Try <b onClick={typeExample}>the Monday earnings briefing</b></span>
          <button className="btn w" disabled={!text.trim()} onClick={submit}>Build App <Icon name="chev" /></button>
        </div>
      </div>

      {myApps.length > 0 && (
        <>
          <div className="sec-h"><h2>Continue</h2><Link to="/apps">All apps →</Link></div>
          <div className="tpls">
            {myApps.slice(0, 3).map(a => (
              <Link key={a.instanceId} className="card tpl" to={`/apps/${a.instanceId}`}>
                <AppTile app={a} size="md" />
                <span className="grow"><div style={{ fontWeight: 650 }}>{a.name}</div><div className="d">{a.outputs} outputs · {a.agentsOn} agents on</div></span>
              </Link>
            ))}
          </div>
        </>
      )}

      {popular.length > 0 && (
        <>
          <div className="sec-h"><h2>Start from a template</h2><Link to="/explore">All templates on Explore →</Link></div>
          <div className="cards" style={{ marginTop: 0 }}>
            {popular.map(a => <AppCard key={a.id} app={a} to={`/explore/${a.id}`} />)}
          </div>
        </>
      )}
    </div>
  );
}
