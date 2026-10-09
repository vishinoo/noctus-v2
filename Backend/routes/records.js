/**
 * Adding things the fast way. Mounted at /api/apps ahead of appRoutes.
 *
 *   POST /:id/from-link   { collection, url }
 *        Paste a link (a job posting, a product, a venue, an article) and it
 *        becomes a row: the page is read and the list's fields filled from it
 *        (position, company, location, deadline…), the link kept in the
 *        list's link field. Without AI, or when the page can't be read, the
 *        row still lands with the link and the page title.
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { getAppInstance, putAppInstance } from '../data/appStore.js';
import { callMcpTool } from '../engine/mcp.js';
import { chat } from '../lib/llm.js';
import { autofillRows } from '../autofill/index.js';
import { checkWatches } from '../engine/appRunner.js';
import { instanceView, upgradeInstance } from './apps.js';

export const recordRoutes = Router();

const urlField = (col) => col.fields.find(f => col.types?.[f] === 'url') || col.fields.find(f => /^(link|url|listing|posting|website|source|page)(_?(url|link))?$/i.test(f));
const statusField = (col) => col.fields.find(f => /^(status|stage|state)$/i.test(f));

/** "boards.greenhouse.io/wealthsimple/jobs/1" → Wealthsimple; "careers.rbc.com" → Rbc. */
function companyFromUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const seg = u.pathname.split('/').filter(Boolean);
    const title = (s) => s.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
    if (/greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com|breezy\.hr/.test(host) && seg[0] && !/^(embed|jobs|job|j)$/i.test(seg[0])) return title(seg[0]);
    const wd = host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i);
    if (wd) return title(wd[1]);
    if (/linkedin\.com|indeed\.|glassdoor\./.test(host)) return '';
    const parts = host.split('.');
    return title(parts.length > 2 && /^(careers|jobs|work|apply|join)$/.test(parts[0]) ? parts[1] : parts[0]);
  } catch { return ''; }
}

const SYSTEM = `You turn a web page into one row of the user's list. You get the list's fields (with allowed options) and the page's title and text. Return ONE JSON object: {"row": {"<field>": <value>}}. Fill only what the page states (position, company, location, deadline as YYYY-MM-DD, salary, team…); leave a field out when the page doesn't say. Options must be one of the allowed values. JSON only.`;

recordRoutes.post('/:id/from-link', verifyToken, async (req, res) => {
  try {
    const inst = await getAppInstance(req.params.id);
    if (!inst || inst.uid !== req.user.uid) return res.status(404).json({ error: 'Not found' });
    upgradeInstance(inst);
    const key = String(req.body?.collection || '');
    const col = inst.collections?.[key];
    const url = String(req.body?.url || '').trim();
    if (!col) return res.status(400).json({ error: 'Pick a list to add it to.' });
    if (!/^https?:\/\/\S+\.\S+/.test(url)) return res.status(400).json({ error: 'Paste a full link, starting with https://' });
    const uf = urlField(col);
    const rows = inst.data[key] || [];
    if (uf && rows.some(r => String(r[uf]).trim() === url)) return res.status(409).json({ error: 'That link is already in the list.' });

    // Read the page; some sites (LinkedIn) block it, so the link alone still works.
    const page = await callMcpTool(null, 'web_fetch', { url, maxLength: 6000 }).catch(() => null);
    const row = Object.fromEntries(col.fields.map(f => [f, '']));
    if (uf) row[uf] = url;
    if (page?.title || page?.content) {
      const fields = col.fields.filter(f => f !== uf).map(f => `${f}${col.options?.[f] ? ` [${col.options[f].join('/')}]` : ''}${col.types?.[f] ? ` (${col.types[f]})` : ''}`).join(', ');
      const r = await chat({ system: SYSTEM, messages: [{ role: 'user', content: `Fields: ${fields}\n\nPage title: ${page.title || ''}\nURL: ${url}\nText: ${String(page.content || '').slice(0, 5000)}` }], maxTokens: 1200, reasoning: 'low', small: true }).catch(() => null);
      let got = null;
      try { got = JSON.parse(String(r?.text || '').match(/\{[\s\S]*\}/)?.[0] || 'null')?.row; } catch { got = null; }
      for (const f of col.fields) {
        const v = got?.[f];
        if (f === uf || v === undefined || v === null || v === '') continue;
        if (col.options?.[f] && !col.options[f].includes(v)) continue;
        row[f] = typeof v === 'number' ? v : String(v).slice(0, 200);
      }
      // No AI answer: a company field takes the company from the address; another first field, the page's title.
      const first = col.fields[0];
      if (!String(row[first] || '').trim() && first !== uf && !/^(company|organisation|organization|employer|firm)$/i.test(first)) row[first] = String(page.title || '').split(/[|–—-]/)[0].trim().slice(0, 120);
    }
    // Still nothing to name it by: the company from the address (job boards put it there).
    const company = companyFromUrl(url);
    const cf = col.fields.find(f => /^(company|organisation|organization|employer|firm)$/i.test(f));
    if (cf && !String(row[cf] || '').trim() && company) row[cf] = company;
    const first = col.fields[0];
    if (!String(row[first] || '').trim() && first !== uf) row[first] = company || new URL(url).hostname.replace(/^www\./, '');
    // "Date added": today.
    const added = col.fields.find(f => /^(date_?added|added(_on|_at)?|created(_on|_at)?|saved(_on|_at)?|date_?saved)$/i.test(f));
    if (added && !row[added]) row[added] = new Date().toLocaleDateString('en-CA', { timeZone: inst.timezone || 'UTC' });
    const sf = statusField(col);
    if (sf && !row[sf] && col.options?.[sf]?.length) row[sf] = col.options[sf][0];

    if (inst.sampleData) { inst.data[key] = []; inst.sampleData = false; }
    inst.data[key] = [...(inst.data[key] || []), row].slice(-500);
    await autofillRows(col, inst.data[key]).catch(() => 0);
    const saved = await putAppInstance(inst);
    await checkWatches(saved).catch(() => {});
    res.status(201).json({ row, read: !!(page?.title || page?.content), ...(await instanceView(saved)) });
  } catch (e) {
    console.error('[records] from-link failed:', e);
    res.status(500).json({ error: 'Couldn’t add that link. Try again.' });
  }
});
