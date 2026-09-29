/**
 * An app's categories: the sections its work falls into, each one clickable
 * for everything about it — its rows, its files, and commands run for it.
 *
 * They're worked out from the app's own data, so every app gets sensible ones
 * with no setup:
 *
 *   by field    a grouping field the app declares options for (stock by
 *               category: Produce, Dairy…; tasks by area). Preferred when the
 *               app has one, because it's how the user sorts their things.
 *   by record   the collection other data points at: courses (deadlines and
 *               lectures name a course), suppliers, clients, companies. Each
 *               record is a category.
 *
 * The user can rename them, describe them, nest them (subcategories), colour,
 * hide or add them in Settings; those edits are stored in inst.categories and
 * laid over the derived list, so new records still appear by themselves.
 */

const flat = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// courses → course, classes → class, categories → category, boxes → box
const singular = (s) => flat(s).replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
const baseOf = (f) => singular(String(f).replace(/_(code|id|name|ref|key)$/i, ''));
// Generic names ("name", "title") are every list's own field, not a link to another list.
const GENERIC = /^(name|title|date|id|item|description|notes?|label|type|status|email|phone)$/i;
const GROUPING = /^(category|categories|type|kind|group|department|area|section|subject|class|course|project|team|station|location|zone|aisle)$/i;
export const COLORS = ['#5b8aff', '#a78bfa', '#2dd4bf', '#f472b6', '#38bdf8', '#f59e0b', '#34d399', '#fb7185'];

/** Fields in `col` that point at collection `hubKey` (declared refs, or named after it). */
function refFields(inst, colKey, hubKey) {
  const col = inst.collections[colKey];
  const hub = inst.collections[hubKey];
  if (!col || !hub || colKey === hubKey) return [];
  return col.fields.filter(f => col.refs?.[f] === hubKey || (f === hub.fields[0] && !GENERIC.test(f)) || baseOf(f) === singular(hubKey) || baseOf(f) === singular(hub.label));
}

/** How the app's categories are defined: { kind: 'record'|'field', collection, field?, label } or null. */
export function deriveBasis(inst) {
  const cols = inst.collections || {};
  // 1. A grouping field with declared options, in the collection that has it.
  for (const [k, c] of Object.entries(cols)) {
    const f = c.fields.find(x => GROUPING.test(x) && (c.options?.[x]?.length || (inst.data?.[k] || []).some(r => String(r[x] ?? '').trim())));
    if (f && c.options?.[f]?.length) return { kind: 'field', collection: k, field: f, label: f.replace(/_/g, ' ') };
  }
  // 2. The collection other data points at most.
  let best = null;
  for (const hubKey of Object.keys(cols)) {
    if (!(inst.data?.[hubKey] || []).length) continue;
    const pointers = Object.keys(cols).reduce((n, k) => n + refFields(inst, k, hubKey).length, 0)
      + (inst.uploads || []).filter(u => u.linkTo === hubKey).length;
    if (pointers && (!best || pointers > best.pointers)) best = { hubKey, pointers };
  }
  if (best) return { kind: 'record', collection: best.hubKey, label: cols[best.hubKey].label };
  // 3. Any grouping field with values.
  for (const [k, c] of Object.entries(cols)) {
    const f = c.fields.find(x => GROUPING.test(x));
    if (f && new Set((inst.data?.[k] || []).map(r => String(r[f] ?? '').trim()).filter(Boolean)).size >= 2) return { kind: 'field', collection: k, field: f, label: f.replace(/_/g, ' ') };
  }
  return null;
}

/** The derived category list for a basis. */
function derivedItems(inst, basis) {
  if (!basis) return [];
  const col = inst.collections?.[basis.collection];
  const rows = inst.data?.[basis.collection] || [];
  if (!col) return [];
  if (basis.kind === 'record') {
    const [idF, nameF] = col.fields;
    return rows.map(r => ({ key: String(r[idF] ?? '').trim(), label: String(r[idF] ?? '').trim(), subtitle: nameF && r[nameF] && r[nameF] !== r[idF] ? String(r[nameF]) : '' })).filter(x => x.key);
  }
  const values = [...(col.options?.[basis.field] || []), ...rows.map(r => String(r[basis.field] ?? '').trim())].filter(Boolean);
  const seen = new Set();
  return values.filter(v => !seen.has(flat(v)) && seen.add(flat(v))).map(v => ({ key: v, label: v, subtitle: '' }));
}

/** Whether `row` of collection `colKey` belongs to category `key`. */
export function rowInCategory(inst, basis, colKey, row, key) {
  if (!basis) return false;
  const same = (v) => flat(v) && flat(v) === flat(key);
  if (basis.kind === 'field') {
    if (colKey === basis.collection) return same(row[basis.field]);
    // Rows elsewhere that name a row of the grouped collection in this category.
    const col = inst.collections[colKey];
    const src = inst.collections[basis.collection];
    const f = col.fields.find(x => col.refs?.[x] === basis.collection || (x === src.fields[0] && !GENERIC.test(x)));
    if (!f) return col.fields.some(x => x === basis.field && same(row[x]));
    return (inst.data?.[basis.collection] || []).some(r => same(r[basis.field]) && flat(r[src.fields[0]]) === flat(row[f]));
  }
  if (colKey === basis.collection) return same(row[inst.collections[colKey].fields[0]]);
  return refFields(inst, colKey, basis.collection).some(f => same(row[f]));
}

/**
 * The categories as the app page shows them: the basis, and each category
 * with its label, parent, description, colour and how much is in it.
 */
export function categoriesView(inst) {
  const saved = inst.categories || {};
  const basis = saved.basis || deriveBasis(inst);
  if (!basis) return { basis: null, items: [] };
  const derived = derivedItems(inst, basis);
  const custom = Array.isArray(saved.items) ? saved.items : [];
  const byKey = new Map(custom.map(x => [flat(x.key), x]));
  // Custom order first (with their edits), then anything new in the data.
  const merged = [
    ...custom.map(c => ({ ...(derived.find(d => flat(d.key) === flat(c.key)) || { subtitle: '' }), ...c })),
    ...derived.filter(d => !byKey.has(flat(d.key))),
  ];
  const items = merged.filter(x => !x.hidden).map((x, i) => {
    const counts = {};
    for (const [k, rows] of Object.entries(inst.data || {})) {
      const n = (rows || []).filter(r => rowInCategory(inst, basis, k, r, x.key)).length;
      if (n) counts[k] = n;
    }
    const files = (inst.files || []).filter(f => flat(f.ref) && flat(f.ref) === flat(x.key)).length;
    return {
      key: x.key, label: x.label || x.key, subtitle: x.subtitle || '', parent: x.parent || null,
      description: x.description || '', color: x.color || COLORS[i % COLORS.length], counts, files, custom: !!byKey.get(flat(x.key)),
    };
  });
  return { basis, items, hidden: merged.filter(x => x.hidden).map(x => ({ key: x.key, label: x.label || x.key })), custom: !!saved.items };
}

/** Rows and files in one category, bounded, for an agent working on it. */
export function categoryFocus(inst, key) {
  const view = categoriesView(inst);
  const cat = view.items.find(x => flat(x.key) === flat(key));
  if (!cat || !view.basis) return null;
  const rows = {};
  for (const [k, list] of Object.entries(inst.data || {})) {
    const inIt = (list || []).filter(r => rowInCategory(inst, view.basis, k, r, cat.key)).slice(0, 40);
    if (inIt.length) rows[k] = inIt;
  }
  const children = view.items.filter(x => x.parent && flat(x.parent) === flat(cat.key)).map(x => x.label);
  return { key: cat.key, label: cat.label, description: cat.description, subcategories: children, rows };
}

/** Validate a Settings edit to the categories. */
export function cleanCategories(inst, body = {}) {
  if (body.reset) return undefined;
  const out = {};
  const b = body.basis;
  if (b && typeof b === 'object' && inst.collections?.[b.collection]) {
    if (b.kind === 'field' && inst.collections[b.collection].fields.includes(b.field)) out.basis = { kind: 'field', collection: b.collection, field: b.field, label: String(b.field).replace(/_/g, ' ') };
    if (b.kind === 'record') out.basis = { kind: 'record', collection: b.collection, label: inst.collections[b.collection].label };
  }
  if (Array.isArray(body.items)) {
    const keys = new Set();
    out.items = body.items.slice(0, 60).map(x => {
      const key = String(x?.key || x?.label || '').trim().slice(0, 60);
      if (!key || keys.has(flat(key))) return null;
      keys.add(flat(key));
      return {
        key, label: String(x.label || key).trim().slice(0, 60),
        ...(x.parent ? { parent: String(x.parent).slice(0, 60) } : {}),
        ...(x.description ? { description: String(x.description).slice(0, 300) } : {}),
        ...(/^#[0-9a-f]{6}$/i.test(x.color || '') ? { color: x.color } : {}),
        ...(x.hidden ? { hidden: true } : {}),
      };
    }).filter(Boolean);
    // A parent must be another category, and not itself.
    for (const it of out.items) if (it.parent && (!keys.has(flat(it.parent)) || flat(it.parent) === flat(it.key))) delete it.parent;
  }
  return out;
}
