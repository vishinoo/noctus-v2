/**
 * Life: the companion half of Grove. Mounted at /api/life.
 *
 *   POST /briefing  { ledger, since? }        what needs attention, what changed, what matters
 *   POST /follow    { ledger }                every promise still owed, with where it stands
 *   POST /ask       { ledger, question }      a sourced answer about their own life
 *   POST /draft     { ledger, id }            the thing a promise owes, written
 *
 * The ledger comes from Grove on their Mac (read over the account's link by
 * the browser) and arrives with every request. Nothing here keeps it: the
 * memory lives on the phone and the Mac, and Noctus is a window onto it.
 *
 * Every model call here is one call, and every list is computed in code
 * first (engine/life.js) — so a dead provider still gives a full briefing,
 * just without the three lines on top.
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { chat } from '../lib/llm.js';
import { itemsOf, search, windowIn, followThrough, briefingFacts, citeable, citedIds, canonicalCites, normalise } from '../engine/life.js';

export const lifeRoutes = Router();
lifeRoutes.use(verifyToken);

const MAX_LEDGER = 400_000;

function ledgerFrom(req, res) {
  const raw = req.body?.ledger;
  const ledger = typeof raw === 'string' ? safeParse(raw) : raw;
  if (!ledger || typeof ledger !== 'object') { res.status(400).json({ error: 'No ledger. Open Grove on your Mac.' }); return null; }
  if (JSON.stringify(ledger).length > MAX_LEDGER) { res.status(413).json({ error: 'That ledger is too large.' }); return null; }
  return ledger;
}
function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }

const today = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/* ------------------------------------------------------------- briefing */

lifeRoutes.post('/briefing', async (req, res) => {
  const ledger = ledgerFrom(req, res);
  if (!ledger) return;
  const facts = briefingFacts(ledger, req.body?.since);
  const items = itemsOf(ledger);
  const ids = new Set([...facts.attention, ...facts.changed, ...facts.matters].map(x => x.id));
  const relevant = items.filter(i => ids.has(i.id));

  let summary = '';
  let cites = [];
  if (relevant.length) {
    const { text } = await chat({
      system: [
        `Today is ${today()}. You write the top of someone's morning briefing from their own records.`,
        'Three or four short lines, plain sentences, no headings, no bullets, no markdown, no greeting.',
        'Lead with the one thing that most needs them today. Then what changed. Then, only if a goal bears on today, one line on it.',
        'Every claim cites its record by id in square brackets, like [e:abc]. Use only the records given; never add a name, date or detail they do not contain.',
        'If nothing is urgent, say so plainly in the first line.',
      ].join('\n'),
      messages: [{ role: 'user', content: `Needs attention:\n${JSON.stringify(facts.attention)}\n\nRecords:\n${citeable(relevant)}` }],
      maxTokens: 400,
      small: true,
    }).catch(() => ({ text: '' }));
    ({ text: summary, ids: cites } = canonicalCites((text || '').trim(), items));
  }
  res.json({ ...facts, summary, sources: sourcesFor(cites, items), at: new Date().toISOString() });
});

/* ------------------------------------------------------------- follow-through */

lifeRoutes.post('/follow', (req, res) => {
  const ledger = ledgerFrom(req, res);
  if (!ledger) return;
  res.json(followThrough(ledger));
});

/* ------------------------------------------------------------- ask */

/**
 * Retrieval first, then one call. The open promises and the roster ride with
 * every question because they are small and because "what am I forgetting"
 * and "which companies have I contacted" are questions about the whole list,
 * which no keyword search returns.
 */
lifeRoutes.post('/ask', async (req, res) => {
  const ledger = ledgerFrom(req, res);
  if (!ledger) return;
  const question = String(req.body?.question || '').trim().slice(0, 500);
  if (!question) return res.status(400).json({ error: 'Ask something.' });

  const items = itemsOf(ledger);
  const span = windowIn(question);
  const pool = span ? items.filter(i => { const t = Date.parse(i.at); return t >= +span.from && t < +span.to; }) : items;
  let found = search(pool, question, 14);
  // A named stretch of time with nothing matching its words: offer what is
  // actually in it, labelled as such, rather than borrowing from another month.
  const windowOnly = span && !found.length;
  if (windowOnly) found = pool.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 14);
  const open = items.filter(i => i.open);
  const roster = items.filter(i => ['person', 'project', 'org', 'place'].includes(i.type));
  const context = dedupe([...found, ...open.slice(0, 12), ...roster.slice(0, 40)]);

  const { text, error } = await chat({
    system: [
      `Today is ${today()}. You answer questions about someone's own life from their own records, which Grove kept.`,
      'Answer in two to six plain sentences, no markdown. Cite every claim with its record id in square brackets, like [e:abc] — several if several.',
      'Use only the records. If they do not contain the answer, say what they do contain that comes closest, and say plainly that you have nothing on the rest. Never guess a name, date, number or decision.',
      span ? `The question is about ${span.from.toDateString()} to ${span.to.toDateString()}. Only records inside that range count${windowOnly ? '; none matched its words, so these are simply what happened then' : ''}.` : '',
      'For "what am I forgetting", lead with promises still open, oldest or most overdue first.',
    ].filter(Boolean).join('\n'),
    messages: [{ role: 'user', content: `Records:\n${citeable(context)}\n\nQuestion: ${question}` }],
    maxTokens: 600,
  }).catch(() => ({ text: '', error: 'failed' }));

  const { text: answer, ids } = canonicalCites((text || '').trim(), items);
  if (!answer) {
    return res.json({
      answer: found.length ? 'The model did not answer, so here is what matched in your records.' : 'Nothing in what Grove remembers matches that.',
      sources: sourcesFor(found.slice(0, 6).map(f => f.id), items),
      degraded: error || 'failed',
    });
  }
  res.json({ answer, sources: sourcesFor(ids, items) });
});

/* ------------------------------------------------------------- draft */

/**
 * "If you promise someone a document, it helps you deliver." The promise, the
 * person and what Grove knows about both, and one call that writes the thing
 * owed — an email, a short document, a plan — for them to send themselves.
 * Nothing is sent from here.
 */
lifeRoutes.post('/draft', async (req, res) => {
  const ledger = ledgerFrom(req, res);
  if (!ledger) return;
  const items = itemsOf(ledger);
  const promise = items.find(i => i.id === req.body?.id);
  if (!promise) return res.status(404).json({ error: 'That promise is not in the ledger any more.' });
  const L = normalise(ledger);
  const about = search(items.filter(i => i.id !== promise.id), `${promise.title} ${promise.text} ${(promise.who || []).join(' ')}`, 10);
  const me = L.facts.filter(f => f.subject === 'me').slice(0, 8).map(f => f.value).join('; ');

  const { text } = await chat({
    system: [
      `Today is ${today()}. Someone promised something and wants help delivering it. Write the thing they owe, ready for them to edit and send.`,
      'If it is a message or an update, write the message: a greeting, the substance, a sign-off with no name. If it is a document or plan, write it with short "## " headings.',
      'Use only what the records say. Where something essential is not in them, leave a clearly marked gap like [the date] rather than inventing it.',
      'No preamble, no commentary — only the draft.',
    ].join('\n'),
    messages: [{ role: 'user', content: `The promise: ${promise.title}${promise.text ? ` — ${promise.text}` : ''}\nTo: ${(promise.who || []).join(', ') || 'unknown'}\nAbout them: ${me || 'nothing recorded'}\n\nRelated records:\n${citeable(about)}` }],
    maxTokens: 1400,
  }).catch(() => ({ text: '' }));
  if (!text?.trim()) return res.status(502).json({ error: 'Could not write a draft just now. Try again.' });
  res.json({ draft: text.trim(), promise: { id: promise.id, title: promise.title, who: promise.who } });
});

/* ------------------------------------------------------------- helpers */

function dedupe(list) {
  const seen = new Set();
  return list.filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true)));
}

function sourcesFor(ids, items) {
  const byId = new Map(items.map(i => [i.id, i]));
  return ids.map(id => byId.get(id)).filter(Boolean).map(i => ({ id: i.id, type: i.type, title: i.title, text: i.text.slice(0, 240), at: i.at, who: i.who, url: i.url }));
}
