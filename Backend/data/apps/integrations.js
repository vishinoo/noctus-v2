/**
 * What an app can connect to, and how honest we are about it.
 *
 *   binding   — backed by an existing credential (data/credentials.js). The
 *               app shows Connected / Not connected from the user's real creds,
 *               and "Connect" opens the existing Integrations page.
 *   builtin   — works with no account: public web search/fetch through the
 *               engine's web_search/web_fetch nodes.
 *   import    — data the user exports from another service and uploads (a
 *               Strava or Apple Health CSV…). Adding one gives the app an
 *               upload category for it, with instructions for the export.
 *   planned   — named but not wired up yet. Shown as "Planned", never as
 *               connectable.
 *
 * `tool` names the agent tool an integration unlocks (see workflows.js):
 * search sources ride on the web-search step, an RSS feed adds a feed step.
 */
export const APP_INTEGRATIONS = {
  // Google, through one Google Workspace connection
  gmail:      { label: 'Gmail',            binding: 'email',    group: 'Google' },
  gcal:       { label: 'Google Calendar',  binding: 'calendar', group: 'Google', note: 'Add plans and deadlines straight to your calendar' },
  gsheets:    { label: 'Google Sheets',    binding: 'sheets',   group: 'Google' },
  gdrive:     { label: 'Google Drive',     planned: true,       group: 'Google' },
  // Work
  slack:      { label: 'Slack',            binding: 'slack',    group: 'Work' },
  hubspot:    { label: 'HubSpot',          binding: 'crm',      group: 'Work' },
  gusto:      { label: 'Gusto',            binding: 'hr_system', group: 'Work' },
  notion:     { label: 'Notion',           planned: true,       group: 'Work' },
  github:     { label: 'GitHub',           planned: true,       group: 'Work' },
  // Money and commerce
  stripe:     { label: 'Stripe',           binding: 'stripe',   group: 'Money' },
  quickbooks: { label: 'QuickBooks',       binding: 'accounting', group: 'Money' },
  shopify:    { label: 'Shopify',          binding: 'ecommerce_platform', group: 'Money' },
  // Social and content
  linkedin:   { label: 'LinkedIn',         binding: 'linkedin', group: 'Social' },
  twitter:    { label: 'X (Twitter)',      binding: 'twitter',  group: 'Social' },
  instagram:  { label: 'Instagram',        binding: 'social_accounts', group: 'Social' },
  reviews:    { label: 'Google & Yelp reviews', binding: 'review_platforms', group: 'Social' },
  rss:        { label: 'RSS / news feed',  binding: 'content_source', group: 'Research', tool: 'RSS feed', note: 'Agents read your feed before they write' },
  knowledge:  { label: 'Knowledge base',   binding: 'knowledge_base', group: 'Research' },
  higgsfield: { label: 'Higgsfield',       binding: 'higgsfield', group: 'Creative', note: 'Image and video generation in workflows' },
  // Search sources (no account)
  web:        { label: 'Web search',       builtin: true, group: 'Research', tool: 'Web search' },
  edgar:      { label: 'SEC EDGAR',        builtin: true, group: 'Research', tool: 'SEC EDGAR', note: 'Public filings, read through web search' },
  scholar:    { label: 'Google Scholar',   builtin: true, group: 'Research', tool: 'Google Scholar', note: 'Papers, read through web search' },
  // Health and fitness: exports you upload
  strava:     { label: 'Strava',           group: 'Health', import: { label: 'Strava activities', exts: ['csv'], match: /run|activit|workout|training|session/,
                how: 'Strava → Settings → My Account → Download your data. Upload activities.csv from the archive.' } },
  garmin:     { label: 'Garmin Connect',   group: 'Health', import: { label: 'Garmin activities', exts: ['csv'], match: /run|activit|workout|training|session/,
                how: 'Garmin Connect → Activities → All activities → Export CSV.' } },
  applehealth:{ label: 'Apple Health',     group: 'Health', import: { label: 'Apple Health export', exts: ['csv'], match: /health|sleep|vital|check|daily|metric|recovery/,
                how: 'Export Health data as CSV with the Health Auto Export app (or Shortcuts), then upload it.' } },
  fitbit:     { label: 'Fitbit',           group: 'Health', import: { label: 'Fitbit export', exts: ['csv'], match: /health|sleep|activit|step|daily/,
                how: 'Fitbit app → Profile → Data export → Export your account data. Upload the CSVs.' } },
  // Study
  canvas:     { label: 'Canvas',           planned: true, group: 'Study' },
  zotero:     { label: 'Zotero',           planned: true, group: 'Study' },
};

/** Integration keys → display rows, with the user's connection state. */
export function describeIntegrations(keys = [], connectedBindings = []) {
  const connected = new Set(connectedBindings);
  return keys.map(key => {
    const def = APP_INTEGRATIONS[key] || { label: key, planned: true };
    const state = def.builtin ? 'builtin'
      : def.import ? 'import'
      : def.planned ? 'planned'
      : connected.has(def.binding) ? 'connected' : 'disconnected';
    return {
      key, label: def.label, binding: def.binding || null, state, group: def.group || 'Other',
      note: def.note || (def.import ? def.import.how : null), tool: def.tool || null,
    };
  });
}

/** Agent tools an app's integrations make available. */
export function toolsFor(integrationKeys = []) {
  return ['Web search', 'Uploads', ...integrationKeys.map(k => APP_INTEGRATIONS[k]?.tool).filter(Boolean)]
    .filter((t, i, a) => a.indexOf(t) === i);
}

// Agent tools that stand for an integration.
const TOOL_INTEGRATION = { 'Web search': 'web', 'SEC EDGAR': 'edgar', 'Google Scholar': 'scholar', 'RSS feed': 'rss', Stripe: 'stripe', HubSpot: 'hubspot', Gmail: 'gmail', 'Google Calendar': 'gcal' };

/**
 * The integrations an app actually uses, worked out from its agents (their
 * tools, what they deliver, whether they write emails or calendar events),
 * its linked Google Sheets and its import uploads. Recomputed on every view,
 * so an agent Indy adds that emails people brings Gmail with it.
 */
export function neededIntegrations(inst) {
  const need = new Set();
  for (const a of inst.agents || []) {
    if (a.enabled === false) continue;
    for (const t of a.tools || []) if (TOOL_INTEGRATION[t]) need.add(TOOL_INTEGRATION[t]);
    const custom = a.formatMode === 'custom', f = a.formats || [];
    const text = `${a.role || ''} ${a.brief || ''} ${a.after || ''} ${a.instructions || ''}`;
    if ((custom && f.includes('email')) || a.autoSend || (!custom && /\b(e-?mails?|inbox|reply|replies|follow-?ups?)\b/i.test(text))) need.add('gmail');
    if ((custom && f.includes('events')) || (!custom && /\b(calendar|time-?block|study sessions|schedule[sd]? (it|them|sessions))\b/i.test(text))) need.add('gcal');
    if ((custom && f.includes('slack')) || /\bslack\b/i.test(text)) need.add('slack');
    const d = typeof a.deliver === 'string' ? a.deliver : a.deliver?.to;
    if (d === 'email') need.add('gmail');
    if (d === 'slack') need.add('slack');
  }
  if (Object.keys(inst.sheets || {}).length) need.add('gsheets');
  for (const u of inst.uploads || []) if (u.from && APP_INTEGRATIONS[u.from]) need.add(u.from);
  return [...need].filter(k => APP_INTEGRATIONS[k]);
}

/** What the app's Integrations section shows: what it needs, plus anything the user added that works. */
export function appIntegrationKeys(inst) {
  const need = neededIntegrations(inst);
  const extra = (inst.integrations || []).filter(k => !need.includes(k) && APP_INTEGRATIONS[k] && !APP_INTEGRATIONS[k].planned);
  return { keys: [...need, ...extra], need: new Set(need) };
}
