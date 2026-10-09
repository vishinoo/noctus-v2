/**
 * One item's own page: click an item's name in a table, list or board and it
 * opens here. Built from the app's own lists, so every app gets it:
 *
 *   its fields      editable in place, its link opens
 *   its things      rows of other lists that point at it (a listing's
 *                   contacts and their emails, a course's assignments, a
 *                   client's invoices), each list with an Add form already
 *                   linked to this item
 *   do it for this  the app's commands that work on one item (draft the
 *                   networking email to this listing's contacts), one click
 *   results         what the agents made about it
 *
 * Everything saves through `setRows`, the same path as the rest of the dashboard.
 */
import React, { useMemo, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { FieldInput, useFieldSpecs, toStored, initialValue, sameValue } from '../lib/fields.jsx';
import { timeAgo } from '../lib/appsApi.js';
import { useV2 } from '../lib/v2store.js';

const label = (f) => String(f || '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
const flat = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const singular = (s) => flat(s).replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1');
const isUrl = (v) => /^https?:\/\/\S+/.test(String(v || ''));
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());

/** One field, edited in place (the same behaviour as a table cell). */
function EditField({ spec, value, listId, onSave, onDone }) {
  const [v, setV] = useState(value ?? '');
  const commit = (picked) => { onDone(); const next = toStored(spec || {}, picked !== undefined ? picked : v); if (String(next) !== String(value ?? '')) onSave(next); };
  return <FieldInput spec={spec || { kind: 'text' }} value={v} onChange={setV} onCommit={commit} onCancel={onDone} autoFocus listId={listId} className="cell-in" />;
}

/** Lists that point at `key`'s items: [{ key, col, field }]. */
export function childLists(inst, key) {
  const parent = inst.collections?.[key];
  if (!parent) return [];
  const names = new Set([singular(key), singular(parent.label), flat(parent.fields[0])]);
  return Object.entries(inst.collections).filter(([k]) => k !== key).flatMap(([k, col]) => {
    const f = col.fields.find(x => col.refs?.[x] === key) || col.fields.find(x => names.has(singular(x)) && !/^(name|title|email|status|notes?)$/i.test(x));
    return f ? [{ key: k, col, field: f }] : [];
  });
}

/** Commands that do a job for one item of `key`: their argument names the item. */
function itemCommands(inst, key) {
  const parent = inst.collections[key];
  const words = [singular(key), singular(parent.label), flat(parent.fields[0])];
  // Batch commands count too: "/draft <position>" writes to every contact of this listing.
  return (inst.commands || []).filter(c => c.agent && !c.hidden).filter(c => {
    const args = String(c.args || '').toLowerCase().match(/<([^>]+)>/g) || [];
    return args.length >= 1 && args.length <= 2 && args.some(a => words.some(w => w && singular(a.replace(/[<>]/g, '')).includes(w)));
  }).slice(0, 4);
}

function ChildList({ inst, child, itemKey, setRows }) {
  const rows = inst.data?.[child.key] || [];
  const mine = rows.map((r, i) => ({ r, i })).filter(({ r }) => sameValue(r[child.field], itemKey));
  const fields = child.col.fields.filter(f => f !== child.field);
  const specs = useFieldSpecs(inst, child.key, child.col.fields);
  const blank = () => Object.fromEntries(fields.map(f => [f, initialValue(specs[f])]));
  const [row, setRow] = useState(blank);
  const [adding, setAdding] = useState(false);
  const shown = fields.slice(0, 3);
  const add = (e) => {
    e.preventDefault();
    if (!fields.some(f => String(row[f] ?? '').trim() && String(row[f]) !== initialValue(specs[f]))) return;
    setRows(child.key, [...rows, { ...Object.fromEntries(child.col.fields.map(f => [f, f === child.field ? itemKey : toStored(specs[f], row[f])])) }]);
    setRow(blank());
  };
  return (
    <section className="rp-sec">
      <div className="rp-h"><h4>{child.col.label}<span>{mine.length}</span></h4>
        {!adding && <button className="btn g sm" onClick={() => setAdding(true)}><Icon name="plus" />Add</button>}</div>
      {mine.map(({ r, i }) => (
        <div className="rp-child" key={i}>
          <div className="grow">
            <div className="t">{String(r[fields[0]] ?? '') || '—'}</div>
            <div className="m">{shown.slice(1).map(f => r[f] && (isEmail(r[f])
              ? <a key={f} href={`mailto:${r[f]}`} onClick={e => e.stopPropagation()}>{r[f]}</a>
              : <span key={f}>{String(r[f])}</span>))}</div>
          </div>
          <button className="btn g icon sm" aria-label="Remove" onClick={() => setRows(child.key, rows.filter((_, j) => j !== i))}><Icon name="x" size={13} /></button>
        </div>
      ))}
      {!mine.length && !adding && <div className="rp-empty">None yet.</div>}
      {adding && (
        <form className="rp-add" onSubmit={add}>
          {fields.slice(0, 5).map((f, n) => (
            <FieldInput key={f} spec={specs[f]} value={row[f]} onChange={v => setRow(x => ({ ...x, [f]: v }))} placeholder={label(f)} autoFocus={n === 0} listId={`rp-${child.key}-${f}`} />
          ))}
          <div className="rp-addb"><button className="btn acc sm">Add</button><button type="button" className="btn g sm" onClick={() => setAdding(false)}>Done</button></div>
        </form>
      )}
    </section>
  );
}

export default function RecordPage({ inst, collection, index, outputs = [], setRows, run, onOpen, onClose }) {
  const col = inst.collections?.[collection];
  const rows = inst.data?.[collection] || [];
  const r = rows[index];
  const specs = useFieldSpecs(inst, collection, col?.fields || []);
  const children = useMemo(() => childLists(inst, collection), [inst, collection]);
  const cmds = useMemo(() => (col ? itemCommands(inst, collection) : []), [inst, collection, col]);
  const [editing, setEditing] = useState(null);
  if (!col || !r) return null;
  const key = r[col.fields[0]];
  const link = col.fields.find(f => isUrl(r[f]));
  const save = (f, v) => setRows(collection, rows.map((x, j) => (j === index ? { ...x, [f]: v } : x)));
  const about = outputs.filter(o => o.status === 'done' && String(key).length > 1 && `${o.args || ''} ${o.title || ''}`.toLowerCase().includes(String(key).toLowerCase())).slice(0, 5);
  const statusF = col.fields.find(f => /^(status|stage|state)$/i.test(f));

  return (
    <div className="rp-wrap" onClick={onClose}>
      <aside className="rp" onClick={e => e.stopPropagation()} aria-label={String(key)}>
        <div className="rp-top">
          <div className="grow">
            <div className="rp-k">{col.label}</div>
            <h3>{String(key) || 'Untitled'}</h3>
            <div className="rp-sub">
              {statusF && r[statusF] && <span className="tag">{r[statusF]}</span>}
              {link && <a href={r[link]} target="_blank" rel="noreferrer noopener"><Icon name="link" size={12} />Open listing</a>}
            </div>
          </div>
          <button className="btn g icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>

        {cmds.length > 0 && (
          <div className="rp-acts">
            {cmds.map(c => (
              <button key={c.name} className="btn acc sm" onClick={() => run(`${c.name} ${key}`)} title={c.description}>
                <Icon name={/email|mail|network|outreach|intro/i.test(`${c.name} ${c.description}`) ? 'mail' : 'play'} />{c.name.replace(/^\//, '').replace(/[-_]+/g, ' ').replace(/^\w/, x => x.toUpperCase())}
              </button>
            ))}
          </div>
        )}

        {children.map(ch => <ChildList key={ch.key} inst={inst} child={ch} itemKey={key} setRows={setRows} />)}

        <section className="rp-sec">
          <div className="rp-h"><h4>Details</h4></div>
          <div className="rp-fields">
            {col.fields.filter(f => f !== col.fields[0]).map(f => (
              <div key={f} className="rp-f" onClick={() => editing !== f && setEditing(f)}>
                <span className="fl">{label(f)}</span>
                {editing === f ? (
                  <EditField spec={specs[f]} value={r[f]} listId={`rpf-${collection}-${f}`} onSave={v => save(f, v)} onDone={() => setEditing(null)} />
                ) : (
                  <span className={`fv${r[f] === '' || r[f] == null ? ' none' : ''}`}>{isUrl(r[f]) ? <a href={r[f]} target="_blank" rel="noreferrer noopener" onClick={e => e.stopPropagation()}>{String(r[f]).replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}</a> : r[f] === '' || r[f] == null ? 'Add' : String(r[f])}</span>
                )}
              </div>
            ))}
          </div>
        </section>

        {about.length > 0 && (
          <section className="rp-sec">
            <div className="rp-h"><h4>Results</h4></div>
            {about.map(o => <button key={o.outputId} className="rp-out" onClick={() => onOpen?.(o.outputId)}><Icon name="file" size={13} /><span className="grow">{o.title}</span><span className="dim">{timeAgo(o.createdAt)}</span></button>)}
          </section>
        )}

        <button className="rp-ask" onClick={() => { onClose(); useV2.getState().openIndyWith(`${key}: `); }}><Icon name="spark" size={13} />Ask Noctus about {String(key).slice(0, 40)}…</button>
      </aside>
    </div>
  );
}
