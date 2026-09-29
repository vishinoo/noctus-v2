/**
 * Markdown → React, for agent outputs.
 *
 * Small on purpose, and safe by construction: it builds React elements, never
 * HTML strings, so nothing a model writes can inject markup or script. Covers
 * what agents actually produce — headings, paragraphs, bullet and numbered
 * lists, pipe tables, fenced code, block quotes, rules, and inline bold,
 * italic, code and links (http/https/mailto only).
 */
import React from 'react';
import { renderBlock } from './blocks.jsx';

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

function inline(text, keyBase = 'i') {
  // Models often write <br> inside table cells. Honour it as a line break —
  // as a React element, so no HTML is ever interpreted.
  const parts = String(text).split(/<br\s*\/?>/i);
  if (parts.length > 1) return parts.flatMap((p, n) => n ? [<br key={`${keyBase}-br${n}`} />, ...inline(p, `${keyBase}-${n}`)] : inline(p, `${keyBase}-${n}`));
  const out = [];
  // code first so its contents aren't treated as emphasis
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\s][^*]*\*)|(_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0, m, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${k++}`;
    if (tok.startsWith('`')) out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**') || tok.startsWith('__')) out.push(<strong key={key}>{inline(tok.slice(2, -2), key)}</strong>);
    else if (tok.startsWith('[')) {
      const [, label, url] = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/) || [];
      out.push(SAFE_URL.test(url || '')
        ? <a key={key} href={url} target="_blank" rel="noreferrer noopener">{label}</a>
        : label);
    } else out.push(<em key={key}>{inline(tok.slice(1, -1), key)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

/**
 * `ctx` is passed to rich blocks (```noctus-quiz and friends, see blocks.jsx):
 * { instanceId, outputId, compact } — compact is the dashboard's preview.
 */
export function Markdown({ text, ctx = {} }) {
  // Models sometimes wrap a heading in bold ("**# Title**"); unwrap it.
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
    .map(l => l.replace(/^\s*(\*\*|__)\s*(#{1,4}\s+.*?)\s*\1\s*$/, '$2'));
  const blocks = [];
  const seen = {};   // how many blocks of each kind so far: an action's index within its output
  let i = 0, k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (/^```/.test(line)) {
      const lang = line.replace(/^```\s*/, '').trim().toLowerCase();
      const body = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      const kind = lang.slice(7);
      const rich = lang.startsWith('noctus-') && renderBlock(kind, body.join('\n'), { ...ctx, key: k, index: seen[kind] = (seen[kind] ?? -1) + 1 });
      blocks.push(rich ? <React.Fragment key={k++}>{rich}</React.Fragment> : <pre key={k++}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    // Display maths the model sometimes writes (\[ … \]) is shown as code.
    if (/^\s*\\\[/.test(line)) {
      const body = [line];
      while (i + 1 < lines.length && !/\\\]\s*$/.test(lines[i])) body.push(lines[++i]);
      i++;
      blocks.push(<pre key={k++}><code>{body.join('\n').replace(/^\s*\\\[|\\\]\s*$/g, '').trim()}</code></pre>);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const Tag = `h${Math.min(3, h[1].length)}`;
      blocks.push(<Tag key={k++}>{inline(h[2], `h${k}`)}</Tag>);
      i++; continue;
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) { blocks.push(<hr key={k++} />); i++; continue; }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={k++} style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `th${k}${j}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, j) => <td key={j}>{inline(r[j] || '', `td${k}${ri}${j}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push(<blockquote key={k++}>{inline(body.join(' '), `q${k}`)}</blockquote>);
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        let item = lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, '');
        // continuation lines indented under the item
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) item += ' ' + lines[i++].trim();
        items.push(item);
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={k++}>{items.map((it, j) => <li key={j}>{inline(it, `li${k}${j}`)}</li>)}</Tag>);
      continue;
    }
    const para = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*[-*•]\s|\s*\d+[.)]\s|\s*\||\s*>)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={k++}>{inline(para.join(' '), `p${k}`)}</p>);
  }
  return <div className="md">{blocks}</div>;
}
