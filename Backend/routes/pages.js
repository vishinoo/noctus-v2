/**
 * Published pages: a landing page, waitlist, event page or prototype an agent
 * made (a noctus-page block in one of its results), live at a public link.
 *
 *   GET  /p/:instanceId/:outputId/:index/:token          the page
 *   POST /p/:instanceId/:outputId/:index/:token/submit   a form on it → a row in the app's list
 *
 * The token is made when the owner publishes (POST /api/apps/:id/outputs/:oid/act,
 * kind "page"), so only pages they chose to publish are served. Pages are
 * written by a model, so they're served under a sandbox CSP: an opaque origin
 * with no access to Noctus, its cookies or its storage. That's also why this
 * router is mounted before the CORS allow-list (a sandboxed page's origin is
 * "null") and parses its own bodies.
 *
 * A form with data-noctus-list="<list key>" sends its fields here; only that
 * list's own fields are kept, the row lands in the app like one the owner
 * added (data triggers included: a welcome email agent runs), and each
 * address may send a handful per hour.
 */
import express from 'express';
import { getAppInstance, putAppInstance, getAppOutput } from '../data/appStore.js';
import { actionBlocks, checkWatches } from '../engine/appRunner.js';

export const pageRoutes = express.Router();

/** A page block's HTML: the block is the raw document, not JSON. */
export function pageBlocks(body) {
  return [...String(body || '').matchAll(/```\s*noctus-page\s*\n([\s\S]*?)```/g)].map(m => m[1].trim());
}

async function published(req) {
  const { instanceId, outputId, index, token } = req.params;
  const inst = await getAppInstance(instanceId).catch(() => null);
  if (!inst) return null;
  const out = await getAppOutput(outputId, inst.uid).catch(() => null);
  const rec = out?.instanceId === instanceId && out.acted?.[`page:${Number(index) || 0}`];
  if (!rec?.token || rec.token !== token) return null;
  const html = pageBlocks(out.body)[Number(index) || 0];
  return html ? { inst, out, html } : null;
}

// Forms on the page post here (JSON as text/plain, so no preflight from the sandbox).
const FORM_SCRIPT = (url) => `<script>(function(){var U=${JSON.stringify(url)};
document.querySelectorAll('form[data-noctus-list]').forEach(function(f){f.addEventListener('submit',function(e){e.preventDefault();
var d={};new FormData(f).forEach(function(v,k){d[k]=String(v)});var b=f.querySelector('[type=submit],button');if(b)b.disabled=true;
fetch(U,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({list:f.getAttribute('data-noctus-list'),fields:d})})
.then(function(r){return r.json()}).then(function(r){if(!r.ok){alert(r.error||'That didn\\u2019t go through. Try again.');if(b)b.disabled=false;return}
var m=document.createElement('p');m.className='noctus-thanks';m.textContent=f.getAttribute('data-noctus-thanks')||'Thanks! You\\u2019re in.';f.replaceWith(m)})
.catch(function(){if(b)b.disabled=false})})})})();</script>`;

pageRoutes.get('/:instanceId/:outputId/:index/:token', async (req, res) => {
  const p = await published(req);
  if (!p) return res.status(404).type('text').send('This page isn’t published.');
  const submit = `${req.originalUrl.replace(/\/+$/, '').split('?')[0]}/submit`;
  const html = /<\/body>/i.test(p.html) ? p.html.replace(/<\/body>/i, `${FORM_SCRIPT(submit)}</body>`) : p.html + FORM_SCRIPT(submit);
  // A sandboxed page has no origin of its own, so the one address it may talk to is named outright.
  const self = `${req.protocol}://${req.get('host')}`;
  res.set({
    'Content-Security-Policy': `sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src * data:; media-src *; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; script-src 'unsafe-inline'; connect-src ${self}; form-action ${self}`,
    'X-Frame-Options': 'SAMEORIGIN',
    'Cache-Control': 'no-store',
  });
  res.type('html').send(html);
});

// A few sign-ups per address per page per hour: enough for people, not for bots.
const hits = new Map();
function tooMany(key) {
  const now = Date.now(), list = (hits.get(key) || []).filter(t => now - t < 3600e3);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 8;
}

pageRoutes.post('/:instanceId/:outputId/:index/:token/submit', express.text({ type: '*/*', limit: '20kb' }), async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  try {
    const p = await published(req);
    if (!p) return res.status(404).json({ ok: false, error: 'This page isn’t published.' });
    if (tooMany(`${req.ip}:${req.params.outputId}`)) return res.status(429).json({ ok: false, error: 'Too many tries. Try again later.' });
    let body; try { body = JSON.parse(req.body || '{}'); } catch { body = {}; }
    const inst = p.inst;
    const col = inst.collections?.[body.list];
    if (!col) return res.status(400).json({ ok: false, error: 'This form isn’t connected to anything.' });
    const given = body.fields && typeof body.fields === 'object' ? body.fields : {};
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    // A visitor fills in who they are, never where they stand: status and stage
    // fields are the owner's, so a sign-up always starts at the list's first status.
    const ownerOnly = (f) => /status|stage/.test(f);
    const row = Object.fromEntries(col.fields.map(f => {
      const k = !ownerOnly(f) && Object.keys(given).find(g => norm(g) === norm(f));
      return [f, k ? String(given[k]).trim().slice(0, 500) : ''];
    }));
    if (!Object.values(row).some(Boolean)) return res.status(400).json({ ok: false, error: 'Fill in the form first.' });
    // Where the row came from and when, if the list keeps that; a new row starts at its first status.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' });
    for (const f of col.fields) {
      if (!row[f] && /^(signed_?up|joined|registered|created|added|date)(_on|_at|_date)?$/.test(f)) row[f] = today;
      if (!row[f] && /^source$/.test(f)) row[f] = 'Web page';
      if (!row[f] && /status|stage/.test(f) && col.options?.[f]?.length) row[f] = col.options[f][0];
    }
    inst.data = inst.data || {};
    inst.data[body.list] = [...(inst.data[body.list] || []), row].slice(-5000);
    const saved = await putAppInstance(inst);
    await checkWatches(saved).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    console.warn('[pages] submit failed:', err.message);
    res.status(500).json({ ok: false, error: 'That didn’t go through. Try again.' });
  }
});

pageRoutes.options('/:instanceId/:outputId/:index/:token/submit', (req, res) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' }).sendStatus(204);
});

/** The public link for a page: the backend's own address. */
export function pageUrl(req, { instanceId, outputId, index, token }) {
  const base = process.env.BACKEND_URL && !/localhost/.test(process.env.BACKEND_URL) ? process.env.BACKEND_URL : `${req.protocol}://${req.get('host')}`;
  return `${base.replace(/\/$/, '')}/p/${instanceId}/${outputId}/${index}/${token}`;
}
