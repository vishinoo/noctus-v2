/** Everything you've built or added. */
import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon, AppTile } from '../lib/icons.jsx';
import { timeAgo } from '../lib/appsApi.js';
import { useV2 } from '../lib/v2store.js';

export default function MyApps() {
  const navigate = useNavigate();
  const { myApps, myAppsLoaded, refreshMyApps } = useV2();
  useEffect(() => { refreshMyApps(); }, [refreshMyApps]);
  return (
    <div className="page">
      <div className="page-h">
        <div><h1>My Apps</h1><p>Everything you&rsquo;ve built or added. Each one keeps its own files, outputs and agents.</p></div>
        <button className="btn w" onClick={() => navigate('/home?focus=1')}><Icon name="plus" />Build App</button>
      </div>
      <div className="cards">
        {myApps.map(a => (
          <Link key={a.instanceId} className="card acard" to={`/apps/${a.instanceId}`}>
            <div className="top"><AppTile app={a} size="md" /><div style={{ minWidth: 0 }}><div className="t">{a.name}</div><div className="a">{a.published ? (a.published.visibility === 'public' ? 'Published' : 'Shared by link') : 'Private'} · {timeAgo(a.lastActivity)}</div></div></div>
            <p>{a.tagline}</p>
            <div className="stats"><span><Icon name="file" />{a.outputs} outputs</span><span><Icon name="bot" />{a.agentsOn} on</span></div>
          </Link>
        ))}
        <button className="card acard new" onClick={() => navigate('/home?focus=1')}><Icon name="plus" size={20} />Build a new app</button>
      </div>
      {myAppsLoaded && !myApps.length && <p className="dim" style={{ marginTop: 14 }}>Nothing yet. Build one from a sentence, or add one from <Link to="/explore">Explore</Link>.</p>}
    </div>
  );
}
