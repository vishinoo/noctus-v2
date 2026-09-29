/**
 * Explore — apps people built and published, four across, with filters.
 * Apps from creators you follow get their own row at the top.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { appsApi } from '../lib/appsApi.js';
import { AppCard } from './Home.jsx';
import { peopleApi } from '../lib/people.jsx';

export default function Explore() {
  const [apps, setApps] = useState(null);
  const [filter, setFilter] = useState('All');
  const [q, setQ] = useState('');
  const [error, setError] = useState(null);
  const [followed, setFollowed] = useState([]);

  useEffect(() => {
    appsApi.catalog().then(d => setApps(d.apps)).catch(e => setError(e.message));
    peopleApi.following().then(d => setFollowed(d.handles.map(h => h.toLowerCase()))).catch(() => {});
  }, []);
  const cats = useMemo(() => ['All', ...new Set((apps || []).map(a => a.category))], [apps]);
  const shown = (apps || [])
    .filter(a => filter === 'All' || a.category === filter)
    .filter(a => !q.trim() || `${a.name} ${a.tagline} ${a.by}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => b.adds - a.adds);
  const fromFollowed = shown.filter(a => followed.includes(String(a.by).toLowerCase()));

  return (
    <div className="page">
      <div className="page-h">
        <div><h1>Explore</h1><p>AI apps people built for themselves and published. Add one and it&rsquo;s yours to change.</p></div>
        <input className="field" style={{ maxWidth: 260 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search apps" />
      </div>
      <div className="chips" style={{ marginTop: 14 }}>
        {cats.map(c => <button key={c} className={`chip${filter === c ? ' on' : ''}`} onClick={() => setFilter(c)}>{c}</button>)}
      </div>
      {error && <div className="empty">{error}</div>}
      {!apps && !error && <div className="empty">Loading…</div>}
      {fromFollowed.length > 0 && <>
        <div className="sec-h"><h2>From creators you follow</h2></div>
        <div className="cards">{fromFollowed.map(a => <AppCard key={a.id} app={a} to={`/explore/${a.id}`} />)}</div>
        <div className="sec-h"><h2>Everything</h2></div>
      </>}
      <div className="cards">
        {shown.map(a => <AppCard key={a.id} app={a} to={`/explore/${a.id}`} />)}
      </div>
      {apps && !shown.length && <div className="empty">Nothing matches that yet.</div>}
    </div>
  );
}
