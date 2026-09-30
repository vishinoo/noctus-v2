/**
 * Public profiles and follows (schema: db/migrations/2026-09-26_people.sql).
 *
 * A profile is who you are on Noctus: handle, name, a short bio, a picture
 * and an accent colour for your page. Someone who never saved one still has
 * a profile, derived from their account (name, and the handle they publish
 * under), so every creator link works.
 *
 * Built-in apps are "by" creators without accounts (@noctus, @theo…). They
 * get a read-only profile listing their apps, and can be followed by handle.
 *
 * Same routing rule as appStore: the dev-bypass user, or no Supabase, uses a
 * JSON file.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { supabase } from '../lib/supabase.js';
import { getUser, upsertUser } from './store.js';
import { fsGetUser, fsUpsertUser } from './fileStore.js';
import { listPublishedApps, savePublishedApp } from './appStore.js';
import { BUILTIN_APPS } from './apps/catalog.js';

const DEV_UID = 'dev-user-123';
const FILE = join(dirname(fileURLToPath(import.meta.url)), 'people-dev.json');
const useFs = (uid) => !supabase() || uid === DEV_UID;
const sb = () => supabase();

let _fs = null;
function fsData() {
  if (_fs) return _fs;
  try { _fs = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null; } catch { _fs = null; }
  _fs ||= {};
  _fs.profiles ||= {};
  _fs.follows ||= [];
  return _fs;
}
function fsSave() { try { writeFileSync(FILE, JSON.stringify(_fs, null, 2)); } catch (e) { console.warn('[people] save failed:', e.message); } }

const userOf = (uid) => (uid === DEV_UID ? Promise.resolve(fsGetUser(uid)) : getUser(uid).catch(() => null));
const handleFromUser = (u) => u?.handle || String(u?.email || 'you').split('@')[0].toLowerCase().replace(/[^a-z0-9._]/g, '') || 'you';

export const HANDLE = /^[a-z0-9._]{2,24}$/;
export const BIO_MAX = 100;

function fromRow(r) {
  return r && { uid: r.uid, handle: r.handle, name: r.name || '', bio: r.bio || '', avatar: r.avatar || null, accent: r.accent || null };
}

async function storedProfile(uid) {
  if (useFs(uid)) return fromRow(fsData().profiles[uid]);
  const { data, error } = await sb().from('profiles').select('*').eq('uid', uid).maybeSingle();
  if (error) console.warn('[people] profile read failed:', error.message);
  return fromRow(data);
}

/** Someone's profile: what they saved, else what their account implies. */
export async function profileOf(uid) {
  const saved = await storedProfile(uid);
  if (saved) return saved;
  const u = await userOf(uid);
  return { uid, handle: handleFromUser(u), name: u?.name || '', bio: u?.bio || '', avatar: u?.avatar || null, accent: null };
}

/**
 * `uid`'s profile, saved on first sight so their page link (/u/<handle>)
 * resolves before they've ever edited it. The handle comes from their account;
 * if someone else has it, a number is added.
 */
export async function ensureProfile(uid, name = '') {
  const saved = await storedProfile(uid);
  if (saved) return saved;
  const derived = await profileOf(uid);
  let base = derived.handle.slice(0, 20);
  if (base.length < 2) base = `user${base}`;
  for (let i = 0; i < 20; i++) {
    const handle = i ? `${base}${i + 1}` : base;
    if (!(await handleFree(handle, uid))) continue;
    try { return await saveProfileOf(uid, { handle, name: derived.name || name }); }
    catch (e) { if (e.status !== 409) throw e; } // taken in the meantime: try the next
  }
  return derived;
}

/** Whose is this handle? A saved profile, a publisher, or a built-in creator. */
export async function resolveHandle(handle) {
  const h = String(handle || '').toLowerCase();
  if (!HANDLE.test(h)) return null;
  const fsHit = Object.values(fsData().profiles).find(p => p.handle.toLowerCase() === h);
  if (fsHit) return { key: fsHit.uid, profile: fromRow(fsHit) };
  if (sb()) {
    // Handles are stored lowercase, so an exact match (ilike would treat '_' as a wildcard).
    const { data } = await sb().from('profiles').select('*').eq('handle', h).maybeSingle();
    if (data) return { key: data.uid, profile: fromRow(data) };
  }
  // Published under this handle before saving a profile.
  const published = (await listPublishedApps()).find(a => String(a.by).toLowerCase() === h && a.ownerUid);
  if (published) return { key: published.ownerUid, profile: await profileOf(published.ownerUid) };
  if (BUILTIN_APPS.some(a => String(a.by).toLowerCase() === h)) {
    return { key: `handle:${h}`, profile: { uid: null, handle: h, name: h === 'noctus' ? 'Noctus' : `@${h}`, bio: h === 'noctus' ? 'Apps made by the Noctus team.' : '', avatar: h === 'noctus' ? '/noctus_avatar.png' : null, accent: null, builtin: true } };
  }
  return null;
}

/** Is this handle free for `uid`? */
export async function handleFree(handle, uid) {
  const hit = await resolveHandle(handle);
  return !hit || hit.key === uid;
}

/**
 * Save part of `uid`'s profile. The account record and the handle on their
 * published apps are kept in step, since publishing and older screens read them.
 */
export async function saveProfileOf(uid, patch) {
  const current = await profileOf(uid);
  const next = { ...current, ...patch, uid };
  const row = { uid, handle: next.handle, name: next.name, bio: next.bio, avatar: next.avatar, accent: next.accent, updated_at: new Date().toISOString() };
  if (useFs(uid)) { fsData().profiles[uid] = row; fsSave(); }
  else {
    const { error } = await sb().from('profiles').upsert(row, { onConflict: 'uid' });
    if (error) throw Object.assign(new Error(/duplicate|unique/i.test(error.message) ? 'That username is taken.' : `Couldn’t save your profile: ${error.message}`), { status: /duplicate|unique/i.test(error.message) ? 409 : 500 });
  }
  const accountPatch = { handle: next.handle, name: next.name, bio: next.bio };
  if (uid === DEV_UID) fsUpsertUser(uid, accountPatch); else await upsertUser(uid, accountPatch).catch(() => {});
  if (patch.handle && patch.handle !== current.handle) {
    const mine = (await listPublishedApps(uid)).filter(a => a.ownerUid === uid);
    await Promise.all(mine.map(a => savePublishedApp({ ...a, by: next.handle }).catch(() => {})));
  }
  return fromRow(row);
}

// ── Follows ───────────────────────────────────────────────────────────────────

export async function following(uid) {
  if (useFs(uid)) return fsData().follows.filter(f => f.follower_uid === uid).map(f => f.followee);
  const { data, error } = await sb().from('follows').select('followee').eq('follower_uid', uid);
  if (error) { console.warn('[people] follows read failed:', error.message); return []; }
  return data.map(r => r.followee);
}

export async function setFollow(uid, followee, on) {
  if (useFs(uid)) {
    const d = fsData();
    d.follows = d.follows.filter(f => !(f.follower_uid === uid && f.followee === followee));
    if (on) d.follows.push({ follower_uid: uid, followee, created_at: new Date().toISOString() });
    fsSave();
    return on;
  }
  const q = on
    ? sb().from('follows').upsert({ follower_uid: uid, followee }, { onConflict: 'follower_uid,followee' })
    : sb().from('follows').delete().eq('follower_uid', uid).eq('followee', followee);
  const { error } = await q;
  if (error) throw new Error(`Couldn’t update follow: ${error.message}`);
  return on;
}

