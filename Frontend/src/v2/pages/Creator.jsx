/**
 * A creator's public page, /u/:handle: their picture, name, bio and accent
 * colour, a Follow button, and every app they've published. Follower counts
 * are recorded but deliberately not shown.
 */
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Icon } from '../lib/icons.jsx';
import { peopleApi, Avatar, DEFAULT_ACCENT } from '../lib/people.jsx';
import { AppCard } from './Home.jsx';

export function FollowButton({ handle, following, onChange, size = '' }) {
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      const r = await peopleApi.follow(handle, !following);
      onChange(r.following);
      if (r.following) toast.success(`Following @${handle}. Their apps show first in Explore.`);
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  };
  return (
    <button className={`btn ${following ? 'g' : 'acc'} ${size}`} onClick={toggle} disabled={busy} aria-pressed={following}>
      {following ? <><Icon name="check" />Following</> : <><Icon name="plus" />Follow</>}
    </button>
  );
}

export default function Creator() {
  const { handle } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    setData(null); setError(null);
    peopleApi.profile(handle).then(setData).catch(e => setError(e.message));
  }, [handle]);

  if (error) return <div className="page"><div className="empty">{error}</div></div>;
  if (!data) return <div className="page"><div className="empty">Loading…</div></div>;
  const { profile: p, apps } = data;
  const accent = p.accent || DEFAULT_ACCENT;

  return (
    <div className="page creator" style={{ '--app-accent': accent }}>
      <div className="cr-head">
        <div className="cr-bg" aria-hidden="true" />
        <div className="cr-row">
          <Avatar profile={p} size={96} className="cr-av" />
          <div className="cr-id">
            <h1>{p.name || `@${p.handle}`}{p.builtin && <span className="pill">Built-in</span>}</h1>
            {p.name && <div className="cr-h">@{p.handle}</div>}
            {p.bio && <p className="cr-bio">{p.bio}</p>}
          </div>
          <div className="cr-acts">
            {data.isMe
              ? <button className="btn g" onClick={() => navigate('/settings?section=profile')}><Icon name="pen" />Edit profile</button>
              : <FollowButton handle={p.handle} following={data.following} onChange={f => setData(d => ({ ...d, following: f }))} />}
          </div>
        </div>
      </div>

      <div className="sec-h"><h2>Published apps · {apps.length}</h2></div>
      {apps.length ? (
        <div className="cards">{apps.map(a => <AppCard key={a.id} app={a} to={`/explore/${a.id}`} />)}</div>
      ) : (
        <div className="card cr-empty">
          <span className="oic"><Icon name="upload" /></span>
          <div>{data.isMe ? <>You haven’t published an app yet. Open one of your apps and press <b>Publish</b>.</> : <>@{p.handle} hasn’t published anything yet.</>}</div>
        </div>
      )}
    </div>
  );
}
