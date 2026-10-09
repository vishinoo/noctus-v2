/**
 * Settings — everything about your account in one place: your profile, the
 * services you've connected, billing, appearance and the account itself.
 * /settings?section=profile|integrations|billing|appearance|account.
 * The full Stripe page (invoices, payment methods) is still /billing.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useStore } from '../../lib/store.js';
import { logout } from '../../lib/supabase.js';
import { Icon, AppTile } from '../lib/icons.jsx';
import { appsApi, fmtCount } from '../lib/appsApi.js';
import { peopleApi, Avatar, ACCENTS, DEFAULT_ACCENT, BIO_MAX, resizeImage } from '../lib/people.jsx';
import ConnectionsPage from '../../pages/ConnectionsPage.jsx';
import BillingPanel from '../components/BillingPanel.jsx';
import CapturePanel from '../components/CapturePanel.jsx';
import { MemorySettings } from '../components/AboutYou.jsx';

export const SECTIONS = [
  ['profile', 'Profile', 'user'],
  ['memory', 'Memory', 'bulb'],
  ['templates', 'Your templates', 'grid'],
  ['integrations', 'Integrations', 'plug'],
  ['billing', 'Billing', 'card'],
  ['appearance', 'Appearance', 'sun'],
  ['account', 'Account', 'cog'],
];

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const section = SECTIONS.some(([k]) => k === params.get('section')) ? params.get('section') : 'profile';
  const navigate = useNavigate();
  const user = useStore(s => s.user);
  const theme = useStore(s => s.theme);
  const toggleTheme = useStore(s => s.toggleTheme);
  const [p, setP] = useState(null);         // stats: apps, published, likes
  const [me, setMe] = useState(null);       // the public profile as saved
  const [form, setForm] = useState({ name: '', handle: '', bio: '', avatar: null, accent: null });
  const [saving, setSaving] = useState(false);
  const picker = useRef(null);

  const loadMe = () => peopleApi.me().then(({ profile }) => {
    setMe(profile);
    setForm({ name: profile.name, handle: profile.handle, bio: profile.bio, avatar: profile.avatar, accent: profile.accent });
  }).catch(e => toast.error(e.message));
  useEffect(() => {
    loadMe();
    appsApi.profile().then(({ profile }) => setP(profile)).catch(() => {});
  }, []);

  // Templates you've published to Explore: open, or take one down.
  const [confirmDel, setConfirmDel] = useState(null);
  async function unpublish(app) {
    try {
      await appsApi.unpublish(app.id);
      setP(x => ({ ...x, published: x.published.filter(a => a.id !== app.id) }));
      setConfirmDel(null);
      toast.success(`${app.name} is off Explore. Copies people added keep working.`);
    } catch (e) { toast.error(e.message); }
  }

  async function save() {
    setSaving(true);
    try { await peopleApi.saveMe(form); toast.success('Profile saved'); await loadMe(); }
    catch (e) { toast.error(e.message); }
    finally { setSaving(false); }
  }
  async function pickPicture(file) {
    if (!file) return;
    try { const avatar = await resizeImage(file); setForm(f => ({ ...f, avatar })); }
    catch (e) { toast.error(e.message); }
  }

  const changed = me && ['name', 'handle', 'bio', 'avatar', 'accent'].some(k => (form[k] || '') !== (me[k] || ''));
  const accent = form.accent || DEFAULT_ACCENT;

  return (
    <div className="set">
      <nav className="snav" aria-label="Settings">
        <div className="snav-t">Settings</div>
        {SECTIONS.map(([k, label, icon]) => (
          <button key={k} className={section === k ? 'on' : ''} aria-current={section === k ? 'page' : undefined} onClick={() => setParams({ section: k })}>
            <Icon name={icon} />{label}
          </button>
        ))}
      </nav>

      <div>
        {section === 'profile' && <>
          <h2>Profile</h2>
          <p className="lead">Your public page: what people see when they open your apps or your name.
            {me && <> <Link to={`/u/${me.handle}`}>View your page</Link></>}</p>
          <div className="card pf-card" style={{ '--app-accent': accent }}>
            <div className="pf-bg" aria-hidden="true" />
            <div className="pf-row">
              <button className="pf-av" onClick={() => picker.current.click()} aria-label="Change profile picture" title="Change picture">
                <Avatar profile={{ ...form, accent }} size={72} />
                <span className="pf-cam"><Icon name="upload" /></span>
              </button>
              <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { pickPicture(e.target.files[0]); e.target.value = ''; }} />
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-.02em' }}>{form.name || 'Your name'}</div>
                <div className="dim" style={{ fontSize: 13 }}>@{form.handle || '…'}</div>
                {form.avatar && <button className="linkbtn" onClick={() => setForm(f => ({ ...f, avatar: null }))}>Remove picture</button>}
              </div>
              <div className="kpis" style={{ gridTemplateColumns: 'repeat(3, auto)' }}>
                <div className="kpi"><div className="l">Apps</div><div className="v">{p?.apps ?? '—'}</div></div>
                <div className="kpi"><div className="l">Published</div><div className="v">{p?.published.length ?? '—'}</div></div>
                <div className="kpi"><div className="l">Likes</div><div className="v">{fmtCount(p?.likesReceived || 0)}</div></div>
              </div>
            </div>
          </div>
          <div className="card" style={{ marginTop: 12 }}>
            <div className="srow"><label className="grow">Name<input className="field" style={{ marginTop: 6, maxWidth: 360 }} maxLength={60} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></label></div>
            <div className="srow"><label className="grow">Username<div className="m">Your page is noctus.app/u/{form.handle || 'you'}. Letters, numbers, dots and underscores.</div>
              <input className="field mono" style={{ marginTop: 6, maxWidth: 240 }} maxLength={24} value={form.handle} onChange={e => setForm(f => ({ ...f, handle: e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '') }))} /></label></div>
            <div className="srow"><label className="grow">Bio<div className="m">A line about you, on your page and your apps.</div>
              <input className="field" style={{ marginTop: 6 }} maxLength={BIO_MAX} value={form.bio} onChange={e => setForm(f => ({ ...f, bio: e.target.value }))} placeholder="e.g. Runner, student, building tools for my team" />
              <span className={`pf-count${form.bio.length >= BIO_MAX ? ' full' : ''}`}>{form.bio.length}/{BIO_MAX}</span></label></div>
            <div className="srow"><div className="grow">Accent colour<div className="m">Colours your page and your Follow button.</div>
              <div className="pf-swatches" role="radiogroup" aria-label="Accent colour">
                {ACCENTS.map(c => (
                  <button key={c} role="radio" aria-checked={accent === c} aria-label={c} className={`pf-sw${accent === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setForm(f => ({ ...f, accent: c }))} />
                ))}
                <label className={`pf-sw pf-custom${!ACCENTS.includes(accent) ? ' on' : ''}`} title="Custom colour" style={!ACCENTS.includes(accent) ? { background: accent } : undefined}>
                  <input type="color" value={accent} onChange={e => setForm(f => ({ ...f, accent: e.target.value }))} aria-label="Custom accent colour" />
                </label>
              </div></div></div>
            <div className="srow"><div className="grow" />
              {changed && <button className="btn g sm" onClick={() => setForm({ name: me.name, handle: me.handle, bio: me.bio, avatar: me.avatar, accent: me.accent })}>Discard</button>}
              <button className="btn w sm" disabled={!changed || saving} onClick={save}>{saving ? 'Saving…' : 'Save profile'}</button></div>
          </div>
        </>}

        {section === 'templates' && <>
          <h2>Your templates</h2>
          <p className="lead">Apps you&rsquo;ve published to Explore. Deleting one takes it off Explore; your own copy and the copies people already added keep working.</p>
          <div className="card">{!p ? <div className="empty">Loading…</div> : p.published.length ? p.published.map(a => (
            <div className="srow" key={a.id}>
              <AppTile app={a} size="md" />
              <div className="grow"><div className="t">{a.name}</div><div className="m">{a.visibility === 'link' ? 'Anyone with the link' : 'Public on Explore'} · {fmtCount(a.adds || 0)} adds · {fmtCount(a.likes || 0)} likes</div></div>
              <Link className="btn g sm" to={`/explore/${a.id}`}>View</Link>
              {confirmDel === a.id
                ? <><button className="btn g sm" onClick={() => setConfirmDel(null)}>Cancel</button><button className="btn danger sm" onClick={() => unpublish(a)}>Delete from Explore</button></>
                : <button className="btn g sm" onClick={() => setConfirmDel(a.id)} aria-label={`Delete ${a.name}`}><Icon name="trash" />Delete</button>}
            </div>
          )) : <div className="empty">You haven&rsquo;t published anything yet. Open an app and press Publish to share it as a template.</div>}</div>
        </>}

        {section === 'memory' && <>
          <h2>Memory</h2>
          <p className="lead">What Noctus knows about you. Every agent in every app reads it, so what it writes sounds like you and uses your real background. It learns from your resume and what you tell Indy.</p>
          <MemorySettings />
        </>}

        {section === 'integrations' && <>
          <h2>Integrations</h2>
          <p className="lead">Connect Gmail, Calendar, Slack and more once, and every app's agents can use them.</p>
          <ConnectionsPage embedded />
          <CapturePanel />
        </>}

        {section === 'billing' && <>
          <h2>Billing</h2>
          <p className="lead">Your plan and credits. Everything costs credits by what it really uses; the cheapest plans get every feature.</p>
          <BillingPanel />
        </>}

        {section === 'appearance' && <>
          <h2>Appearance</h2>
          <p className="lead">How Noctus looks on this device.</p>
          <div className="card">
            <div className="srow"><div className="grow">Theme<div className="m">{theme === 'light' ? 'Light' : 'Dark'}</div></div>
              <button className="btn g sm" onClick={toggleTheme}>Switch to {theme === 'light' ? 'dark' : 'light'}</button></div>
          </div>
        </>}

        {section === 'account' && <>
          <h2>Account</h2>
          <p className="lead">Connected accounts and signing out.</p>
          <div className="card">
            <div className="srow"><div className="grow">Connected accounts<div className="m">Gmail, Calendar, Slack, Stripe and more</div></div>
              <button className="btn g sm" onClick={() => setParams({ section: 'integrations' })}>Manage</button></div>
            <div className="srow"><div className="grow">Email<div className="m">{user?.email || '—'}</div></div></div>
            <div className="srow"><div className="grow" style={{ color: '#f87171' }}>Sign out<div className="m">Signs you out on this device</div></div>
              <button className="btn g sm" onClick={async () => { await logout(); navigate('/auth'); }}>Sign out</button></div>
          </div>
        </>}
      </div>
    </div>
  );
}
