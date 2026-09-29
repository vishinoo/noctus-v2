/**
 * An app's look: the icon on its tile and the colour it wears (tile, banner,
 * charts, highlights).
 *
 * The model picks both when it designs an app, from the vocabularies here.
 * Each icon and colour carries what it suits, so the pick follows the
 * subject instead of the prompt's one example. Then lookFor() makes the
 * result distinct from the user's other apps: two apps on a home screen
 * should never share a tile. A missing or unknown pick falls back to keyword
 * matching on the description.
 *
 * Every colour keeps the white tile icon readable (contrast >= 4.5:1), which
 * also holds it up as an accent on both the dark and light themes. The
 * palette is ordered by hue, so stepping to a neighbour keeps the feel.
 */

// icon → the subjects it suits. Icons live in Frontend/src/v2/lib/icons.jsx.
export const ICON_SUBJECTS = {
  cap: 'school, courses, exams',
  book: 'reading, notes, research, writing',
  flask: 'science, experiments, lab work',
  lang: 'languages, translation, vocabulary, spanish, french, german, japanese',
  bank: 'banking, investing, deals',
  wallet: 'budget, personal money, spending',
  receipt: 'invoices, expenses, bills',
  chart: 'metrics, analytics, reporting',
  trend: 'growth, sales, markets',
  news: 'news, briefings, digests',
  brief: 'jobs, career, clients, applications',
  users: 'team, people, CRM, hiring',
  building: 'company, property, real estate',
  store: 'shop, retail, e-commerce',
  cart: 'shopping, orders, purchasing',
  pkg: 'inventory, stock, shipping',
  truck: 'deliveries, logistics, suppliers',
  food: 'restaurant, cooking, meals, recipes',
  cup: 'cafe, coffee, hospitality',
  dumbbell: 'gym, strength, lifting, workouts',
  pulse: 'fitness, running, cardio, health, steps',
  ball: 'sports, basketball, football, soccer, tennis, matches, tournaments',
  wave: 'swimming, swim, pool, surfing, sailing',
  trophy: 'competitions, winning, challenges',
  heart: 'wellbeing, relationships, care',
  pill: 'medication, medical, clinic',
  moon: 'sleep, habits, evening routines',
  leaf: 'garden, plants, houseplants, sustainability',
  paw: 'pets, dogs, cats, puppy, animals, vets',
  map: 'travel, trips, places',
  car: 'cars, driving, commuting',
  home: 'household, chores, family',
  music: 'music, guitar, piano, songs, bands',
  mic: 'podcasts, speaking, interviews',
  camera: 'photography, photos, instagram, social media',
  film: 'video, film, YouTube',
  brush: 'art, design, creative work',
  pen: 'writing, blogging, essays, content',
  game: 'gaming, streaming',
  code: 'software, engineering, code',
  wrench: 'repairs, maintenance, DIY',
  shield: 'legal, security, compliance',
  rocket: 'startups, launches, projects',
  target: 'goals, focus, habits',
  cal: 'schedules, events, bookings',
  inbox: 'email, requests, support',
  mail: 'outreach, newsletters, campaigns',
  search: 'research, monitoring, scouting',
  globe: 'international, web, communities',
  bulb: 'ideas, brainstorming',
  list: 'tasks, checklists, to-dos',
};
export const ICONS = [...Object.keys(ICON_SUBJECTS), 'grid'];

// Colours by hue. name → [hex, the subjects it suits].
const PALETTE = [
  ['red', '#dc2626', 'urgent work, competition, sport'],
  ['crimson', '#be123c', 'health, medical, passion'],
  ['pink', '#be185d', 'beauty, social, lifestyle'],
  ['magenta', '#a21caf', 'creative, music, entertainment'],
  ['purple', '#7e22ce', 'art, design, imagination'],
  ['violet', '#6d28d9', 'careers, strategy, premium'],
  ['indigo', '#4338ca', 'code, product, deep work'],
  ['royal', '#3b5bdb', 'study, learning, focus'],
  ['blue', '#2563eb', 'business, productivity, communication'],
  ['navy', '#1e40af', 'finance, banking, legal'],
  ['ocean', '#0369a1', 'water, travel, calm'],
  ['cyan', '#0e7490', 'email, support, tech'],
  ['teal', '#0f766e', 'research, wellbeing, science'],
  ['emerald', '#047857', 'money, growth, investing'],
  ['green', '#15803d', 'plants, sustainability, outdoors'],
  ['olive', '#4d7c0f', 'garden, farming, food produce'],
  ['gold', '#a16207', 'awards, hospitality, premium'],
  ['amber', '#b45309', 'startups, energy, launches'],
  ['orange', '#c2410c', 'training, fitness, food'],
  ['rust', '#9a3412', 'crafts, making, repairs'],
  ['slate', '#475569', 'operations, admin, tools'],
];
export const TINTS = PALETTE.map(p => p[1]);
const BY_NAME = new Map(PALETTE.map(([n, h]) => [n, h]));

// Prompt lines for the designer. Both lists carry what each entry suits.
export const LOOK_GUIDE = {
  icon: `<the icon that shows what this app is about, one of: ${Object.entries(ICON_SUBJECTS).map(([k, v]) => `${k} (${v})`).join('; ')}. Pick the most specific one for the subject; 'target' and 'list' only when nothing else fits>`,
  accent: `<the app's colour: the name of one of ${PALETTE.map(([n, , s]) => `${n} (${s})`).join('; ')}. Pick by the subject's feel, not by habit>`,
};

const rgb = (hex) => [1, 3, 5].map(i => parseInt(String(hex).slice(i, i + 2), 16));
// The palette entry closest to any colour, so apps made before this palette
// (or built-ins with their own hex) still count as holding a hue.
function hueIndex(hex) {
  const exact = TINTS.indexOf(String(hex || '').toLowerCase());
  if (exact >= 0 || !/^#[0-9a-f]{6}$/i.test(String(hex || ''))) return exact;
  const c = rgb(hex);
  let best = -1, bestD = Infinity;
  TINTS.forEach((t, i) => { const d = rgb(t).reduce((sum, v, k) => sum + (v - c[k]) ** 2, 0); if (d < bestD) { best = i; bestD = d; } });
  return best;
}
const hash = (s) => Math.abs([...String(s)].reduce((h, c) => h * 31 + c.charCodeAt(0) | 0, 7));

function tintFrom(accent) {
  const a = String(accent || '').trim().toLowerCase();
  return BY_NAME.get(a) || (TINTS.includes(a) ? a : null);
}

// Words in the description → icons and colours, for when the model's pick is
// missing or already taken. A word matches a subject when one is the other
// plus a short ending (swim/swimming, plant/plants, vet/vets).
const wordsOf = (text) => String(text).toLowerCase().match(/[a-z]+/g) || [];
const near = (w, k) => w.length >= 3 && k.length >= 3 && (w.startsWith(k) || k.startsWith(w)) && Math.abs(w.length - k.length) <= 3;
const scoreFor = (words, subjects) => subjects.toLowerCase().split(/[, ]+/).filter(k => words.some(w => near(w, k))).length;

function iconsFromText(text) {
  const words = wordsOf(text);
  return Object.entries(ICON_SUBJECTS).map(([icon, subjects]) => [icon, scoreFor(words, subjects)])
    .filter(h => h[1]).sort((a, b) => b[1] - a[1]).map(h => h[0]);
}

function tintFromText(text) {
  const words = wordsOf(text);
  let best = null, bestScore = 0;
  for (const [, hex, subjects] of PALETTE) {
    const score = scoreFor(words, subjects);
    if (score > bestScore) { best = hex; bestScore = score; }
  }
  return best;
}

/**
 * The icon and tint a new app wears. `spec` is the model's design
 * ({ icon, accent }), `text` the user's description, and `others` the user's
 * existing apps ({ icon, tint }).
 */
export function lookFor({ spec = {}, text = '', others = [] } = {}) {
  const usedHues = new Set(others.map(o => hueIndex(o.tint)).filter(i => i >= 0));
  const usedIcons = new Set(others.map(o => o.icon));

  // Icon: the model's pick, unless another app already has it and the
  // description suggests an unused one that fits.
  const picks = [spec.icon, ...iconsFromText(text)].filter(i => ICONS.includes(i));
  const icon = picks.find(i => !usedIcons.has(i)) || picks[0] || 'grid';

  // Colour: the model's pick (or the description's, or a stable hash), then
  // the nearest hue no other app is using. An app that had to share its icon
  // also keeps well clear of that app's hue, so the two tiles still read as
  // different at a glance. Only when the palette runs out may colours repeat,
  // and never on the same icon.
  const n = TINTS.length;
  const start = hueIndex(tintFrom(spec.accent) || tintFromText(text) || TINTS[hash(text) % n]);
  const sameIcon = others.filter(o => o.icon === icon).map(o => hueIndex(o.tint)).filter(i => i >= 0);
  const clear = (i) => sameIcon.every(j => Math.min(Math.abs(i - j), n - Math.abs(i - j)) >= 4);
  const order = [start];
  for (let step = 1; step < n; step++) order.push((start + step) % n, (start - step + n) % n);
  const pick = order.find(i => !usedHues.has(i) && clear(i))
    ?? order.find(i => !usedHues.has(i))
    ?? order.find(i => clear(i) && !sameIcon.includes(i))
    ?? start;
  return { icon, tint: TINTS[pick] };
}
