/**
 * The Noctus 2 app shell. Same shape as the original sidebar: who you are at
 * the top (with a menu), the main pages, a Recent list of your apps, then
 * Build App / Publish / Settings split off at the bottom.
 */
import React, { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useStore } from '../../lib/store.js';
import { logout } from '../../lib/supabase.js';
import { Icon, AppTile } from '../lib/icons.jsx';
import { useV2 } from '../lib/v2store.js';
import { peopleApi, Avatar } from '../lib/people.jsx';
import { useCredits, fmtCredits, creditsApi } from '../lib/credits.js';
import { appsApi } from '../lib/appsApi.js';
import Indy from './Indy.jsx';
import UndoKeys from './UndoKeys.jsx';
import { AboutYouAsk } from './AboutYou.jsx';

/** One app in the Recent list, with a ⋯ menu: settings, or delete it. */
function RecentApp({ app }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { refreshMyApps } = useV2();
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [pos, setPos] = useState(null);   // the list scrolls, so the menu is placed on the window
  const ref = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) { setMenu(false); setConfirm(false); } };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);
  async function remove() {
    try {
      await appsApi.remove(app.instanceId);
      toast.success(`${app.name} deleted`);
      setMenu(false);
      await refreshMyApps();
      if (pathname.startsWith(`/apps/${app.instanceId}`)) navigate('/apps');
    } catch (e) { toast.error(e.message); }
  }
  return (
    <div className={`rec${menu ? ' menu-open' : ''}`} ref={ref}>
      <NavLink to={`/apps/${app.instanceId}`} className={({ isActive }) => isActive ? 'on' : ''}>
        <AppTile app={app} /><span className="nm">{app.name}</span>
      </NavLink>
      <button className="more" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 190) }); setMenu(m => !m); setConfirm(false); }} aria-label={`More for ${app.name}`}><Icon name="dots" /></button>
      {menu && pos && (
        <div className="v2-dd rec-dd" style={{ position: 'fixed', top: pos.top, left: pos.left }}>
          <button onClick={() => { setMenu(false); navigate(`/apps/${app.instanceId}?settings=1`); }}>Settings</button>
          <button onClick={() => { setMenu(false); navigate(`/apps/${app.instanceId}?settings=sharing`); }}>Rename or publish</button>
          {confirm
            ? <button className="danger" onClick={remove}>Delete {app.name} for good</button>
            : <button className="danger" onClick={() => setConfirm(true)}>Delete app…</button>}
        </div>
      )}
    </div>
  );
}

function Nav({ to, icon, children, end }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `v2-nav-btn${isActive ? ' on' : ''}`}>
      <Icon name={icon} />{children}
    </NavLink>
  );
}

export default function Shell() {
  const user = useStore(s => s.user);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { myApps, refreshMyApps } = useV2();
  const [dd, setDd] = useState(false);
  const ddRef = useRef(null);
  // The public profile: picture, name and handle for the menu. Re-read on navigation so a save in Settings shows up.
  const [me, setMe] = useState(null);
  useEffect(() => { peopleApi.me().then(d => setMe(d.profile)).catch(() => {}); }, [pathname]);
  // Credits left, refreshed as you move around (runs and builds spend them).
  const { state: credits, refresh: refreshCredits } = useCredits();
  useEffect(() => { refreshCredits(); }, [pathname, refreshCredits]);
  // Red under 10% of the month's credits; out (under half a credit) offers a top-up or an upgrade.
  const low = credits && credits.balance.total < credits.plan.monthlyCredits * 0.1;
  const out = credits && credits.balance.total < 0.5;
  const [buying, setBuying] = useState(false);
  async function topUp() {
    setBuying(true);
    try { const r = await creditsApi.topup(1); if (r.url) window.location.href = r.url; }
    catch (e) { toast.error(e.message); setBuying(false); }
  }

  useEffect(() => { refreshMyApps(); }, [refreshMyApps]);
  useEffect(() => {
    const close = (e) => { if (ddRef.current && !ddRef.current.contains(e.target)) setDd(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const shownName = me?.name || user?.name || '';
  const first = (shownName && !shownName.includes('@') ? shownName : 'You').split(' ')[0];

  async function signOut() {
    await logout();
    navigate('/auth');
    toast.success('Signed out');
  }

  return (
    <div className="v2 v2-shell">
      <aside className="v2-rail">
        <div className="v2-user" ref={ddRef}>
          <button className="v2-user-btn" onClick={() => setDd(v => !v)}>
            {me ? <Avatar profile={me} size={28} className="v2-av" /> : <span className="v2-av">{user?.avatar ? <img src={user.avatar} alt="" /> : first[0]?.toUpperCase()}</span>}
            <span style={{ minWidth: 0 }}><div className="n">{first}</div><div className="s">{user?.plan && user.plan !== 'free' ? `${user.plan[0].toUpperCase()}${user.plan.slice(1)} plan` : 'Free plan'}</div></span>
            <Icon name="down" size={12} style={{ marginLeft: 'auto', color: 'var(--v-dim)' }} />
          </button>
          {dd && (
            <div className="v2-dd">
              <button onClick={() => { setDd(false); navigate(me ? `/u/${me.handle}` : '/settings?section=profile'); }}>Your profile</button>
              <button onClick={() => { setDd(false); navigate('/settings'); }}>Settings</button>
              <button onClick={() => { setDd(false); navigate('/settings?section=integrations'); }}>Integrations</button>
              <button className="danger" onClick={signOut}>Sign out</button>
            </div>
          )}
        </div>

        <nav className="v2-nav">
          <Nav to="/home" icon="home">Home</Nav>
          <Nav to="/life" icon="sun">Today</Nav>
          <Nav to="/explore" icon="search">Explore</Nav>
          <Nav to="/apps" icon="apps" end>My Apps</Nav>
        </nav>

        <div className="v2-rail-h">Recent</div>
        <div className="v2-recent">
          {myApps.length ? myApps.slice(0, 8).map(a => <RecentApp key={a.instanceId} app={a} />)
            : <div className="v2-rail-empty">Apps you build or add show up here.</div>}
        </div>

        {credits && (
          <div className={`v2-credits${low ? ' low' : ''}`}>
            <NavLink to="/settings?section=billing" className="cr-bar" title={`${credits.plan.name} plan · ${fmtCredits(credits.balance.total)} credits left`}
              aria-label={`${fmtCredits(credits.balance.total)} credits left. Open billing`}>
              <span className="bar"><i style={{ width: `${Math.max(0, Math.min(100, (credits.balance.total / credits.plan.monthlyCredits) * 100))}%` }} /></span>
            </NavLink>
            {out && (
              <div className="cr-out">
                <button className="btn w sm" onClick={topUp} disabled={buying}>{buying ? 'Opening…' : 'Add credits'}</button>
                <NavLink to="/settings?section=billing" className="btn g sm">Upgrade</NavLink>
              </div>
            )}
          </div>
        )}
        <div className="v2-nav-sep">
          <button className="v2-nav-btn" onClick={() => navigate('/home?focus=1')}><Icon name="spark" />Build App<span className="ai">AI</span></button>
          <Nav to="/publish" icon="upload">Publish</Nav>
          <Nav to="/settings" icon="cog">Settings</Nav>
        </div>
      </aside>

      <main className="v2-main" id="v2-main">
        {/* Keyed by route so each page fades in. */}
        <div className="v2-page-in" key={pathname}><Outlet /></div>
      </main>
      <Indy />
      <UndoKeys />
      <AboutYouAsk />
    </div>
  );
}
