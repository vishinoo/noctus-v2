/**
 * /api/people — public profiles and follows.
 *
 *   GET   /me                 your profile, for editing
 *   PATCH /me                 { handle?, name?, bio?, avatar?, accent? }
 *   GET   /u/:handle          a creator's public page: profile + published apps
 *   PUT   /u/:handle/follow   { on: true | false }
 *   GET   /following          handles you follow (Explore shows their apps first)
 *
 * Follower counts are stored (the follows table) but not returned anywhere yet.
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { listPublishedApps, getAppStats } from '../data/appStore.js';
import { BUILTIN_APPS } from '../data/apps/catalog.js';
import { profileOf, ensureProfile, resolveHandle, handleFree, saveProfileOf, following, setFollow, HANDLE, BIO_MAX } from '../data/people.js';

export const peopleRoutes = Router();

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch(err => {
  const status = err.status || 500;
  if (status >= 500) console.error('[people] error:', err);
  res.status(status).json({ error: status >= 500 && !err.expose ? 'Something went wrong.' : err.message });
});
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

// A picture is a small image data URL; the browser resizes it before upload.
const AVATAR = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const AVATAR_MAX = 200_000;
const COLOR = /^#[0-9a-f]{6}$/i;

/** The card Explore and profiles show for an app. */
function card(app, stats) {
  const s = stats[app.id] || {}, base = app.stats || {};
  return {
    id: app.id, name: app.name, by: app.by, icon: app.icon, tint: app.tint, category: app.category, tagline: app.tagline,
    builtin: !!app.builtin, adds: (base.adds || 0) + (s.adds || 0), likes: (base.likes || 0) + (s.likes || 0), runs: (base.runs || 0) + (s.runs || 0),
    agents: (app.agents || []).length, updatedAt: app.updatedAt || app.createdAt || null,
  };
}

peopleRoutes.get('/me', verifyToken, wrap(async (req, res) => {
  const p = await ensureProfile(req.user.uid, req.user.name || '');
  // A profile saved before the account had a name still shows the sign-in name.
  res.json({ profile: { ...p, name: p.name || req.user.name || '' } });
}));

peopleRoutes.patch('/me', verifyToken, wrap(async (req, res) => {
  const b = req.body || {}, patch = {};
  if (typeof b.handle === 'string') {
    const h = b.handle.trim().toLowerCase();
    if (!HANDLE.test(h)) throw bad('Usernames are 2-24 characters: letters, numbers, dots and underscores.');
    if (!(await handleFree(h, req.user.uid))) throw bad('That username is taken.', 409);
    patch.handle = h;
  }
  if (typeof b.name === 'string') patch.name = b.name.trim().slice(0, 60);
  if (typeof b.bio === 'string') {
    if (b.bio.trim().length > BIO_MAX) throw bad(`Keep your bio to ${BIO_MAX} characters.`);
    patch.bio = b.bio.trim();
  }
  if (b.avatar !== undefined) {
    if (b.avatar !== null && (typeof b.avatar !== 'string' || !AVATAR.test(b.avatar))) throw bad('That picture isn’t a PNG, JPEG or WebP image.');
    if (b.avatar && b.avatar.length > AVATAR_MAX) throw bad('That picture is too large. Try a smaller one.', 413);
    patch.avatar = b.avatar;
  }
  if (b.accent !== undefined) {
    if (b.accent !== null && !COLOR.test(String(b.accent))) throw bad('Pick an accent colour like #5b8aff.');
    patch.accent = b.accent ? b.accent.toLowerCase() : null;
  }
  res.json({ profile: await saveProfileOf(req.user.uid, patch) });
}));

peopleRoutes.get('/u/:handle', verifyToken, wrap(async (req, res) => {
  const hit = await resolveHandle(req.params.handle);
  if (!hit) throw bad('No one on Noctus goes by that name.', 404);
  const [published, stats, mine] = await Promise.all([listPublishedApps(), getAppStats(), following(req.user.uid)]);
  const h = hit.profile.handle.toLowerCase();
  const apps = hit.profile.builtin
    ? BUILTIN_APPS.filter(a => a.listed !== false && String(a.by).toLowerCase() === h)
    : published.filter(a => a.ownerUid === hit.key && a.visibility === 'public');
  res.json({
    profile: { handle: hit.profile.handle, name: hit.profile.name, bio: hit.profile.bio, avatar: hit.profile.avatar, accent: hit.profile.accent, builtin: !!hit.profile.builtin },
    apps: apps.map(a => card(a, stats)).sort((a, b) => b.adds - a.adds),
    isMe: hit.key === req.user.uid,
    following: mine.includes(hit.key),
  });
}));

peopleRoutes.put('/u/:handle/follow', verifyToken, wrap(async (req, res) => {
  const hit = await resolveHandle(req.params.handle);
  if (!hit) throw bad('No one on Noctus goes by that name.', 404);
  if (hit.key === req.user.uid) throw bad('You can’t follow yourself.');
  res.json({ following: await setFollow(req.user.uid, hit.key, req.body?.on !== false) });
}));

peopleRoutes.get('/following', verifyToken, wrap(async (req, res) => {
  const keys = await following(req.user.uid);
  const handles = await Promise.all(keys.map(k => (k.startsWith('handle:') ? k.slice(7) : profileOf(k).then(p => p.handle))));
  res.json({ handles: [...new Set(handles.filter(Boolean))] });
}));
