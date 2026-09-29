/**
 * Publish — the apps you've shared, and the private ones you could share.
 * Publishing itself happens from each app's Publish button.
 */
import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Icon, AppTile } from '../lib/icons.jsx';
import { appsApi, fmtCount } from '../lib/appsApi.js';
import { useV2 } from '../lib/v2store.js';

export default function Publish() {
  const navigate = useNavigate();
  const { myApps } = useV2();
  const [p, setP] = useState(null);
  useEffect(() => { appsApi.profile().then(({ profile }) => setP(profile)).catch(e => toast.error(e.message)); }, []);
  const unpublished = myApps.filter(a => !a.published);

  return (
    <div className="page">
      <div className="sec-h" style={{ marginTop: 0 }}><h2>Published{p ? ` · ${p.published.length}` : ''}</h2></div>
      {p?.published.length ? (
        <div className="cards">{p.published.map(a => (
          <Link key={a.id} className="card acard" to={`/explore/${a.id}`}>
            <div className="top"><AppTile app={a} size="md" /><div><div className="t">{a.name}</div><div className="a">@{a.by} · {a.visibility === 'link' ? 'Link only' : 'Public'}</div></div></div>
            <p>{a.tagline}</p>
            <div className="stats"><span><Icon name="plus" />{fmtCount(a.adds)}</span><span><Icon name="heart" />{fmtCount(a.likes)}</span><span className="pill" style={{ marginLeft: 'auto' }}><span className="d" />Live</span></div>
          </Link>))}</div>
      ) : (
        <div className="card" style={{ padding: 22, display: 'flex', alignItems: 'center', gap: 16 }}>
          <span className="oic" style={{ width: 40, height: 40 }}><Icon name="upload" /></span>
          <div style={{ flex: 1 }}><div style={{ fontWeight: 700 }}>Nothing published yet</div><div className="muted" style={{ fontSize: 13 }}>Open one of your apps and hit Publish. Your files and accounts stay private.</div></div>
        </div>
      )}
      {unpublished.length > 0 && (
        <div className="card panel" style={{ marginTop: 12 }}>
          <div className="ph"><h3>Ready to publish <small>private apps you could share</small></h3></div>
          <div className="pb">{unpublished.map(a => (
            <div className="li" key={a.instanceId}><AppTile app={a} /><div className="grow"><div className="t">{a.name}</div><div className="m">{a.outputs} outputs · {a.agentsOn} agents on</div></div>
              <button className="btn g sm" onClick={() => navigate(`/apps/${a.instanceId}`)}>Open</button></div>))}</div>
        </div>
      )}
    </div>
  );
}
