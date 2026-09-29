/**
 * White line icons — one path string each (24×24, stroked). Every icon in
 * the Noctus 2 UI comes from here, so nothing depends on emoji rendering and
 * everything takes currentColor.
 */
import React from 'react';

export const PATHS = {
  cap: 'M22 10 12 5 2 10l10 5 10-5Z M6 12v5c3 2 9 2 12 0v-5',
  news: 'M4 5h13v14H6a2 2 0 0 1-2-2V5Z M17 9h3v8a2 2 0 0 1-2 2 M8 9h5 M8 13h5 M8 17h3',
  bank: 'M3 10 12 4l9 6 M5 10v8 M10 10v8 M14 10v8 M19 10v8 M3 20h18',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z M4 19a2 2 0 0 1 2-2h13',
  rocket: 'M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2 M9 15l-3-3c1-4 5-9 12-9 0 7-5 11-9 12Z M14.5 9.5h.01',
  brief: 'M3 8h18v11H3z M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2 M3 13h18',
  code: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M13.5 5l-3 14',
  inbox: 'M3 13l3-8h12l3 8v6H3v-6Z M3 13h5l1 3h6l1-3h5',
  quiz: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14 M12 17h.01',
  file: 'M14 3H6v18h12V7l-4-4Z M14 3v4h4 M9 13h6 M9 17h6',
  cal: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4',
  bulb: 'M9 18h6 M10 21h4 M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3Z',
  clip: 'M9 3h6v3H9z M7 4.5H5V21h14V4.5h-2 M9 12h6 M9 16h4',
  scale: 'M12 3v18 M5 7h14 M5 7l-3 7a3 3 0 0 0 6 0L5 7Z M19 7l-3 7a3 3 0 0 0 6 0l-3-7Z M8 21h8',
  chart: 'M3 20h18 M6 17v-6 M11 17V6 M16 17v-9',
  grid: 'M4 4h16v16H4z M4 10h16 M4 15h16 M10 4v16',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z M20 20l-4-4',
  pen: 'M4 20h4L19 9l-4-4L4 16v4Z M13 7l4 4',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4 6h.01 M4 12h.01 M4 18h.01',
  alert: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 8v5 M12 16h.01',
  mail: 'M3 6h18v12H3z M3 7l9 6 9-6',
  trend: 'M3 17l6-6 4 4 8-8 M15 7h6v6',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  reply: 'M9 7 4 12l5 5 M4 12h11a5 5 0 0 1 5 5v1',
  pr: 'M6 3v12 M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 17V9a3 3 0 0 0-3-3h-4 M13 3l-2 3 2 3',
  pkg: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z M4 7.5l8 4.5 8-4.5 M12 12v9',
  check: 'M4 12l5 5L20 6',
  checksq: 'M4 4h16v16H4z M8 12l3 3 5-6',
  bot: 'M5 8h14v11H5z M12 4v4 M9 13h.01 M15 13h.01 M9 16h6',
  folder: 'M3 6h6l2 2h10v11H3z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M3 12h18 M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v5l3 2',
  plus: 'M12 5v14 M5 12h14',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  play: 'M7 5l12 7-12 7V5Z',
  home: 'M3 11l9-7 9 7 M5 10v10h5v-6h4v6h5V10',
  apps: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  card: 'M3 6h18v12H3z M3 10h18 M7 15h3',
  spark: 'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M6 6l2.5 2.5 M15.5 15.5 18 18 M6 18l2.5-2.5 M15.5 8.5 18 6',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  send: 'M4 12 20 4l-6 16-3-7-7-1Z M11 13l9-9',
  download: 'M12 4v12 M7 11l5 5 5-5 M5 20h14',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  cog: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M4 21c0-4 3.6-7 8-7s8 3 8 7',
  filter: 'M4 5h16l-6 8v6l-4-2v-4L4 5Z',
  tag: 'M3 12V3h9l9 9-9 9-9-9Z M8 8h.01',
  slash: 'M15 4 9 20',
  back: 'M15 18l-6-6 6-6',
  x: 'M6 6l12 12 M18 6 6 18',
  share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7 M12 3v12 M7 8l5-5 5 5',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  flow: 'M5 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M19 22a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M5 6v6a4 4 0 0 0 4 4h6a4 4 0 0 1 4 4',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.7L20 8 M20 3v5h-5',
  plug: 'M9 2v6 M15 2v6 M6 8h12v3a6 6 0 0 1-12 0V8Z M12 17v5',
  chev: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  dots: 'M5 12h.01 M12 12h.01 M19 12h.01',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  heart2: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  // Subject icons for app tiles (the app builder picks from these, see Backend/engine/appLook.js).
  flask: 'M9 3h6 M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3 M7 15h10',
  lang: 'M3 5h9 M7.5 3v2 M5 9c1.5 3 4 5 6 6 M10.5 5c-1 4-4 8-7 10 M13 21l4-10 4 10 M14.5 17.5h5',
  wallet: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3V7Z M3 7l12-3v3 M16.5 13.5h.01',
  receipt: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3Z M9 8h6 M9 12h6 M9 16h3',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M2 21a7 7 0 0 1 14 0 M16 3.5a4 4 0 0 1 0 7.5 M22 21a7 7 0 0 0-4-6.3',
  building: 'M4 21V3h11v18 M15 9h5v12 M2 21h20 M8 7h3 M8 11h3 M8 15h3',
  store: 'M4 9h16l-1.5-5h-13L4 9Z M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9 M5 11v10h14V11 M10 21v-5h4v5',
  cart: 'M3 4h2.5l2.3 11h10.4l2-8H6.3 M9 20h.01 M17.5 20h.01',
  truck: 'M2 6h12v11H2z M14 10h4l4 4v3h-8 M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  food: 'M4 3v5a3 3 0 0 0 6 0V3 M7 3v18 M17 21V3c-2 1-3.5 4-3.5 8H17',
  cup: 'M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8Z M17 10h1.5a2 2 0 0 1 0 4H17 M8 3v2 M12 3v2',
  dumbbell: 'M6.5 6.5v11 M17.5 6.5v11 M3.5 9v6 M20.5 9v6 M6.5 12h11',
  pulse: 'M3 12h4l3-8 4 16 3-8h4',
  ball: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M3 12h18 M12 3v18 M5.6 5.6a9 9 0 0 1 0 12.8 M18.4 5.6a9 9 0 0 0 0 12.8',
  wave: 'M2 7c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2 M2 12.5c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2 M2 18c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2',
  trophy: 'M8 21h8 M12 16v5 M7 3h10v6a5 5 0 0 1-10 0V3Z M7 5H4v2a3 3 0 0 0 3 3 M17 5h3v2a3 3 0 0 1-3 3',
  pill: 'M10.5 20.5a5 5 0 0 1-7-7l10-10a5 5 0 0 1 7 7l-10 10Z M8.5 8.5l7 7',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z',
  leaf: 'M5 19C5 10 10 5 20 4c-1 10-6 15-15 15Z M5 19l8-8',
  paw: 'M4.5 10a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0Z M8.5 5.5a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0Z M12.5 5.5a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0Z M16.5 10a1.5 2 0 1 0 3 0 1.5 2 0 1 0-3 0Z M12 12.5c-3 0-6 3.5-6 6 0 1.5 1.5 2.5 3 2.2 1.2-.2 2-.7 3-.7s1.8.5 3 .7c1.5.3 3-.7 3-2.2 0-2.5-3-6-6-6Z',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z M9 4v14 M15 6v14',
  car: 'M4 17h16v-5l-2.5-5h-11L4 12v5Z M4 12h16 M6.5 17v2 M17.5 17v2 M7.5 14.5h.01 M16.5 14.5h.01',
  music: 'M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z M5 11a7 7 0 0 0 14 0 M12 18v3',
  camera: 'M3 8h4l2-3h6l2 3h4v12H3z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  film: 'M4 4h16v16H4z M8 4v16 M16 4v16 M4 8h4 M4 12h4 M4 16h4 M16 8h4 M16 12h4 M16 16h4',
  brush: 'M18 3l3 3-9 9-3-3 9-9Z M9 12c-2 0-4 1.5-4 4 0 2-1 3-2 4 3 0 7-1 8-4',
  game: 'M6 8h12a4 4 0 0 1 4 4v1a4 4 0 0 1-7 2.6l-1-.6h-4l-1 .6A4 4 0 0 1 2 13v-1a4 4 0 0 1 4-4Z M7 10.5v3 M5.5 12h3 M16 11h.01 M18 13h.01',
  wrench: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8Z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Z',
};

export function Icon({ name, size, style, className }) {
  const s = size ? { width: size, height: size, ...style } : style;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
      strokeLinejoin="round" style={s} className={className} aria-hidden="true">
      <path d={PATHS[name] || PATHS.file} />
    </svg>
  );
}

/** An app's coloured tile with its white icon. */
export function AppTile({ app, size = '' }) {
  return (
    <span className={`tile ${size}`} style={{ background: app?.tint || '#4338ca' }}>
      <Icon name={app?.icon || 'grid'} />
    </span>
  );
}

// Output types → icon, for the outputs list and viewer.
const OUT_ICON = {
  Quiz: 'quiz', Summary: 'file', 'Study plan': 'cal', Explanation: 'bulb', 'Practice exam': 'clip', Notes: 'file',
  Briefing: 'news', Comparison: 'scale', 'Earnings note': 'chart', Memo: 'file', 'DCF model': 'grid', Comps: 'grid',
  Research: 'search', Citation: 'link', 'Review draft': 'pen', Bibliography: 'book', Claims: 'list', Gaps: 'alert',
  'Investor update': 'mail', 'Weekly plan': 'cal', 'Pipeline review': 'trend', Metrics: 'chart', Draft: 'mail',
  'Tailored resume': 'file', 'Cover letter': 'mail', 'Interview prep': 'target', 'Follow-up': 'reply',
  'PR review': 'pr', 'Test plan': 'checksq', Changelog: 'list', Triage: 'filter', Digest: 'news', Rule: 'tag', Note: 'check',
};
export const outputIcon = (type) => OUT_ICON[type] || 'file';

/** Indy — the rounded diamond with eyes, same as the rest of the app. */
export function IndyGlyph({ size = 30 }) {
  const id = React.useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#fff" /><stop offset="55%" stopColor="#DCE4FF" /><stop offset="100%" stopColor="#A9BCFF" />
      </linearGradient></defs>
      <path d="M50 6 L86 42 Q94 50 86 58 L50 94 L14 58 Q6 50 14 42 Z" fill={`url(#${id})`} />
      <g stroke="#12121c" strokeWidth="8" strokeLinecap="round" fill="none">
        <path d="M27 52 q7 -7 14 0" /><path d="M59 52 q7 -7 14 0" />
      </g>
    </svg>
  );
}
