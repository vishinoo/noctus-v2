/**
 * Grove's ledger, read.
 *
 * Grove (the glasses, the phone and the Mac) keeps the memory: people and
 * projects with their facts, dated episodes, promises with whether they are
 * still open, goals, what keeps going wrong, the emails being waited for and
 * the documents it wrote (Grove src/lib/ledger.ts). The Mac keeps a sealed
 * copy, and Noctus in the browser asks the Mac for it over the account's link
 * channel. Nothing is stored here: the ledger arrives with each request and
 * leaves with the answer.
 *
 * This file is the part that needs no model. Every sentence the briefing, the
 * follow-through list and the answers say is backed by an item here with an
 * id, so "where did that come from" always has an answer — which is the whole
 * difference between a memory someone trusts and one they double-check.
 */

const DAY = 86_400_000;

/* ------------------------------------------------------------- the items */

/**
 * Every record in the ledger as one flat, citable item:
 * { id, type, title, text, at, who: [names], open?, url? }.
 */
export function itemsOf(ledger) {
  const L = normalise(ledger);
  const items = [];
  for (const p of L.people) {
    items.push({
      id: `n:${p.id}`, type: p.kind === 'person' ? 'person' : p.kind, title: p.name,
      text: [p.relation, p.summary, ...p.facts.map(f => f.text)].filter(Boolean).join('. '),
      at: p.lastSeen, who: [p.name],
    });
    p.facts.forEach((f, i) => items.push({
      id: `n:${p.id}:${i}`, type: 'fact', title: p.name, text: f.text, at: f.at, who: [p.name],
    }));
  }
  for (const e of L.episodes) {
    items.push({
      id: `e:${e.id}`, type: e.kind === 'commitment' || e.open ? 'promise' : e.kind,
      title: e.title, text: e.summary, at: e.at, who: e.about || [], open: !!e.open,
    });
  }
  for (const f of L.facts) {
    items.push({
      id: `f:${f.id}`, type: f.open ? 'todo' : 'fact', title: f.subject === 'me' ? 'You' : cap(f.subject),
      text: f.value, at: f.at, who: f.subject && f.subject !== 'me' ? [cap(f.subject)] : [], open: !!f.open,
    });
  }
  for (const g of L.goals) items.push({ id: `g:${g.id}`, type: 'goal', title: 'Goal', text: g.value, at: g.at, who: [] });
  for (const s of L.frictions) {
    items.push({ id: `s:${s.id}`, type: 'friction', title: s.about ? cap(s.about) : 'Keeps happening', text: `${s.what} (${s.raised} times)`, at: s.lastAt, who: [] });
  }
  for (const w of L.watches) {
    items.push({ id: `w:${w.id}`, type: 'watch', title: `Waiting on ${w.from || 'an email'}`, text: w.about ? `About ${w.about}` : 'Any reply', at: w.since, who: w.from ? [w.from] : [] });
  }
  L.docs.forEach((d, i) => items.push({ id: `d:${i}`, type: 'doc', title: d.title, text: `Written by Grove: ${d.title}`, at: d.at, who: [], url: d.url }));
  return items;
}

export function normalise(ledger) {
  const l = ledger && typeof ledger === 'object' ? ledger : {};
  const arr = (x) => (Array.isArray(x) ? x : []);
  return {
    at: l.at || null,
    people: arr(l.people).map(p => ({ ...p, facts: arr(p.facts), name: String(p.name || '') })).filter(p => p.name),
    episodes: arr(l.episodes).filter(e => e && e.title),
    facts: arr(l.facts).filter(f => f && f.value),
    goals: arr(l.goals).filter(g => g && g.value),
    frictions: arr(l.frictions),
    watches: arr(l.watches),
    docs: arr(l.docs).filter(d => d && d.url),
  };
}

const cap = (s) => String(s || '').replace(/^\w/, c => c.toUpperCase());

/* ------------------------------------------------------------- search */

const STOP = new Set(('a an the and or but if of to in on at for from by with about as is are was were be been being do does did have has had ' +
  'i me my mine we us our you your he she they them their it its this that these those what which who whom whose when where why how ' +
  'not no yes so than then there here just also very can could would should will shall may might must any some all each every ' +
  'up down out over under again more most other into onto off ever never last month week year day today yesterday tomorrow').split(' '));

export function words(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/).map(stem).filter(w => w.length > 1 && !STOP.has(w));
}

/** The same restraint as Grove's bearing.ts: es only after a sibilant, so "notes" stays "note". */
function stem(w) {
  w = w.replace(/^'+|'+$/g, '').replace(/'s$/, '');
  if (w.length > 4 && /(ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (w.length > 3 && /[^s]s$/.test(w)) return w.slice(0, -1);
  if (w.length > 5 && /ing$/.test(w)) { const r = w.slice(0, -3); return /(.)\1$/.test(r) ? r.slice(0, -1) : r; }
  if (w.length > 4 && /ed$/.test(w)) return w.slice(0, -2);
  // "decide" and "decided" meet at "decid".
  if (w.length > 4 && /[^aeiou]e$/.test(w)) return w.slice(0, -1);
  return w;
}

/**
 * BM25 over the items, with a name bonus: one distinctive word of a name is a
 * name ("Priya" finds "Priya Shah"), which is how people refer to people.
 */
export function search(items, query, limit = 12) {
  const q = [...new Set(words(query))];
  if (!q.length) return [];
  const docs = items.map(it => words(`${it.title} ${it.text} ${(it.who || []).join(' ')}`));
  const N = docs.length || 1;
  const avg = docs.reduce((n, d) => n + d.length, 0) / N || 1;
  const df = new Map();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const scored = items.map((it, i) => {
    const d = docs[i];
    let s = 0;
    for (const w of q) {
      const f = d.filter(x => x === w).length;
      if (!f) continue;
      const idf = Math.log(1 + (N - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5));
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));
    }
    const names = words((it.who || []).join(' ') + ' ' + (['person', 'project', 'org', 'place'].includes(it.type) ? it.title : ''));
    if (q.some(w => names.includes(w))) s += 1.5;
    if (it.open) s *= 1.15;
    return { it, s };
  }).filter(x => x.s > 0);
  scored.sort((a, b) => b.s - a.s || Date.parse(b.it.at || 0) - Date.parse(a.it.at || 0));
  return scored.slice(0, limit).map(x => x.it);
}

/**
 * A named stretch of time in a question, as a range — "last month", "in March",
 * "this week" — so "what did I decide last month" cannot be answered from
 * September. Null when the question names none.
 */
export function windowIn(question, now = new Date()) {
  const q = String(question || '').toLowerCase();
  const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = start(now);
  if (/\byesterday\b/.test(q)) return { from: new Date(today - DAY), to: today };
  if (/\btoday\b/.test(q)) return { from: today, to: new Date(+today + DAY) };
  if (/\bthis week\b/.test(q)) return { from: new Date(today - ((today.getDay() + 6) % 7) * DAY), to: new Date(+today + DAY) };
  if (/\blast week\b/.test(q)) { const mon = new Date(today - ((today.getDay() + 6) % 7) * DAY); return { from: new Date(mon - 7 * DAY), to: mon }; }
  if (/\bthis month\b/.test(q)) return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(+today + DAY) };
  if (/\blast month\b/.test(q)) return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 1) };
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const m = months.findIndex(name => new RegExp(`\\b(?:in|during|back in|from)\\s+${name}\\b`).test(q));
  if (m >= 0) {
    const year = m > now.getMonth() ? now.getFullYear() - 1 : now.getFullYear();
    return { from: new Date(year, m, 1), to: new Date(year, m + 1, 1) };
  }
  return null;
}

/* ------------------------------------------------------------- promises */

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * When a promise is due, read from its own words relative to when it was made:
 * "by Friday" said on a Tuesday is that Friday, not the next one. Null when
 * the words name no time — most promises do not, and inventing one would put
 * a deadline on somebody that they never set.
 */
export function dueFrom(text, madeAt) {
  const t = String(text || '').toLowerCase();
  const base = new Date(madeAt || Date.now());
  if (isNaN(base)) return null;
  const day = (d) => { const x = new Date(d); x.setHours(23, 59, 0, 0); return x; };
  if (/\b(tonight|today|by end of (the )?day|eod)\b/.test(t)) return day(base);
  if (/\btomorrow\b/.test(t)) return day(+base + DAY);
  if (/\b(end of (the )?week|this week|by the weekend)\b/.test(t)) {
    const d = new Date(base); d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7)); return day(d);
  }
  if (/\bnext week\b/.test(t)) { const d = new Date(base); d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7) + 7); return day(d); }
  if (/\b(end of (the )?month|this month)\b/.test(t)) return day(new Date(base.getFullYear(), base.getMonth() + 1, 0));
  const wd = t.match(/\b(?:by|on|before|this|next|due)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (wd) {
    const target = WEEKDAYS.indexOf(wd[1]);
    const d = new Date(base);
    let ahead = (target - d.getDay() + 7) % 7;
    if (ahead === 0) ahead = 7;
    if (/\bnext\s/.test(wd[0]) && ahead < 7) ahead += 7;
    d.setDate(d.getDate() + ahead);
    return day(d);
  }
  const md = t.match(/\b(?:by|on|before|due)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/)
    || t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  if (md) {
    const [mon, dd] = isNaN(+md[1]) ? [md[1], +md[2]] : [md[2], +md[1]];
    const d = new Date(base.getFullYear(), MONTHS.indexOf(mon), dd);
    if (+d < +base - 30 * DAY) d.setFullYear(d.getFullYear() + 1);
    return day(d);
  }
  return null;
}

/**
 * Everything still owed, with what is known about where it stands.
 *
 * "Checks progress" without a model and without guessing: the evidence is in
 * the ledger already. A later episode about the same person or the same
 * words is the last time it came up; a document Grove wrote whose title
 * shares its words is a draft that exists. Status is from dates alone.
 */
export function followThrough(ledger, now = new Date()) {
  const items = itemsOf(ledger);
  const owed = items.filter(it => it.open && (it.type === 'promise' || it.type === 'todo'));
  const later = items.filter(it => ['conversation', 'note', 'meeting', 'event', 'idea', 'promise'].includes(it.type));
  const docs = items.filter(it => it.type === 'doc');
  const out = owed.map(p => {
    const made = Date.parse(p.at) || +now;
    const due = dueFrom(`${p.title} ${p.text}`, p.at);
    const mine = new Set(words(`${p.title} ${p.text}`));
    const whoWords = new Set(words((p.who || []).join(' ')));
    const touched = later
      .filter(e => e.id !== p.id && Date.parse(e.at) > made)
      .filter(e => {
        const w = words(`${e.title} ${e.text} ${(e.who || []).join(' ')}`);
        const shared = w.filter(x => mine.has(x)).length;
        return (whoWords.size && w.some(x => whoWords.has(x)) && shared >= 1) || shared >= 3;
      })
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const draft = docs.find(d => words(d.title).filter(x => mine.has(x)).length >= 2);
    const age = Math.floor((+now - made) / DAY);
    const lastTouch = touched[0] ? Date.parse(touched[0].at) : made;
    let status = 'open';
    if (due && +due < +now) status = 'overdue';
    else if (due && +due - +now < 2 * DAY) status = 'due soon';
    else if (!due && (+now - lastTouch) > 14 * DAY) status = 'gone quiet';
    return {
      id: p.id, title: p.title, detail: p.text, who: p.who || [], madeAt: p.at,
      due: due ? due.toISOString() : null, status, ageDays: age,
      lastMention: touched[0] ? { id: touched[0].id, title: touched[0].title, at: touched[0].at } : null,
      draft: draft ? { title: draft.title, url: draft.url } : null,
    };
  });
  const rank = { overdue: 0, 'due soon': 1, 'gone quiet': 2, open: 3 };
  out.sort((a, b) => rank[a.status] - rank[b.status] || (a.due && b.due ? Date.parse(a.due) - Date.parse(b.due) : a.due ? -1 : b.due ? 1 : a.ageDays - b.ageDays));
  const kept = items.filter(it => it.type === 'promise' && !it.open && Date.parse(it.at) > +now - 14 * DAY)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 8)
    .map(it => ({ id: it.id, title: it.title, at: it.at, who: it.who }));
  return { owed: out, kept };
}

/* ------------------------------------------------------------- briefing */

/**
 * The parts of a morning briefing that are facts, not prose: what needs
 * attention, what changed since a given moment, and what matters (the goals).
 * The model only writes the few lines on top, from these, and cites them.
 */
export function briefingFacts(ledger, since, now = new Date()) {
  const L = normalise(ledger);
  const items = itemsOf(ledger);
  const ft = followThrough(ledger, now);
  const sinceMs = Date.parse(since) || (+now - 36 * 3_600_000);
  const attention = [
    ...ft.owed.filter(o => o.status === 'overdue' || o.status === 'due soon').map(o => ({ id: o.id, kind: o.status, text: o.title, who: o.who, due: o.due })),
    ...L.watches.map(w => ({ id: `w:${w.id}`, kind: 'waiting', text: `Waiting on ${w.from || 'a reply'}${w.about ? ` about ${w.about}` : ''}`, who: w.from ? [w.from] : [], since: w.since })),
    ...L.frictions.filter(s => s.raised >= 2 && Date.parse(s.lastAt) > +now - 7 * DAY).map(s => ({ id: `s:${s.id}`, kind: 'keeps happening', text: s.what, count: s.raised })),
    ...ft.owed.filter(o => o.status === 'gone quiet').slice(0, 3).map(o => ({ id: o.id, kind: 'gone quiet', text: o.title, who: o.who, ageDays: o.ageDays })),
  ];
  const changed = items
    .filter(it => ['conversation', 'note', 'meeting', 'event', 'idea', 'promise', 'person', 'project', 'org'].includes(it.type))
    .filter(it => Date.parse(it.at) > sinceMs)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10)
    .map(it => ({ id: it.id, type: it.type, text: it.type === 'person' || it.type === 'project' || it.type === 'org' ? `${it.title}: ${it.text.slice(0, 140)}` : it.title, at: it.at }));
  const matters = L.goals.map(g => ({ id: `g:${g.id}`, text: g.value }));
  // The people most in their life right now, by recency then by mentions.
  const people = L.people.filter(p => p.kind === 'person')
    .sort((a, b) => Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || (b.mentions || 0) - (a.mentions || 0))
    .slice(0, 6).map(p => ({ id: `n:${p.id}`, name: p.name, relation: p.relation || '', lastSeen: p.lastSeen }));
  return { attention, changed, matters, people, owedCount: ft.owed.length };
}

/** An item list written for a model to cite: one line each, id first. */
export function citeable(items) {
  return items.map(it => {
    const when = it.at ? new Date(it.at).toISOString().slice(0, 10) : '';
    const who = it.who?.length ? ` (${it.who.join(', ')})` : '';
    const state = it.open ? ' [still open]' : it.type === 'promise' ? ' [done]' : '';
    return `[${it.id}] ${when} ${it.type}${who}: ${it.title}${it.text && it.text !== it.title ? ` — ${it.text.slice(0, 400)}` : ''}${state}`;
  }).join('\n');
}

/**
 * The answer with its citations made canonical — one [id] per mark, known
 * ids only — and the ids it cited, in order. Models write "[ e:a ]" and
 * "[e:a, n:b]" as often as "[e:a]", and a citation the page cannot read is a
 * claim with no source.
 */
export function canonicalCites(text, items) {
  const known = new Set(items.map(i => i.id));
  const seen = [];
  const out = String(text || '').replace(/\[([^\]]{2,200})\]/g, (whole, inner) => {
    const ids = inner.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
    if (!ids.length || !ids.every(id => /^[nefgswd]:/.test(id))) return whole;
    return ids.filter(id => known.has(id)).map(id => { if (!seen.includes(id)) seen.push(id); return `[${id}]`; }).join('');
  }).replace(/ +([.,;])/g, '$1');
  return { text: out, ids: seen };
}

/** The ids a model's answer cited, in order, kept only when they are real. */
export function citedIds(text, items) {
  return canonicalCites(text, items).ids;
}
