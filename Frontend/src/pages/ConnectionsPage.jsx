import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../lib/api.js';
import { useStore } from '../lib/store.js';
import toast from 'react-hot-toast';
import { IntegrationIcon } from '../lib/integrationIcons.jsx';
import { BG_GRADIENT, NightSky } from '../lib/theme.jsx';

// ── Brand SVG Icons ──────────────────────────────────────────────────────────

const GoogleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" fill="#FBBC05"/>
    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
  </svg>
);

const SlackIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <path d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52z" fill="#E01E5A"/>
    <path d="M6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z" fill="#E01E5A"/>
    <path d="M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834z" fill="#36C5F0"/>
    <path d="M8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z" fill="#36C5F0"/>
    <path d="M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834z" fill="#2EB67D"/>
    <path d="M17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z" fill="#2EB67D"/>
    <path d="M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52z" fill="#ECB22E"/>
    <path d="M15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z" fill="#ECB22E"/>
  </svg>
);

const HubSpotIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <path d="M22.55 12.34c-.2-2.18-1.33-4.14-3.05-5.44V4.27a2.29 2.29 0 1 0-2.79 0v2.6c-.98.53-1.81 1.3-2.42 2.22L9.13 7.2a2.56 2.56 0 1 0-.39 1.57l5.13 1.9a6.54 6.54 0 0 0-.14 1.33c0 .64.1 1.26.27 1.84l-4.2 2.63a2.56 2.56 0 1 0 .83 1.36l4.21-2.63a6.57 6.57 0 0 0 5.93 1.22 6.53 6.53 0 0 0 1.78-4.08z" fill="#FF7A59"/>
  </svg>
);

const ShopifyIcon = () => (
  <img src="/shopify.svg" alt="" width="16" height="16" style={{ display: 'block' }} />
);

const TwitterIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.745l7.73-8.835L1.254 2.25H8.08l4.253 5.622zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
  </svg>
);

const LinkedInIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="#0A66C2">
    <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 23.2 23.227 23.2 22.271V1.729C23.2.774 23.2 0 22.222 0h.003z"/>
  </svg>
);

const QuickBooksIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <rect width="24" height="24" rx="4" fill="#2CA01C"/>
    <path d="M12 4a8 8 0 1 0 0 16A8 8 0 0 0 12 4zm0 2a6 6 0 1 1 0 12A6 6 0 0 1 12 6zm-1 2v8l6-4-6-4z" fill="white"/>
  </svg>
);

const StripeIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <rect width="24" height="24" rx="4" fill="#635BFF"/>
    <path d="M11.05 9.87c0-.68.56-.94 1.48-.94 1.32 0 3 .4 4.32 1.11V6.24c-1.44-.57-2.87-.8-4.32-.8-3.53 0-5.88 1.84-5.88 4.92 0 4.8 6.62 4.03 6.62 6.1 0 .8-.7 1.06-1.68 1.06-1.44 0-3.3-.6-4.76-1.4v3.85c1.62.7 3.26 1 4.76 1 3.62 0 6.1-1.79 6.1-4.9 0-5.18-6.64-4.26-6.64-6.2z" fill="white"/>
  </svg>
);

const RSSIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <path d="M6.18 15.64a2.18 2.18 0 0 1 2.18 2.18C8.36 19.01 7.38 20 6.18 20C4.98 20 4 19.01 4 17.82a2.18 2.18 0 0 1 2.18-2.18M4 4.44A15.56 15.56 0 0 1 19.56 20h-2.83A12.73 12.73 0 0 0 4 7.27V4.44m0 5.66a9.9 9.9 0 0 1 9.9 9.9h-2.83A7.07 7.07 0 0 0 4 12.93V10.1z" fill="#F26522"/>
  </svg>
);

const GlobeIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/>
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
  </svg>
);

const BookIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
  </svg>
);

const PhoneIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12 19.79 19.79 0 0 1 1.61 3.46a2 2 0 0 1 1.99-2.18h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L7.91 8.96a16 16 0 0 0 6.13 6.13l.91-.91a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
  </svg>
);

const StarIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
  </svg>
);

const PeopleIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
    <circle cx="9" cy="7" r="4"/>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
  </svg>
);

// Served from Frontend/public — the hand-rolled inline gradient this replaced
// was an approximation of the real mark.
const InstagramIcon = () => (
  <img src="/instagram.svg" alt="" width="16" height="16" style={{ display: 'block' }} />
);

const GustoIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
    <rect width="24" height="24" rx="4" fill="#F45D48"/>
    <path d="M12 7a5 5 0 0 1 4.33 2.5H14a2 2 0 1 0 0 5h2.33A5 5 0 1 1 12 7z" fill="white"/>
  </svg>
);

const CheckIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
);

// ── Integration config (no planRequired gates) ───────────────────────────────
// Responsive card grid — auto-fit so it reflows from 1 to 4 columns without
// breakpoints, and cards stretch to equal height per row.
// The real brand mark, which ships its own lime tile and dark glyph — so it
// renders as an image rather than a currentColor SVG like the outline icons.
function HiggsfieldIcon() {
  return (
    <img src="/higgsfield.svg" alt="" width="26" height="26"
      style={{ borderRadius: 7, display: 'block', objectFit: 'cover' }} />
  );
}

const GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(232px, 1fr))', gap: 10, alignItems: 'stretch' };

const INTEGRATIONS = [
  {
    key: 'google_workspace',
    label: 'Google Workspace',
    sublabel: 'Gmail · Calendar · Sheets',
    icon: GoogleIcon,
    oauthKey: 'google',
    desc: 'Connect once to unlock Gmail, Google Calendar, and Sheets for all agents.',
    isGoogle: true,
    subKeys: ['email', 'calendar', 'sheets'],
    fields: [],
  },
  {
    key: 'slack',
    label: 'Slack',
    icon: SlackIcon,
    oauthKey: 'slack',
    oauthOnly: true,
    desc: 'Get agent alerts and summaries posted directly to your Slack workspace.',
    fields: [],
  },
  {
    key: 'crm',
    label: 'HubSpot CRM',
    icon: HubSpotIcon,
    oauthKey: 'hubspot',
    oauthOnly: true,
    desc: 'Agents can look up, create, and update your HubSpot contacts automatically.',
    fields: [],
  },
  {
    key: 'twitter',
    label: 'Twitter / X',
    icon: TwitterIcon,
    oauthKey: 'twitter',
    oauthOnly: true,
    desc: 'Post tweets, monitor mentions, and engage with your audience automatically.',
    fields: [],
  },
  {
    key: 'linkedin',
    label: 'LinkedIn',
    icon: LinkedInIcon,
    oauthKey: 'linkedin',
    oauthOnly: true,
    desc: 'Publish posts and reach your professional network with AI-drafted content.',
    fields: [],
  },
  {
    key: 'ecommerce_platform',
    label: 'Shopify',
    icon: ShopifyIcon,
    oauthKey: 'shopify',
    shopifyOAuth: true,
    desc: "Access your store's orders, products, and customers.",
    subKeys: ['ecommerce_platform', 'inventory_system'],
    fields: [],
  },
  {
    key: 'accounting',
    label: 'QuickBooks',
    icon: QuickBooksIcon,
    oauthKey: 'quickbooks',
    oauthOnly: true,
    desc: 'Pull financial data for AI-powered forecasting and bookkeeping.',
    fields: [],
  },
  {
    key: 'stripe',
    label: 'Stripe',
    icon: StripeIcon,
    desc: 'Fire agents automatically when a payment comes in on your own Stripe account.',
    fields: [
      { name: 'secretKey', label: 'Secret or restricted key', placeholder: 'sk_live_… or rk_live_…', type: 'password' },
    ],
  },
  {
    key: 'knowledge_base',
    label: 'Knowledge Base',
    icon: BookIcon,
    desc: 'Add a URL or paste text your agents should know about.',
    fields: [
      { name: 'url', label: 'Website or doc URL', placeholder: 'https://docs.yourcompany.com', type: 'text', optional: true },
      { name: 'text', label: 'Or paste content', placeholder: 'Paste your FAQ, product info, or any text…', type: 'textarea', optional: true },
    ],
  },
  {
    key: 'content_source',
    label: 'RSS / News Feed',
    icon: RSSIcon,
    desc: 'Feed blog posts or news articles into content-generation agents.',
    fields: [
      { name: 'rssUrl', label: 'RSS feed URL', placeholder: 'https://yourblog.com/rss.xml', type: 'text' },
    ],
  },
  {
    key: 'competitor_urls',
    label: 'Competitor Watch',
    icon: GlobeIcon,
    desc: 'Agents monitor these sites for pricing or content changes.',
    fields: [
      { name: 'urlsText', label: 'URLs to watch (one per line)', placeholder: 'https://competitor.com\nhttps://another.com', type: 'textarea' },
    ],
  },
  {
    key: 'review_platforms',
    label: 'Reviews',
    icon: StarIcon,
    desc: 'Monitor and auto-respond to Google and Yelp reviews.',
    fields: [
      { name: 'googlePlaceId', label: 'Google Place ID', placeholder: 'ChIJ…', type: 'text', optional: true },
      { name: 'yelpBusinessId', label: 'Yelp business ID', placeholder: 'my-business', type: 'text', optional: true },
      { name: 'apiKey', label: 'Review API key', placeholder: '…', type: 'password', optional: true },
    ],
  },
  {
    key: 'social_accounts',
    label: 'Instagram',
    icon: InstagramIcon,
    oauthKey: 'instagram',
    oauthOnly: true,
    desc: 'Post to Instagram and manage your presence automatically.',
    fields: [],
  },
  {
    key: 'higgsfield',
    label: 'Higgsfield',
    icon: HiggsfieldIcon,
    desc: 'Generate images and video in workflows. Uses your own Higgsfield credits — create a key at platform.higgsfield.ai.',
    fields: [
      { name: 'apiKeyId',     label: 'API key ID',     placeholder: 'hf_key_…', type: 'text' },
      { name: 'apiKeySecret', label: 'API key secret', placeholder: '••••••••', type: 'password' },
    ],
  },
  {
    key: 'hr_system',
    label: 'HR System',
    icon: GustoIcon,
    oauthKey: 'gusto',
    oauthOnly: true,
    desc: 'Connect Gusto for payroll, employees, and HR workflows.',
    fields: [],
  },
];

// Platform-managed features — no user setup needed
const PLATFORM_FEATURES = [
  {
    key: 'phone_calling',
    label: 'Phone / Calling',
    icon: PhoneIcon,
    desc: 'Outbound calls and SMS handled by the platform. No credentials needed — just use in your agent.',
    color: '#5B8AFF',
  },
];

// ── OAuth helpers ─────────────────────────────────────────────────────────────

// ── Connect form ──────────────────────────────────────────────────────────────
function ConnectForm({ integration, onConnect, onCancel }) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(integration.fields.map(f => [f.name, f.defaultValue || '']))
  );
  const [phase, setPhase] = useState('idle');

  const inputStyle = {
    width: '100%', background: 'var(--n-tint-3)', border: '1px solid var(--n-lift-7)',
    borderRadius: 8, padding: '10px 12px', color: '#fff', fontSize: 12, fontFamily: 'inherit',
    outline: 'none', boxSizing: 'border-box', transition: 'border-color 0.15s',
  };

  async function handleSubmit(e) {
    e.preventDefault();
    setPhase('working');
    try {
      if (integration.isGoogle) {
        await api.post('/credentials/email', {
          host: values.host, port: values.port, user: values.user, pass: values.pass,
        });
        if (values.accessToken) {
          await api.post('/credentials/calendar', { accessToken: values.accessToken, refreshToken: values.refreshToken, calendarId: 'primary' }).catch(() => {});
          await api.post('/credentials/sheets', { accessToken: values.accessToken, refreshToken: values.refreshToken, spreadsheetId: values.spreadsheetId || '' }).catch(() => {});
        }
      } else {
        let payload = { ...values };
        if (integration.key === 'competitor_urls') {
          payload = { urls: values.urlsText.split('\n').map(u => u.trim()).filter(Boolean) };
        }
        await api.post(`/credentials/${integration.key}`, payload);
      }
      toast.success(`${integration.label} connected.`);
      onConnect();
    } catch (err) {
      toast.error(err.response?.data?.error || err.message);
      setPhase('idle');
    }
  }

  const visibleFields = integration.fields.filter(f => !f.hidden);

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {visibleFields.map(f => (
        <div key={f.name} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--n-on-surface-30)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {f.label}
            {f.optional && <span style={{ color: 'rgba(255,255,255,0.2)', fontWeight: 400, textTransform: 'none' }}> — optional</span>}
          </label>
          {f.type === 'textarea' ? (
            <textarea rows={3} value={values[f.name] || ''} placeholder={f.placeholder}
              onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))}
              style={{ ...inputStyle, resize: 'none' }}
              onFocus={e => e.target.style.borderColor = 'rgba(91,138,255,0.4)'}
              onBlur={e => e.target.style.borderColor = 'var(--n-tint-8)'} />
          ) : (
            <input type={f.type} value={values[f.name] || ''} placeholder={f.placeholder}
              onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))}
              style={inputStyle} autoComplete="off"
              onFocus={e => e.target.style.borderColor = 'rgba(91,138,255,0.4)'}
              onBlur={e => e.target.style.borderColor = 'var(--n-tint-8)'} />
          )}
          {f.hint && (
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.2)', lineHeight: 1.4 }}>{f.hint}</div>
          )}
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <button type="button" onClick={onCancel} disabled={phase === 'working'}
          style={{ padding: '9px 18px', borderRadius: 20, border: '1px solid var(--n-lift-7)', background: 'transparent', color: 'var(--n-on-surface-45)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' }}>
          Cancel
        </button>
        <button type="submit" disabled={phase === 'working'}
          style={{ flex: 1, padding: '10px', borderRadius: 20, border: 'none', background: 'linear-gradient(135deg, #5B8AFF, #a78bfa)', color: 'var(--n-on-brand)', fontSize: 12, fontWeight: 700, cursor: phase === 'working' ? 'default' : 'pointer', fontFamily: 'inherit', opacity: phase === 'working' ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          {phase === 'working' && <span style={{ width: 11, height: 11, border: '2px solid rgba(255,255,255,0.3)', borderTopColor: 'var(--n-on-surface)', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.7s linear infinite' }} />}
          {phase === 'working' ? 'Connecting…' : 'Save connection'}
        </button>
      </div>
    </form>
  );
}

// ── Platform feature card ─────────────────────────────────────────────────────
function PlatformCard({ feature }) {
  const Icon = feature.icon;
  return (
    <div style={{
      // Same construction as IntCard: vertical, no backdrop-filter (this is a
      // repeated grid card), status carried by a corner mark and the outline.
      background: 'rgba(74,222,128,0.045)',
      border: '1px solid rgba(74,222,128,0.28)',
      borderRadius: 12, overflow: 'hidden',
      display: 'flex', flexDirection: 'column',
    }}>
      <div style={{ display: 'flex', flexDirection: 'column', padding: '15px 16px 14px', height: '100%', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 11 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10,
            background: 'rgba(74,222,128,0.08)', border: '1px solid rgba(74,222,128,0.15)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            color: '#4ade80',
          }}>
            <Icon />
          </div>
          <span title="Built into the platform — nothing to connect"
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: '50%', background: 'rgba(74,222,128,0.13)', border: '1px solid rgba(74,222,128,0.3)', flexShrink: 0 }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </span>
        </div>

        <div style={{ fontSize: 13, fontWeight: 650, marginBottom: 5 }}>{feature.label}</div>
        <div style={{ fontSize: 11, color: 'var(--n-on-surface-45)', lineHeight: 1.5, flex: 1 }}>{feature.desc}</div>
      </div>
    </div>
  );
}

// ── Integration card ──────────────────────────────────────────────────────────
function IntCard({ int, openKey, connected, disconnecting, setOpenKey, setConnected, setRequiredKeys, onDisconnect, isRequired, returnTo }) {
  const [shopDomain, setShopDomain] = useState('');
  const isOpen = openKey === int.key;
  const isConnected = int.subKeys
    ? int.subKeys.some(k => connected.has(k))
    : connected.has(int.key);

  const oauthKey = int.oauthKey || null;
  // Always true when the integration has an oauthKey — button always shows,
  // backend returns 400 if the env vars aren't configured yet.
  const hasOAuth = !!oauthKey;
  const hasManualFallback = int.fields?.length > 0 && !oauthKey;
  const shopifyReady = !int.shopifyOAuth || shopDomain.trim().length > 3;

  async function handleOAuth() {
    try {
      const params = new URLSearchParams();
      if (int.shopifyOAuth && shopDomain) params.set('shopDomain', shopDomain.trim());
      if (returnTo) params.set('returnTo', returnTo);
      const qs = params.toString();
      const { data } = await api.get(`/oauth/${oauthKey}/url${qs ? `?${qs}` : ''}`);
      window.location.href = data.url;
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not start login flow');
    }
  }

  const Icon = int.icon;
  const borderColor = isConnected
    ? 'rgba(74,222,128,0.18)'
    : isRequired
    ? 'rgba(91,138,255,0.45)'
    : isOpen
    ? 'var(--n-tint-12)'
    : 'rgba(255,255,255,0.07)';

  return (
    <div style={{
      // No backdrop-filter here on purpose. This card is repeated once per
      // integration, so a blur on it costs one GPU compositing layer per card —
      // the multiplication that made grids strobe. Opaque tint instead; over
      // the dark background it looks the same.
      background: isRequired ? 'rgba(91,138,255,0.05)' : 'rgba(255,255,255,0.035)',
      border: `1px solid ${borderColor}`,
      borderRadius: 12, overflow: 'hidden', transition: 'border-color 0.15s',
      display: 'flex', flexDirection: 'column',
    }}>
      {/* Card body — icon and status on top, name, then what it is actually
          FOR. The old layout put the purpose text in a middle column that got
          squeezed to nothing, so the one line explaining why you'd connect a
          thing was the first casualty. Here it always has the full width. */}
      <div style={{ display: 'flex', flexDirection: 'column', padding: '15px 16px 14px', height: '100%', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 11 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10,
            background: isConnected ? 'rgba(74,222,128,0.08)' : 'var(--n-tint-5)',
            border: `1px solid ${isConnected ? 'rgba(74,222,128,0.15)' : 'var(--n-tint-8)'}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            color: 'var(--n-on-surface-70)',
          }}>
            <Icon />
          </div>
          {isConnected ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 9.5, fontWeight: 700, letterSpacing: '0.04em', color: '#4ade80', border: '1px solid rgba(74,222,128,0.25)', background: 'rgba(74,222,128,0.08)', padding: '3px 8px', borderRadius: 20, flexShrink: 0 }}>
              <span style={{ width: 5, height: 5, borderRadius: '50%', background: '#4ade80' }} />
              Connected
            </span>
          ) : isRequired ? (
            <span title="An installed agent needs this connected before it can run"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: '50%', background: 'rgba(91,138,255,0.13)', border: '1px solid rgba(91,138,255,0.3)', flexShrink: 0 }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#5B8AFF" strokeWidth="2.6" strokeLinecap="round">
                <line x1="12" y1="7" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </span>
          ) : null}
        </div>

        <div style={{ fontSize: 13, fontWeight: 650, marginBottom: 5 }}>{int.label}</div>
        <div style={{ fontSize: 11, color: 'var(--n-on-surface-45)', lineHeight: 1.5, marginBottom: 13, flex: 1 }}>
          {int.desc}
          {isConnected && int.sublabel && (
            <span style={{ display: 'block', marginTop: 5, color: 'var(--n-on-surface-30)' }}>{int.sublabel}</span>
          )}
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
          {isConnected ? (
            <>
              <button
                onClick={() => hasOAuth ? handleOAuth() : setOpenKey(isOpen ? null : int.key)}
                style={{ fontSize: 11, padding: '5px 13px', borderRadius: 20, border: '1px solid var(--n-lift-10)', background: 'transparent', color: 'var(--n-on-surface-55)', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s' }}
                onMouseOver={e => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.2)'; }}
                onMouseOut={e => { e.currentTarget.style.color = 'rgba(255,255,255,0.5)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.1)'; }}>
                Update
              </button>
              <button
                onClick={() => onDisconnect(int.key)} disabled={disconnecting === int.key}
                style={{ fontSize: 11, padding: '5px 13px', borderRadius: 20, border: '1px solid rgba(240,96,96,0.18)', background: 'transparent', color: '#f06060', cursor: 'pointer', fontFamily: 'inherit', opacity: disconnecting === int.key ? 0.5 : 1 }}>
                {disconnecting === int.key ? '…' : 'Remove'}
              </button>
            </>
          ) : (
            // Single "Set up →" for everything — OAuth redirects to login page,
            // Shopify/manual opens an inline panel
            <button
              onClick={() => {
                if (hasOAuth) handleOAuth();
                else setOpenKey(isOpen ? null : int.key);
              }}
              style={{
                padding: '7px 15px', borderRadius: 20, fontSize: 11, fontWeight: 700,
                cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s',
                border: isOpen ? '1px solid var(--n-lift-10)' : 'none',
                background: isOpen ? 'transparent' : 'rgba(255,255,255,0.92)',
                color: isOpen ? 'rgba(255,255,255,0.45)' : '#000',
              }}>
              {isOpen ? 'Cancel' : 'Set up →'}
            </button>
          )}
        </div>
      </div>

      {/* Expandable panel */}
      {/* A modal, not an inline expand. Expanding in place pushed every card in
          the row down and reflowed the whole grid — the form is short, but the
          disruption was page-wide. */}
      {isOpen && (
        <div
          onClick={() => setOpenKey(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 200, display: 'flex',
            alignItems: 'center', justifyContent: 'center', padding: 24,
            background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)' }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{ width: 'min(430px, 100%)', maxHeight: 'calc(100vh - 48px)', overflowY: 'auto',
              background: 'linear-gradient(180deg, #16171f, #0c0d12)',
              border: '1px solid var(--n-lift-10)', borderRadius: 16,
              boxShadow: '0 24px 70px rgba(0,0,0,0.65)', padding: '18px 20px 20px',
              animation: 'intModalIn 0.16s cubic-bezier(0.16,1,0.3,1)' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
              <Icon />
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--n-on-surface)' }}>Connect {int.label}</span>
              <button onClick={() => setOpenKey(null)} title="Close"
                style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer',
                  color: 'var(--n-on-surface-45)', padding: 2, lineHeight: 0 }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <p style={{ fontSize: 11.5, color: 'var(--n-on-surface-45)', lineHeight: 1.6, margin: '0 0 4px' }}>{int.desc}</p>
          <div style={{ paddingTop: 14 }}>
            {int.shopifyOAuth && hasOAuth ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--n-on-surface-30)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Your Shopify store domain
                </label>
                <input
                  type="text" placeholder="mystore.myshopify.com"
                  value={shopDomain} onChange={e => setShopDomain(e.target.value)}
                  style={{ background: 'var(--n-tint-3)', border: '1px solid var(--n-lift-7)', borderRadius: 8, padding: '10px 12px', color: 'var(--n-on-surface)', fontSize: 12, fontFamily: 'inherit', outline: 'none' }}
                  onFocus={e => e.target.style.borderColor = 'rgba(91,138,255,0.4)'}
                  onBlur={e => e.target.style.borderColor = 'var(--n-tint-8)'}
                />
                <button onClick={handleOAuth} disabled={!shopifyReady}
                  style={{ padding: '11px', borderRadius: 20, border: 'none', background: shopifyReady ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.06)', color: shopifyReady ? 'var(--n-cta-fg)' : 'var(--n-on-surface-45)', fontSize: 12, fontWeight: 700, cursor: shopifyReady ? 'pointer' : 'default', fontFamily: 'inherit' }}>
                  Set up →
                </button>
              </div>
            ) : hasManualFallback ? (
              <ConnectForm
                integration={int}
                onConnect={() => {
                  const keysToAdd = int.subKeys || [int.key];
                  setConnected(s => new Set([...s, ...keysToAdd]));
                  setRequiredKeys(s => { const n = new Set(s); keysToAdd.forEach(k => n.delete(k)); return n; });
                  setOpenKey(null);
                }}
                onCancel={() => setOpenKey(null)}
              />
            ) : null}
          </div>
          </div>
        </div>
      )}
      <style>{`@keyframes intModalIn { from{opacity:0;transform:scale(0.97)} to{opacity:1;transform:scale(1)} }`}</style>
    </div>
  );
}

function SectionLabel({ children }) {
  return (
    <div style={{ fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,0.2)', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 10 }}>
      {children}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
/**
 * The integrations list. On its own it's a full page; `embedded` renders just
 * the cards (and the back link when an agent sent you here), for Settings.
 */
export default function ConnectionsPage({ embedded = false }) {
  const [connected, setConnected]         = useState(new Set());
  const [loading, setLoading]             = useState(true);
  const [openKey, setOpenKey]             = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);
  const [requiredKeys, setRequiredKeys]   = useState(new Set());
  const navigate  = useNavigate();
  const location  = useLocation();
  const isSetupMode = new URLSearchParams(location.search).get('setup') === 'true';
  const returnTo    = new URLSearchParams(location.search).get('returnTo');
  const returnLabel = new URLSearchParams(location.search).get('returnLabel');

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const success = params.get('success');
    const error   = params.get('error');
    // Drop the one-time status from the address, staying wherever this is shown (Settings or /connections).
    const clearStatus = () => {
      params.delete('success'); params.delete('error');
      const q = params.toString();
      window.history.replaceState({}, '', `${location.pathname}${q ? `?${q}` : ''}`);
    };
    if (success) {
      const labels = {
        google: 'Google Workspace', slack: 'Slack', hubspot: 'HubSpot',
        twitter: 'Twitter / X', linkedin: 'LinkedIn', quickbooks: 'QuickBooks',
        shopify: 'Shopify', instagram: 'Instagram', gusto: 'Gusto',
      };
      toast.success(`${labels[success] || success} connected!`);
      clearStatus();
    }
    if (error) {
      const msgs = {
        google_denied: 'Google sign-in was cancelled.', slack_denied: 'Slack sign-in was cancelled.',
        hubspot_denied: 'HubSpot sign-in was cancelled.', twitter_denied: 'Twitter sign-in was cancelled.',
        linkedin_denied: 'LinkedIn sign-in was cancelled.', quickbooks_denied: 'QuickBooks sign-in was cancelled.',
        shopify_denied: 'Shopify connection was cancelled.', invalid_state: 'Login session expired — please try again.',
        google_failed: 'Google connection failed.', slack_failed: 'Slack connection failed.',
        hubspot_failed: 'HubSpot connection failed.', twitter_failed: 'Twitter connection failed.',
        linkedin_failed: 'LinkedIn connection failed.', quickbooks_failed: 'QuickBooks connection failed.',
        shopify_failed: 'Shopify connection failed.',
      };
      toast.error(msgs[error] || `Connection error: ${error}`);
      clearStatus();
    }
  }, [location.search]);

  useEffect(() => {
    loadAll();
  }, []);

  async function loadAll() {
    setLoading(true);
    try {
      const [credRes, agentRes] = await Promise.all([
        api.get('/credentials'),
        api.get('/agents/my'),
      ]);
      const connectedSet = new Set(credRes.data.connected || []);
      setConnected(connectedSet);
      const needed = new Set();
      for (const agent of agentRes.data.agents || []) {
        for (const b of agent.requiredBindings || []) {
          if (!connectedSet.has(b)) needed.add(b);
        }
      }
      setRequiredKeys(needed);
      if (isSetupMode && needed.size > 0) {
        const first = INTEGRATIONS.find(i => needed.has(i.key) || (i.subKeys && i.subKeys.some(k => needed.has(k))));
        if (first) setOpenKey(first.key);
      }
    } catch {}
    finally { setLoading(false); }
  }

  async function handleDisconnect(key) {
    const int = INTEGRATIONS.find(i => i.key === key);
    const label = int?.label || key;
    if (!confirm(`Disconnect ${label}?`)) return;
    setDisconnecting(key);
    try {
      const keysToRemove = int?.subKeys || [key];
      await Promise.allSettled(keysToRemove.map(k => api.delete(`/credentials/${k}`)));
      toast.success('Disconnected');
      await loadAll();
    } catch (err) {
      toast.error(err.response?.data?.error || err.message);
    } finally { setDisconnecting(null); }
  }

  function isIntConnected(int) {
    return int.subKeys ? int.subKeys.some(k => connected.has(k)) : connected.has(int.key);
  }
  function isIntRequired(int) {
    return int.subKeys
      ? int.subKeys.some(k => requiredKeys.has(k) && !connected.has(k))
      : (requiredKeys.has(int.key) && !connected.has(int.key));
  }

  const connectedList = INTEGRATIONS.filter(i => isIntConnected(i));
  const requiredList  = INTEGRATIONS.filter(i => isIntRequired(i) && !isIntConnected(i));
  const availableList = INTEGRATIONS.filter(i => !isIntConnected(i) && !isIntRequired(i));
  // Needed first, then connected, then everything else — the ordering that the
  // three separate section headings used to convey.
  const allIntegrations = [...requiredList, ...connectedList, ...availableList];

  const cardProps = {
    openKey, connected, disconnecting,
    setOpenKey, setConnected, setRequiredKeys,
    onDisconnect: handleDisconnect, returnTo,
  };

  if (embedded) {
    return (
      <div className="conn-embed">
        {returnTo && (
          <button onClick={() => navigate(returnTo)} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--n-on-surface-45)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: 0, marginBottom: 8 }}
            onMouseOver={e => e.currentTarget.style.color = '#fff'} onMouseOut={e => e.currentTarget.style.color = 'rgba(255,255,255,0.4)'}>
            <svg width="11" height="11" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M13 16l-6-6 6-6"/></svg>
            Back to {returnLabel || 'agent'}
          </button>
        )}
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 160 }}>
            <div style={{ width: 20, height: 20, border: '2px solid var(--n-lift-7)', borderTopColor: 'rgba(255,255,255,0.5)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

            {/* Setup mode banner */}
            {isSetupMode && requiredList.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px', borderRadius: 12, background: 'rgba(91,138,255,0.05)', border: '1px solid rgba(91,138,255,0.15)' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5B8AFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginTop: 1, flexShrink: 0 }}>
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                </svg>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#5B8AFF', marginBottom: 3 }}>Finish connecting your tools</div>
                  <div style={{ fontSize: 11, color: 'rgba(91,138,255,0.6)', lineHeight: 1.5 }}>
                    Your agents need: <strong style={{ color: '#8aadff' }}>{requiredList.map(i => i.label).join(', ')}</strong>
                  </div>
                </div>
              </div>
            )}

            {/* One grid for everything. The old layout split these across three
                headed sections, which meant a page of mostly-empty rows and a
                lot of vertical scrolling. Priority is carried by sort order and
                by the card's own outline instead: needed first, then connected,
                then the rest. */}
            {allIntegrations.length > 0 ? (
              <div style={GRID}>
                {/* Platform features share the grid rather than sitting under
                    their own heading — from the user's side they're just more
                    things that are already working, and a separate section for
                    two cards cost a heading and a row of dead space. */}
                {PLATFORM_FEATURES.map(f => <PlatformCard key={f.key} feature={f} />)}
                {allIntegrations.map(int => (
                  <IntCard key={int.key} int={int} isRequired={isIntRequired(int) && !isIntConnected(int)} {...cardProps} />
                ))}
              </div>
            ) : (
              <div style={{ padding: '16px 18px', borderRadius: 12, background: 'var(--n-lift-4)', border: '1px solid var(--n-lift-7)' }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Start connecting your tools</div>
                <div style={{ fontSize: 11, color: 'var(--n-on-surface-30)', lineHeight: 1.5 }}>
                  Gmail, Slack, HubSpot, and more — connect once and your agents handle the rest.
                </div>
              </div>
            )}

          </div>
        )}
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }

  return (
    <div className="page-in" style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden', position: 'relative', background: BG_GRADIENT }}>
      <NightSky />
      {/* Header */}
      <div style={{ padding: '16px 22px 14px', borderBottom: '1px solid var(--n-lift-6)', flexShrink: 0, position: 'relative', zIndex: 1 }}>
        {returnTo && (
          <button onClick={() => navigate(returnTo)} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--n-on-surface-45)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: 0, marginBottom: 8 }}
            onMouseOver={e => e.currentTarget.style.color = '#fff'} onMouseOut={e => e.currentTarget.style.color = 'rgba(255,255,255,0.4)'}>
            <svg width="11" height="11" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M13 16l-6-6 6-6"/></svg>
            Back to {returnLabel || 'agent'}
          </button>
        )}
        <h1 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 3px' }}>Connections</h1>
        <div style={{ fontSize: 11, color: 'var(--n-on-surface-30)' }}>
          {returnTo
            ? `Connect what ${returnLabel || 'this agent'} needs — you'll come right back here once it's linked.`
            : 'Connect your tools — agents activate automatically once you link what they need.'}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px', position: 'relative', zIndex: 1 }}>
        {loading ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 160 }}>
            <div style={{ width: 20, height: 20, border: '2px solid var(--n-lift-7)', borderTopColor: 'rgba(255,255,255,0.5)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

            {/* Setup mode banner */}
            {isSetupMode && requiredList.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px', borderRadius: 12, background: 'rgba(91,138,255,0.05)', border: '1px solid rgba(91,138,255,0.15)' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5B8AFF" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginTop: 1, flexShrink: 0 }}>
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                </svg>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#5B8AFF', marginBottom: 3 }}>Finish connecting your tools</div>
                  <div style={{ fontSize: 11, color: 'rgba(91,138,255,0.6)', lineHeight: 1.5 }}>
                    Your agents need: <strong style={{ color: '#8aadff' }}>{requiredList.map(i => i.label).join(', ')}</strong>
                  </div>
                </div>
              </div>
            )}

            {/* One grid for everything. The old layout split these across three
                headed sections, which meant a page of mostly-empty rows and a
                lot of vertical scrolling. Priority is carried by sort order and
                by the card's own outline instead: needed first, then connected,
                then the rest. */}
            {allIntegrations.length > 0 ? (
              <div style={GRID}>
                {/* Platform features share the grid rather than sitting under
                    their own heading — from the user's side they're just more
                    things that are already working, and a separate section for
                    two cards cost a heading and a row of dead space. */}
                {PLATFORM_FEATURES.map(f => <PlatformCard key={f.key} feature={f} />)}
                {allIntegrations.map(int => (
                  <IntCard key={int.key} int={int} isRequired={isIntRequired(int) && !isIntConnected(int)} {...cardProps} />
                ))}
              </div>
            ) : (
              <div style={{ padding: '16px 18px', borderRadius: 12, background: 'var(--n-lift-4)', border: '1px solid var(--n-lift-7)' }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Start connecting your tools</div>
                <div style={{ fontSize: 11, color: 'var(--n-on-surface-30)', lineHeight: 1.5 }}>
                  Gmail, Slack, HubSpot, and more — connect once and your agents handle the rest.
                </div>
              </div>
            )}

          </div>
        )}
      </div>

      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}
