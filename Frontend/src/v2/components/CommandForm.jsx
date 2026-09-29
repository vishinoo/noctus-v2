/**
 * A command as a form, so nobody types "/addsession 2026-10-02 | Strength |
 * 45 | Lower body | High". Picking a command in the bar (or pressing a
 * dashboard button for one) opens its fields with the right input for each:
 *
 *   data commands     the fields the command fills, read from its collection
 *                     (a date picker, a dropdown of the declared options, a
 *                     record from another list, a time, a number)
 *   update / remove   which row: a dropdown of the rows that exist
 *   agent commands    each <placeholder> in its args, matched to the app's
 *                     fields and lists where it names one ("<course>" → your
 *                     courses, "<start date>" → a date), else free text
 *
 * The values are put back together in the command's own format, so the
 * server runs it exactly as if it had been typed.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { FieldInput, fieldSpec, initialValue } from '../lib/fields.jsx';

const flat = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const singular = (s) => flat(s).replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
const human = (s) => { const t = String(s || '').replace(/_/g, ' ').replace(/\bmin\b/, 'minutes').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const TOKEN = /^\$(10|[1-9]|args)$/;

/** The spec for an agent command's placeholder: a field or a list it names, else text. */
function placeholderSpec(inst, raw) {
  // "<ingredient_name>", "<course code>", "<client id>" name the thing itself.
  const name = String(raw).replace(/[_\s](name|id|code|key|title)$/i, '') || raw;
  const n = flat(name);
  const cols = Object.entries(inst.collections || {});
  // A whole list: "<course>", "<supplier>", "<company>" → pick one of its records.
  for (const [k, c] of cols) {
    if (singular(k) !== singular(name) && singular(c.label) !== singular(name)) continue;
    const idF = c.fields[0], nameF = c.fields[1];
    const options = (inst.data?.[k] || []).map(r => ({ value: String(r[idF] ?? ''), label: nameF && r[nameF] && r[nameF] !== r[idF] ? `${r[idF]} · ${r[nameF]}` : String(r[idF] ?? '') })).filter(o => o.value);
    if (options.length) return { kind: 'ref', options };
  }
  // A field of one of them: "<intensity>", "<category>" → that field's input.
  for (const [k, c] of cols) {
    const f = c.fields.find(x => flat(x) === flat(raw) || flat(x) === n || singular(x) === singular(name));
    // A list's own name field ("<case name>", "<title>"): pick one of its records, or type a new one.
    if (f && f === c.fields[0] && (inst.data?.[k] || []).length) {
      const options = [...new Set((inst.data[k] || []).map(r => String(r[f] ?? '')).filter(Boolean))].map(v => ({ value: v, label: v }));
      if (options.length) return { kind: 'choice', options };
    }
    if (f) {
      const spec = fieldSpec(inst, k, f);
      if (spec.kind !== 'text' || spec.suggestions?.length) return spec;
    }
  }
  if (/date|day|when|deadline|start|from|week of/.test(String(raw).toLowerCase())) return { kind: 'date' };
  if (/^(minutes?|hours?|amount|qty|quantity|count|number|price|budget)$/i.test(String(raw).trim())) return { kind: 'number' };
  return { kind: 'text', suggestions: [] };
}

/**
 * The inputs a command needs, and how to turn their values back into the
 * command's text. { inputs: [{ key, label, spec, required }], build(values) }.
 * No inputs means it runs as it is.
 */
export function commandInputs(inst, cmd) {
  const e = cmd.effect;
  const col = e && inst.collections?.[e.collection];
  // A data command whose fields are filled from numbered parts ($1, $2…) or all of it ($args).
  if (col && e.type === 'add') {
    const slots = Object.entries(e.fields || {}).filter(([, v]) => TOKEN.test(String(v)));
    if (slots.length && slots.length === Object.values(e.fields).filter(v => /\$/.test(String(v))).length) {
      const inputs = slots.map(([f, v]) => ({ key: f, token: String(v).slice(1), label: human(f), spec: fieldSpec(inst, e.collection, f) }))
        .sort((a, b) => (a.token === 'args' ? 0 : +a.token) - (b.token === 'args' ? 0 : +b.token));
      inputs[0].required = true;
      return {
        inputs, verb: `Add to ${col.label || e.collection}`,
        build: (vals) => {
          const whole = inputs.find(i => i.token === 'args');
          if (whole) return `${cmd.name} ${vals[whole.key] ?? ''}`.trim();
          const max = Math.max(...inputs.map(i => +i.token));
          const parts = Array.from({ length: max }, (_, i) => String(vals[inputs.find(x => +x.token === i + 1)?.key] ?? '').replace(/\|/g, '/').trim());
          while (parts.length > 1 && !parts[parts.length - 1]) parts.pop();
          return `${cmd.name} ${parts.join(' | ')}`.trim();
        },
      };
    }
  }
  if (col && (e.type === 'update' || e.type === 'remove')) {
    const [[f, v]] = Object.entries(e.match || {});
    if (TOKEN.test(String(v))) {
      const rows = inst.data?.[e.collection] || [];
      const options = [...new Set(rows.map(r => String(r[f] ?? '')).filter(Boolean))].map(x => ({ value: x, label: x }));
      return {
        inputs: [{ key: f, label: human(f), required: true, spec: options.length ? { kind: 'choice', options } : { kind: 'text', suggestions: [] } }],
        verb: e.type === 'remove' ? 'Remove' : 'Update',
        build: (vals) => `${cmd.name} ${vals[f] ?? ''}`.trim(),
      };
    }
  }
  // Anything else: its <required> and [optional] placeholders.
  const found = [...String(cmd.args || '').matchAll(/<([^>|]+)>?|\[([^\]|]+)\]?/g)].map(m => ({ name: (m[1] || m[2]).trim(), required: !!m[1] }))
    .filter(p => p.name && !/^(request|anything|args?|question|text|message)$/i.test(p.name));
  const freeform = /<(request|anything|question|text|message)>/i.test(String(cmd.args || ''));
  const inputs = found.map((p, i) => ({ key: `a${i}`, label: human(p.name), required: p.required, spec: placeholderSpec(inst, p.name) }));
  if (freeform && !inputs.length) inputs.push({ key: 'a0', label: 'What should it do?', required: true, spec: { kind: 'text', suggestions: [] }, wide: true });
  const sep = /\|/.test(String(cmd.args || '')) ? ' | ' : ' ';
  return {
    inputs, verb: 'Run',
    build: (vals) => `${cmd.name} ${inputs.map(i => String(vals[i.key] ?? '').trim()).filter((v, i, a) => v || a.slice(i + 1).some(Boolean)).join(sep)}`.trim(),
  };
}

export default function CommandForm({ inst, cmd, agentName, onRun, onClose, initial = '' }) {
  const shape = useMemo(() => commandInputs(inst, cmd), [inst, cmd]);
  const first = useRef(null);
  const [vals, setVals] = useState(() => {
    // Adding a row: dates start at today and a status starts at its first stage.
    const start = (i) => shape.verb === 'Run' ? '' : i.spec.kind === 'date' ? initialValue(i.spec)
      : i.spec.kind === 'choice' && /status|stage|state/i.test(i.key) ? i.spec.options[0]?.value || '' : '';
    const v = Object.fromEntries(shape.inputs.map(i => [i.key, start(i)]));
    // Whatever was already typed after the command fills the first box.
    if (initial && shape.inputs[0]) v[shape.inputs[0].key] = initial;
    return v;
  });
  useEffect(() => { first.current?.querySelector('input, select')?.focus(); }, []);
  const missing = shape.inputs.filter(i => i.required && !String(vals[i.key] ?? '').trim());
  const submit = () => { if (missing.length) return; onRun(shape.build(vals)); };

  return (
    <form className="cmdform" onSubmit={e => { e.preventDefault(); submit(); }}
      onKeyDownCapture={e => {
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); }
      }}>
      <div className="cf-h">
        <span className="cf-n">{cmd.name}</span>
        <span className="grow">{cmd.description}</span>
        {agentName && <span className="cf-who">→ {agentName}</span>}
        <button type="button" className="btn g icon sm" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div className="cf-grid" ref={first}>
        {shape.inputs.map(i => (
          <label key={i.key} className={`cf-f${i.wide || i.spec.kind === 'text' && shape.inputs.length === 1 ? ' wide' : ''}`}>
            <span>{i.label}{!i.required && shape.verb === 'Run' && <em> optional</em>}</span>
            <FieldInput spec={i.spec} value={vals[i.key]} placeholder={i.label} listId={`cf-${cmd.name}-${i.key}`}
              onChange={v => setVals(s => ({ ...s, [i.key]: v }))} />
          </label>
        ))}
      </div>
      <div className="cf-f2">
        <span className="dim">{missing.length ? `Needs ${missing.map(m => m.label.toLowerCase()).join(', ')}` : shape.build(vals)}</span>
        <button type="button" className="btn g sm" onClick={onClose}>Cancel</button>
        <button className="btn acc sm" disabled={missing.length > 0}>{shape.verb}</button>
      </div>
    </form>
  );
}

/** Does this command need anything filled in before it runs? */
export const needsInputs = (inst, cmd) => commandInputs(inst, cmd).inputs.length > 0;
