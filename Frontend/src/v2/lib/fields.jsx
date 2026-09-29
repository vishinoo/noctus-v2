/**
 * What kind of input each field of an app's data should get, so entering data
 * is picking rather than typing:
 *
 *   ref     a record from another collection ("course" → your courses)
 *   choice  a fixed set: the collection's declared options, else values it
 *           already has plus sensible defaults for its name (urgency, status…)
 *   date    a date picker            time    a time dropdown (every 15 min)
 *   number  a number input           text    free text, suggesting past values
 *
 * Choices always allow "Other…", so a new option is one click and a word away,
 * and from then on it's in the list.
 */
import React, { useMemo, useState } from 'react';

const NUMERIC = ['number', 'money', 'percent'];

// Defaults by field name, used only when the app declared no options.
const NAMED = [
  [/urgen/i, ['Urgent', 'Soon', 'Normal', 'Not urgent']],
  [/priorit|severity|risk|importance/i, ['High', 'Medium', 'Low']],
  [/status|state|progress/i, ['To do', 'In progress', 'Done']],
  [/feel|mood|energy|effort/i, ['Great', 'Good', 'Okay', 'Tired', 'Rough']],
  [/^(paid|done|complete|completed|submitted|active)$/i, ['Yes', 'No']],
  [/weekday|^day$/i, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']],
];
const CHOICE_NAME = /status|stage|urgen|priorit|level|state|feel|mood|risk|effort|type|kind|category|tag|tier|severity|result|paid|done|weekday|^day$|frequency|channel|source/i;

// courses → course, classes → class, categories → category, boxes → box
const singular = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
const baseOf = (f) => singular(String(f).replace(/_(code|id|name|ref|key)$/i, ''));
const GENERIC = /^(name|title|date|id|item|description|notes?|label|type|status|email|phone)$/i;

export const TIMES = (() => {
  const out = [];
  for (let m = 6 * 60; m <= 22 * 60; m += 15) {
    const h = Math.floor(m / 60), mm = m % 60;
    out.push(`${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`);
  }
  return out;
})();

/** The input spec for field `f` of collection `key` in `inst`. */
export function fieldSpec(inst, key, f) {
  const col = inst.collections?.[key] || { fields: [] };
  const type = col.types?.[f];
  const rows = inst.data?.[key] || [];
  const values = [...new Set(rows.map(r => String(r[f] ?? '').trim()).filter(Boolean))];

  // A record from another collection: declared, or a field named after one.
  let refKey = col.refs?.[f];
  if (!refKey && !NUMERIC.includes(type) && type !== 'date') {
    // Generic names ("name", "title", "date") are every list's own field, not a link to another list.
    refKey = Object.entries(inst.collections || {}).find(([ck, c]) => ck !== key && c.fields?.length &&
      ((c.fields[0] === f && !GENERIC.test(f)) || singular(ck) === baseOf(f) || singular(c.label) === baseOf(f)))?.[0];
  }
  if (refKey && inst.collections?.[refKey]) {
    const rc = inst.collections[refKey];
    const opts = (inst.data?.[refKey] || []).map(r => ({ value: String(r[rc.fields[0]] ?? ''), label: rc.fields[1] && r[rc.fields[1]] && r[rc.fields[1]] !== r[rc.fields[0]] ? `${r[rc.fields[0]]} · ${r[rc.fields[1]]}` : String(r[rc.fields[0]] ?? '') }))
      .filter(o => o.value);
    if (opts.length) return { kind: 'ref', options: mergeOpts(opts, values), refLabel: rc.label };
  }
  if (type === 'date' || (!type && /date|deadline|due$|^due|_on$|birthday/i.test(f))) return { kind: 'date' };
  if (type === 'time' || (!type && /(^|_)(time|start|end|hour)s?$|_at$/i.test(f))) return { kind: 'time', options: mergeOpts(TIMES.map(t => ({ value: t, label: t })), values) };
  if (NUMERIC.includes(type)) return { kind: 'number' };

  const declared = col.options?.[f];
  const named = NAMED.find(([re]) => re.test(f))?.[1];
  const repeats = values.length >= 2 && values.length <= 8 && rows.length >= values.length * 1.5 && values.every(v => v.length <= 24);
  if (declared?.length || type === 'status' || CHOICE_NAME.test(f) || repeats) {
    const base = declared?.length ? declared : named || [];
    return { kind: 'choice', options: mergeOpts(base.map(v => ({ value: v, label: v })), values) };
  }
  return { kind: 'text', suggestions: values.slice(0, 40) };
}

// "BIO 101", "bio101" and "BIO-101" are the same thing.
export const sameValue = (a, b) => String(a ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') === String(b ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function mergeOpts(opts, values) {
  return [...opts, ...values.filter(v => !opts.some(o => sameValue(o.value, v))).map(v => ({ value: v, label: v }))];
}

/** Normalise what an input produced for storage (numbers as numbers). */
export function toStored(spec, v) {
  if (spec.kind === 'number' && String(v).trim() !== '' && Number.isFinite(Number(String(v).replace(/[^0-9.\-]/g, '')))) return Number(String(v).replace(/[^0-9.\-]/g, ''));
  return v;
}

const OTHER = '__other__';

/**
 * One field's input. `onCommit` (editing a table cell in place) saves as soon
 * as a dropdown is picked, or on Enter / blur for typed values; without it the
 * input just updates the value (a form). "Other…" switches a dropdown to text.
 */
export function FieldInput({ spec, value, onChange, onCommit, onCancel, placeholder, autoFocus, className = '', listId }) {
  const [other, setOther] = useState(false);
  const v = value ?? '';
  const keys = (e) => { if (e.key === 'Enter') { e.preventDefault(); onCommit?.(); } if (e.key === 'Escape') onCancel?.(); };
  const cls = `field ${className}`;

  if ((spec.kind === 'choice' || spec.kind === 'ref' || spec.kind === 'time') && !other) {
    // Match the stored value loosely, so "BIO 101" selects the BIO101 record.
    const match = spec.options.find(o => o.value === String(v)) || spec.options.find(o => sameValue(o.value, v));
    const known = !!match;
    return (
      <select className={`${cls} fsel`} autoFocus={autoFocus} value={known ? match.value : v ? OTHER : ''}
        onChange={e => { if (e.target.value === OTHER) { setOther(true); return; } onChange(e.target.value); onCommit?.(e.target.value); }}
        onBlur={() => onCancel?.()} onKeyDown={e => { if (e.key === 'Escape') onCancel?.(); }} aria-label={placeholder}>
        <option value="">{placeholder || 'Choose…'}</option>
        {spec.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        {v && !known && <option value={OTHER}>{String(v)}</option>}
        <option value={OTHER}>Other…</option>
      </select>
    );
  }
  if (spec.kind === 'date') {
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
    return <input className={cls} type="date" autoFocus={autoFocus} value={iso || ''} onChange={e => onChange(e.target.value)} onKeyDown={keys} onBlur={() => onCommit?.()} aria-label={placeholder} />;
  }
  return (
    <>
      <input className={cls} type={spec.kind === 'number' ? 'number' : 'text'} step="any" autoFocus={autoFocus || other} placeholder={other ? `New ${String(placeholder || 'option').toLowerCase()}` : placeholder}
        value={v} list={spec.kind === 'text' && spec.suggestions?.length ? listId : undefined}
        onChange={e => onChange(e.target.value)} onKeyDown={keys} onBlur={() => onCommit?.()} />
      {spec.kind === 'text' && spec.suggestions?.length > 0 && listId && (
        <datalist id={listId}>{spec.suggestions.map(s => <option key={s} value={s} />)}</datalist>
      )}
    </>
  );
}

/** Specs for every field of a collection, memoised on the app's data. */
export function useFieldSpecs(inst, key, fields) {
  return useMemo(() => Object.fromEntries(fields.map(f => [f, fieldSpec(inst, key, f)])), [inst, key, fields.join('|')]);
}

/** A sensible starting value for a new row's field (today for dates). */
export function initialValue(spec) {
  return spec.kind === 'date' ? new Date().toLocaleDateString('en-CA') : '';
}
