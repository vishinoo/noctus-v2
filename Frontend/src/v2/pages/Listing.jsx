/**
 * An app's details page — GitHub-style: owner / name, Like, Share, Add (or
 * Open once added); a banner with stats; About (the readme), Commands and
 * Agents tabs; a sidebar with who made it (and Follow), the app's details,
 * what it connects to and what you can upload.
 */
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Icon, AppTile } from '../lib/icons.jsx';
import { appsApi, fmtCount } from '../lib/appsApi.js';
import { Markdown } from '../lib/markdown.jsx';
import { peopleApi, Avatar } from '../lib/people.jsx';
import { FollowButton } from './Creator.jsx';

const INTEGRATION_LABEL = {
  gmail: 'Gmail', gcal: 'Google Calendar', gsheets: 'Google Sheets', gdrive: 'Google Drive', slack: 'Slack', hubspot: 'HubSpot',
  stripe: 'Stripe', shopify: 'Shopify', linkedin: 'LinkedIn', web: 'Web search', edgar: 'SEC EDGAR', scholar: 'Google Scholar',
  canvas: 'Canvas', zotero: 'Zotero', github: 'GitHub',
};

export function triggerText(t) {
  if (!t) return 'On command';
  if (t.type === 'upload') return 'When you upload';
  return t.schedule ? `On command · ${t.schedule.label}` : 'On command';
}

export default function Listing() {
  const { appId } = useParams();
  const navigate = useNavigate();
  const [app, setApp] = useState(null);
  const [tab, setTab] = useState('about');
  const [error, setError] = useState(null);
  const [creator, setCreator] = useState(null);

  useEffect(() => { appsApi.listing(appId).then(d => setApp(d.app)).catch(e => setError(e.message)); }, [appId]);
  useEffect(() => { if (app?.by) peopleApi.profile(app.by).then(setCreator).catch(() => setCreator(null)); }, [app?.by]);

  async function like() {
    try {
      const { liked } = await appsApi.like(appId);
      setApp(a => ({ ...a, liked, likes: a.likes + (liked ? 1 : -1) }));
    } catch (e) { toast.error(e.message); }
  }
  function share() {
    navigator.clipboard?.writeText(`${window.location.origin}/explore/${appId}`).then(() => toast.success('Link copied'), () => toast.error('Couldn’t copy'));
  }

  if (error) return <div className="page"><div className="empty">{error}</div></div>;
  if (!app) return <div className="page"><div className="empty">Loading…</div></div>;

  const tabs = [['about', 'About'], ['commands', 'Commands', app.commands.length], ['agents', 'Agents', app.agents.length]];
  return (
    <div>
      <div className="dbar">
        <button className="btn g icon" onClick={() => navigate(-1)} aria-label="Back"><Icon name="back" /></button>
        <div className="path"><AppTile app={app} /><Link className="o" to={`/u/${app.by}`}>@{app.by}</Link><span className="o">/</span><b>{app.name}</b><span className="pill">{app.visibility === 'link' ? 'Link only' : 'Public'}</span></div>
        <div className="acts">
          <div className={`cnt${app.liked ? ' on' : ''}`}><button onClick={like}><Icon name="heart" />{app.liked ? 'Liked' : 'Like'}</button><span>{fmtCount(app.likes)}</span></div>
          <button className="btn g" onClick={share}><Icon name="share" />Share</button>
          {app.addedInstanceId
            ? <button className="btn w" onClick={() => navigate(`/apps/${app.addedInstanceId}`)}>Open</button>
            : <button className="btn w" onClick={() => navigate(`/build?add=${app.id}`)}><Icon name="plus" />Add</button>}
        </div>
      </div>

      <div className="hero">
        <div className="bg" style={{ background: `linear-gradient(120deg, ${app.tint}dd, ${app.tint}55 70%, ${app.tint}22)` }}>
          <AppTile app={app} size="lg" />
          <div><h1>{app.name}</h1><div className="tl">{app.tagline}</div></div>
        </div>
        <div className="kpis">
          <div className="kpi"><div className="l">Adds</div><div className="v">{fmtCount(app.adds)}</div></div>
          <div className="kpi"><div className="l">Likes</div><div className="v">{fmtCount(app.likes)}</div></div>
          <div className="kpi"><div className="l">Runs</div><div className="v">{fmtCount(app.runs)}</div></div>
          <div className="kpi"><div className="l">Agents</div><div className="v">{app.agents.length}</div></div>
        </div>
      </div>

      <div className="dgrid">
        <div>
          <div className="tabs">
            {tabs.map(([k, l, c]) => <button key={k} className={`tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}{c !== undefined && <span className="c">{c}</span>}</button>)}
          </div>
          {tab === 'about' && <div style={{ padding: '18px 2px' }}><Markdown text={app.readme || app.tagline} /></div>}
          {tab === 'commands' && (
            <>
              <div className="card" style={{ marginTop: 14, overflow: 'hidden' }}>
                <table className="tbl cmdtbl"><thead><tr><th>Command</th><th>What it does</th><th>Example</th></tr></thead>
                  <tbody>{app.commands.map(c => <tr key={c.name}><td>{c.name} <span className="dim">{c.args}</span></td><td>{c.description}</td><td className="ex">{c.example}</td></tr>)}</tbody></table>
              </div>
              <p className="dim" style={{ fontSize: 12, marginTop: 8 }}>Type <span className="mono">/</span> in the app&rsquo;s command bar, or ask Indy in plain words.</p>
            </>
          )}
          {tab === 'agents' && (
            <div style={{ marginTop: 14 }}>
              {app.agents.map(a => (
                <div key={a.key} className="card" style={{ padding: '12px 14px', marginBottom: 8, display: 'flex', gap: 12, alignItems: 'center' }}>
                  <span className="oic"><Icon name="bot" /></span>
                  <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 700 }}>{a.name}</div><div className="muted" style={{ fontSize: 12.5 }}>{a.role}</div></div>
                  <div style={{ textAlign: 'right', fontSize: 11.5 }} className="dim"><div>{a.tools.join(' · ')}</div><div>{triggerText(a.trigger)}</div></div>
                </div>
              ))}
              <p className="dim" style={{ fontSize: 12 }}>After adding, open Settings to change models, schedules, instructions, or the workflow itself.</p>
            </div>
          )}
        </div>
        <aside className="lx-side">
          <div className="card lx-blk lx-creator">
            <Link to={`/u/${app.by}`} className="lx-who">
              <Avatar profile={creator?.profile || { handle: app.by }} size={40} />
              <span className="lx-wn"><b>{creator?.profile?.name || `@${app.by}`}</b><span>@{app.by}</span></span>
            </Link>
            {creator && !creator.isMe && <FollowButton size="sm" handle={app.by} following={creator.following} onChange={f => setCreator(c => ({ ...c, following: f }))} />}
            {creator?.profile?.bio && <p className="lx-bio">{creator.profile.bio}</p>}
          </div>

          <div className="card lx-blk">
            <h4>About this app</h4>
            <dl className="lx-facts">
              <div><dt>Category</dt><dd>{app.category}</dd></div>
              <div><dt>Agents</dt><dd>{app.agents.length}</dd></div>
              <div><dt>Commands</dt><dd>{app.commands.length}</dd></div>
              <div><dt>Uploads</dt><dd>{app.uploads.length} kind{app.uploads.length === 1 ? '' : 's'}</dd></div>
              {app.updatedAt && <div><dt>Updated</dt><dd>{new Date(app.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</dd></div>}
              {app.basedOn && <div><dt>Based on</dt><dd><Link to={`/explore/${app.basedOn.id}`}>{app.basedOn.name}</Link></dd></div>}
              <div><dt>Visibility</dt><dd>{app.builtin ? 'Made by Noctus' : app.visibility === 'link' ? 'Anyone with the link' : 'Public'}</dd></div>
            </dl>
          </div>

          {app.integrations.length > 0 && (
            <div className="card lx-blk">
              <h4>Connects to</h4>
              <div className="chips">{app.integrations.map(k => <span key={k} className="ichip">{INTEGRATION_LABEL[k] || k}</span>)}</div>
            </div>
          )}

          {app.uploads.length > 0 && (
            <div className="card lx-blk">
              <h4>You can upload</h4>
              <ul className="lx-uploads">{app.uploads.map(u => (
                <li key={u.key}><span className="t">{u.label}</span><span className="x">{(u.exts || []).map(e => <i key={e}>{e.toUpperCase()}</i>)}</span></li>
              ))}</ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
