import React, { useState, useRef, useCallback, useEffect, forwardRef, useImperativeHandle } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api.js';
import toast from 'react-hot-toast';
import { IntegrationIcon as BrandIcon } from '../lib/integrationIcons.jsx';
import { useStore } from '../lib/store.js';
import MentionTextarea from './MentionTextarea.jsx';
import { GT, BG_GRADIENT, NightSky } from '../lib/theme.jsx';

// Action types the Pro "Auto-fill with AI" button knows how to fill —
// mirrors AUTOFILL_FIELD_GUIDE on the backend.
const AUTOFILL_ACTION_TYPES = new Set(['sheets', 'email', 'sms', 'slack', 'calendar', 'create_invoice', 'send_report', 'tag_contact']);

// ── Layout constants ───────────────────────────────────────────────────────────
const NODE_W = 190;
const NODE_H = 100;
const PAD    = 40;
const PORT_R = 5;

// ── Cost per node execution ───────────────────────────────────────────────────
const NODE_COSTS = {
  missed_call: 0.005, inbound_voice: 0.02, inbound_message: 0.0075,
  email_received: 0, shopify_cart_abandoned: 0, shopify_order_delivered: 0,
  cron_daily: 0, cron_weekly: 0, webhook: 0, form_submit: 0,
  ai: 0.002, loop: 0.008, condition: 0,
  email: 0, sms: 0.0075, slack: 0, crm: 0, calendar: 0, sheets: 0,
  shopify: 0, web_search: 0.001, web_fetch: 0, scrape: 0.005,
  escalate: 0, wait: 0, memory_write: 0, memory_read: 0, rss_fetch: 0, generic: 0,
  cron_hourly: 0, sheets_row_added: 0, stripe_payment: 0, hubspot_deal_changed: 0, new_contact_added: 0,
  voice_call: 0.02, hubspot_deal: 0, create_invoice: 0, tag_contact: 0, send_report: 0,
  cron_monthly: 0, cron_daily_check: 0, cron_daily_schedule: 0, cron_midweek: 0, list_upload: 0,
  accounting: 0, phone: 0.0075, mcp: 0.001, agent: 0.005, assign: 0, social_post: 0,
  // Billed to the user's own Higgsfield credits, so it costs Noctus nothing.
  generate_media: 0,
};
function nodeRunCost(n) {
  if (n.type === 'trigger') return NODE_COSTS[n.triggerType] || 0;
  if (n.type === 'action')  return NODE_COSTS[n.actionType]  || 0;
  return NODE_COSTS[n.type] || 0;
}

// ── Node type colours ─────────────────────────────────────────────────────────
const NODE_COLORS_DARK = {
  trigger:   { bg: '#0d1828', border: '#2d6ab8', text: '#6aaae8', label: 'Trigger'   },
  ai:        { bg: '#130e22', border: '#6038c0', text: '#a070e0', label: 'AI'        },
  loop:      { bg: '#0a1a14', border: '#1e8870', text: '#30d0b0', label: 'Loop'      },
  condition: { bg: '#1a1200', border: '#8a6c10', text: '#d0a030', label: 'Condition' },
  action:    { bg: '#0a1812', border: '#248848', text: '#48c870', label: 'Action'    },
};

// Light mode can't reuse the dark set: those `bg` values are near-black tints
// meant to sit ON a dark canvas, and over a white one they render as murky
// grey with washed pastel text. Here the node is FILLED with its saturated
// colour and the text goes white — the same treatment the cards get.
const NODE_COLORS_LIGHT = {
  trigger:   { bg: '#2f6fc0', border: '#1f4f8f', text: '#ffffff', label: 'Trigger'   },
  ai:        { bg: '#6038c0', border: '#47299a', text: '#ffffff', label: 'AI'        },
  loop:      { bg: '#12806a', border: '#0c6153', text: '#ffffff', label: 'Loop'      },
  condition: { bg: '#8a6410', border: '#6b4d0b', text: '#ffffff', label: 'Condition' },
  action:    { bg: '#1f7a3f', border: '#165c2e', text: '#ffffff', label: 'Action'    },
};

let NODE_COLORS = NODE_COLORS_DARK;

// ── Integration config ─────────────────────────────────────────────────────────
// icon: path to public SVG (served by Vite) or null for inline SVG
const INTEGRATIONS = {
  email:        { label: 'Gmail',           color: '#4285F4', icon: '/gmail.svg',          bindingKey: 'email',   svgPaths: null },
  calendar:     { label: 'Google Calendar', color: '#1A73E8', icon: '/googlecalendar.svg', bindingKey: 'calendar',svgPaths: null },
  crm:          { label: 'HubSpot',         color: '#FF7A59', icon: '/hubspot.svg',         bindingKey: 'crm',     svgPaths: null },
  save_contact: { label: 'HubSpot / Sheets',color: '#34A853', icon: null,                  bindingKey: null,      svgPaths: ['M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2','M9 11a4 4 0 100-8 4 4 0 000 8z'] },
  shopify:      { label: 'Shopify',         color: '#96BF48', icon: '/shopify.svg',         bindingKey: 'ecommerce_platform', svgPaths: null },
  sms:          { label: 'Twilio SMS',      color: '#F22F46', icon: null,                  bindingKey: 'phone',   svgPaths: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81 19.79 19.79 0 01.1 1.1A2 2 0 012.18 1h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.91 8.15a16 16 0 006.94 6.94l1.51-1.52a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'] },
  slack:        { label: 'Slack',           color: '#9B59B6', icon: null,                  bindingKey: 'slack',   svgPaths: ['M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z'] },
  sheets:       { label: 'Google Sheets',   color: '#34A853', icon: null,                  bindingKey: 'sheets',  svgPaths: ['M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z','M14 2v6h6','M16 13H8','M16 17H8'] },
  scrape:       { label: 'Web Scraper',     color: '#6366F1', icon: null,                  bindingKey: null,      svgPaths: ['M11 20A7 7 0 1111 6a7 7 0 000 14z','M21 21l-4.35-4.35'] },
  escalate:     { label: 'Human Agent',     color: '#EC4899', icon: null,                  bindingKey: null,      svgPaths: ['M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2','M9 11a4 4 0 100-8 4 4 0 000 8z'] },
  generate_media: { label: 'Generate Media', color: '#d1fe17', icon: '/higgsfield.svg',     bindingKey: 'higgsfield', svgPaths: ['M3 4h18v14H3z','M3 14.5l4.5-4a2 2 0 012.7 0L15 15'] },
  wait:         { label: 'Delay',           color: 'var(--n-ink-4)',    icon: null,                  bindingKey: null,      svgPaths: ['M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z','M12 6v6l4 2'] },
  generic:      { label: 'Internal',        color: 'var(--n-ink-6)',    icon: null,                  bindingKey: null,      svgPaths: ['M12 20h9','M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z'] },
  voice_call:   { label: 'Voice (Telnyx)', color: '#00B4D8', icon: null,                  bindingKey: 'phone',   svgPaths: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81 19.79 19.79 0 01.1 1.1A2 2 0 012.18 1h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.91 8.15a16 16 0 006.94 6.94l1.51-1.52a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'] },
  hubspot_deal: { label: 'HubSpot Deal',   color: '#FF7A59', icon: '/hubspot.svg',         bindingKey: 'crm',     svgPaths: null },
  create_invoice:{ label: 'QuickBooks',    color: '#2CA01C', icon: null,                  bindingKey: 'accounting', svgPaths: ['M12 1v22M17 5H9.5a3.5 3.5 0 100 7h5a3.5 3.5 0 110 7H6'] },
  tag_contact:  { label: 'Tag Contact',    color: '#6366F1', icon: null,                  bindingKey: null,      svgPaths: ['M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z','M7 7h.01'] },
  send_report:  { label: 'Report',         color: '#3B82F6', icon: null,                  bindingKey: null,      svgPaths: ['M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z','M14 2v6h6','M16 13H8'] },
  accounting:   { label: 'QuickBooks',     color: '#2CA01C', icon: null,                  bindingKey: 'accounting', svgPaths: ['M12 1v22M17 5H9.5a3.5 3.5 0 100 7h5a3.5 3.5 0 110 7H6'] },
  phone:        { label: 'Twilio',         color: '#F22F46', icon: null,                  bindingKey: 'phone',   svgPaths: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81 19.79 19.79 0 01.1 1.1A2 2 0 012.18 1h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.91 8.15a16 16 0 006.94 6.94l1.51-1.52a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'] },
  mcp:          { label: 'MCP Tool',       color: '#FF8C42', icon: null,                  bindingKey: null,      svgPaths: ['M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z'] },
  agent:        { label: 'Sub-Agent',      color: '#A070E0', icon: null,                  bindingKey: null,      svgPaths: ['M12 8V4H8','M4 8h16v10a2 2 0 01-2 2H6a2 2 0 01-2-2z','M2 14h2m16 0h2','M9 18v-2m6 2v-2'] },
  memory_write: { label: 'Memory',         color: '#F5B942', icon: null,                  bindingKey: null,      svgPaths: ['M6 2h9l5 5v13a2 2 0 01-2 2H6a2 2 0 01-2-2V4a2 2 0 012-2z','M14 2v5h5','M9 15h6','M9 11h6'] },
  memory_read:  { label: 'Memory',         color: '#F5B942', icon: null,                  bindingKey: null,      svgPaths: ['M4 19.5A2.5 2.5 0 016.5 17H20','M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z'] },
  web_search:   { label: 'Web Search',     color: '#6366F1', icon: null,                  bindingKey: null,      svgPaths: ['M11 20A7 7 0 1111 6a7 7 0 000 14z','M21 21l-4.35-4.35'] },
  web_fetch:    { label: 'HTTP Request',   color: '#6366F1', icon: null,                  bindingKey: null,      svgPaths: ['M12 2a10 10 0 100 20 10 10 0 000-20z','M2 12h20','M12 2a15 15 0 010 20','M12 2a15 15 0 000 20'] },
  rss_fetch:    { label: 'RSS Feed',       color: '#F97316', icon: null,                  bindingKey: null,      svgPaths: ['M4 11a9 9 0 019 9','M4 4a16 16 0 0116 16','M5 19a1 1 0 100-2 1 1 0 000 2z'] },
  assign:       { label: 'Team Assign',    color: '#6366F1', icon: null,                  bindingKey: null,      svgPaths: ['M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2','M9 11a4 4 0 100-8 4 4 0 000 8z','M23 21v-2a4 4 0 00-3-3.87','M16 3.13a4 4 0 010 7.75'] },
  social_post:  { label: 'Social Post',    color: '#9B59B6', icon: null,                  bindingKey: 'social_accounts', svgPaths: ['M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3z'] },
};

// What integration does each trigger type need?
const TRIGGER_INTEGRATION = {
  missed_call:              { label: 'Twilio',   color: '#F22F46', bindingKey: 'phone',   svgPaths: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81 19.79 19.79 0 01.1 1.1A2 2 0 012.18 1h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.91 8.15a16 16 0 006.94 6.94l1.51-1.52a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'] },
  inbound_voice:            { label: 'Twilio',   color: '#F22F46', bindingKey: 'phone',   svgPaths: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81 19.79 19.79 0 01.1 1.1A2 2 0 012.18 1h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.91 8.15a16 16 0 006.94 6.94l1.51-1.52a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'] },
  inbound_message:          { label: 'Twilio',   color: '#F22F46', bindingKey: 'phone',   svgPaths: ['M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81 19.79 19.79 0 01.1 1.1A2 2 0 012.18 1h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L6.91 8.15a16 16 0 006.94 6.94l1.51-1.52a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z'] },
  email_received:           { label: 'Gmail',    color: '#4285F4', bindingKey: 'email',   icon: '/gmail.svg' },
  shopify_cart_abandoned:   { label: 'Shopify',        color: '#96BF48', bindingKey: 'ecommerce_platform', icon: '/shopify.svg' },
  shopify_order_delivered:  { label: 'Shopify',        color: '#96BF48', bindingKey: 'ecommerce_platform', icon: '/shopify.svg' },
  sheets_row_added:         { label: 'Google Sheets',  color: '#34A853', bindingKey: 'sheets',   svgPaths: ['M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z','M14 2v6h6','M16 13H8','M16 17H8'] },
  stripe_payment:           { label: 'Stripe',         color: '#635BFF', bindingKey: 'payments', svgPaths: ['M21 4H3a2 2 0 00-2 2v12a2 2 0 002 2h18a2 2 0 002-2V6a2 2 0 00-2-2z','M1 10h22'] },
  hubspot_deal_changed:     { label: 'HubSpot',        color: '#FF7A59', bindingKey: 'crm',      icon: '/hubspot.svg' },
  new_contact_added:        { label: 'HubSpot',        color: '#FF7A59', bindingKey: 'crm',      icon: '/hubspot.svg' },
};

// ── Node palette — groups of draggable node types for the left sidebar ────────
const PALETTE_GROUPS = [
  {
    group: 'Triggers', color: '#2d6ab8', open: true,
    items: [
      { triggerType: 'manual',                 label: 'Manual (Run Button)',emoji: '🖐️' },
      { triggerType: 'cron_hourly',            label: 'Hourly Schedule',    emoji: '⏱' },
      { triggerType: 'cron_daily',              label: 'Daily Schedule',     emoji: '⏰' },
      { triggerType: 'cron_daily_check',        label: 'Daily Check (9am)',  emoji: '🌅' },
      { triggerType: 'cron_daily_schedule',     label: 'Daily (10am)',       emoji: '🗓' },
      { triggerType: 'cron_weekly',             label: 'Weekly Schedule',    emoji: '📅' },
      { triggerType: 'cron_midweek',            label: 'Midweek (Wed 8am)',  emoji: '📆' },
      { triggerType: 'cron_monthly',            label: 'Monthly Schedule',   emoji: '🗓️' },
      { triggerType: 'email_received',         label: 'Email Received',     emoji: '📧' },
      { triggerType: 'missed_call',            label: 'Missed Call',        emoji: '📞' },
      { triggerType: 'inbound_message',        label: 'SMS / Chat',         emoji: '💬' },
      { triggerType: 'sheets_row_added',       label: 'Sheets Row Added',   emoji: '📊' },
      { triggerType: 'stripe_payment',         label: 'Stripe Payment',     emoji: '💳' },
      { triggerType: 'hubspot_deal_changed',   label: 'HubSpot Deal',       emoji: '🤝' },
      { triggerType: 'new_contact_added',      label: 'New Contact',        emoji: '👤' },
      { triggerType: 'shopify_cart_abandoned', label: 'Cart Abandoned',     emoji: '🛒' },
      { triggerType: 'shopify_order_delivered',label: 'Order Delivered',    emoji: '📦' },
      { triggerType: 'webhook',                label: 'Webhook / API',      emoji: '🔗' },
      { triggerType: 'list_upload',            label: 'Upload Target List', emoji: '📇' },
    ],
  },
  {
    group: 'AI Steps', color: '#6038c0', open: true,
    items: [
      { promptType: 'qualify_lead',     label: 'Qualify Lead',     emoji: '🎯' },
      { promptType: 'auto_reply',       label: 'Write Reply',      emoji: '✍️' },
      { promptType: 'classify_intent',  label: 'Classify Intent',  emoji: '🏷️' },
      { promptType: 'summarize',        label: 'Summarize Text',   emoji: '📋' },
      { promptType: 'generate_content', label: 'Generate Content', emoji: '✨' },
      { promptType: 'extract_invoice',  label: 'Extract Data',     emoji: '🔍' },
      { promptType: 'data_report',      label: 'Write Report',     emoji: '📊' },
      { promptType: 'chat_response',    label: 'Chat Reply',       emoji: '💬' },
    ],
  },
  {
    group: 'Conditions', color: '#8a6c10', open: true,
    items: [
      { conditionType: 'ai_yesno', label: 'If ___ (Yes/No)',  emoji: '❓' },
      { conditionType: 'ai_branch', label: 'AI Branches',     emoji: '🌿' },
      { conditionType: 'qualified', label: 'If / Else Branch', emoji: '🔀' },
      { conditionType: 'score_check', label: 'Score Check',    emoji: '📈' },
      { conditionType: 'generic',   label: 'Custom Filter',    emoji: '⚡' },
    ],
  },
  {
    group: 'Actions', color: '#248848', open: false,
    items: [
      { actionType: 'email',         label: 'Send Email',      emoji: '📧' },
      { actionType: 'sms',           label: 'Send SMS',        emoji: '💬' },
      { actionType: 'voice_call',    label: 'Voice Call',      emoji: '📞' },
      { actionType: 'slack',         label: 'Slack Message',   emoji: '💼' },
      { actionType: 'crm',           label: 'Update CRM',      emoji: '👥' },
      { actionType: 'hubspot_deal',  label: 'Create Deal',     emoji: '🤝' },
      { actionType: 'tag_contact',   label: 'Tag Contact',     emoji: '🏷' },
      { actionType: 'calendar',      label: 'Book Calendar',   emoji: '📅' },
      { actionType: 'sheets',        label: 'Google Sheets',   emoji: '📊' },
      { actionType: 'create_invoice',label: 'Create Invoice',  emoji: '💰' },
      { actionType: 'send_report',   label: 'Send Report',     emoji: '📋' },
      { actionType: 'shopify',       label: 'Shopify Action',  emoji: '🛒' },
      { actionType: 'web_search',    label: 'Web Search',      emoji: '🔍' },
      { actionType: 'web_fetch',     label: 'HTTP Request',    emoji: '🌐' },
      { actionType: 'scrape',        label: 'Web Scrape',      emoji: '🕷' },
      { actionType: 'escalate',      label: 'Escalate',        emoji: '🚨' },
      { actionType: 'approval',      label: 'Wait for Approval',emoji: '🖐' },
      { actionType: 'generate_media',label: 'Generate Media',   emoji: '🎨' },
      { actionType: 'wait',          label: 'Delay / Wait',    emoji: '⏱' },
      { actionType: 'memory_write',  label: 'Save Memory',     emoji: '💾' },
      { actionType: 'memory_read',   label: 'Read Memory',     emoji: '📚' },
      { actionType: 'rss_fetch',     label: 'RSS Feed',        emoji: '📰' },
      { actionType: 'mcp',           label: 'MCP Tool',        emoji: '🔌' },
      { actionType: 'accounting',    label: 'Accounting',      emoji: '📒' },
      { actionType: 'agent',         label: 'Call Sub-Agent',  emoji: '🤖' },
      { actionType: 'assign',        label: 'Assign to Team',  emoji: '🧑‍💼' },
      { actionType: 'social_post',   label: 'Social Post',     emoji: '📣' },
    ],
  },
];

// ── Timezone list ─────────────────────────────────────────────────────────────
const TIMEZONES = [
  { value: 'America/New_York',    label: 'Eastern (ET)'       },
  { value: 'America/Chicago',     label: 'Central (CT)'       },
  { value: 'America/Denver',      label: 'Mountain (MT)'      },
  { value: 'America/Los_Angeles', label: 'Pacific (PT)'       },
  { value: 'America/Phoenix',     label: 'Arizona (no DST)'   },
  { value: 'America/Anchorage',   label: 'Alaska (AKT)'       },
  { value: 'Pacific/Honolulu',    label: 'Hawaii (HST)'       },
  { value: 'Europe/London',       label: 'London (GMT/BST)'   },
  { value: 'Europe/Paris',        label: 'Paris (CET/CEST)'   },
  { value: 'Europe/Berlin',       label: 'Berlin (CET/CEST)'  },
  { value: 'Asia/Tokyo',          label: 'Tokyo (JST)'        },
  { value: 'Asia/Shanghai',       label: 'Beijing (CST)'      },
  { value: 'Asia/Kolkata',        label: 'India (IST)'        },
  { value: 'Asia/Dubai',          label: 'Dubai (GST)'        },
  { value: 'Australia/Sydney',    label: 'Sydney (AEST/AEDT)' },
  { value: 'UTC',                 label: 'UTC'                },
];

// ── Helpers ───────────────────────────────────────────────────────────────────
const inputPort  = n => ({ x: (n.x||0) + PAD,          y: (n.y||0) + PAD + NODE_H/2 });
const outputPort = n => ({ x: (n.x||0) + PAD + NODE_W, y: (n.y||0) + PAD + NODE_H/2 });

// Colour a condition label pill based on its text
// Distinct, stable colors for custom branch labels (AI branch conditions,
// or anything typed that isn't a recognized yes/no/retry keyword below) —
// hashed from the label text so the same label always lands on the same
// color across renders and reloads, and different branches read as visibly
// different paths instead of all fading into one grey "other" pill.
const CUSTOM_PILL_PALETTE = [
  { bg: '#0a1020', stroke: '#2d4a8a', fg: '#6a9aff' },
  { bg: '#150a20', stroke: '#5a2d8a', fg: '#b070ff' },
  { bg: '#200a18', stroke: '#8a2d5a', fg: '#ff70b0' },
  { bg: '#0a1a1a', stroke: '#2d7a7a', fg: '#40d0d0' },
  { bg: '#201408', stroke: '#8a5a20', fg: '#ffa040' },
  { bg: '#14081a', stroke: '#5a2d7a', fg: '#a070d0' },
];

function pillColor(text) {
  const t = (text || '').toLowerCase().trim();
  if (!t) return { bg: 'var(--n-card2)', stroke: 'var(--n-line)', fg: 'var(--n-ink-6)' };
  if (['yes','true','success','done','continue'].includes(t))
    return { bg: '#061408', stroke: '#1a4828', fg: '#4cd97a' };
  if (['no','false','error','fail','failed','ended'].includes(t))
    return { bg: '#150505', stroke: '#3a1010', fg: '#f06060' };
  if (['retry','skip','maybe','loop'].includes(t))
    return { bg: '#140e00', stroke: '#3a2800', fg: '#d0900a' };
  let hash = 0;
  for (let i = 0; i < t.length; i++) hash = (hash * 31 + t.charCodeAt(i)) >>> 0;
  return CUSTOM_PILL_PALETTE[hash % CUSTOM_PILL_PALETTE.length];
}


// ── NodeBox ───────────────────────────────────────────────────────────────────
// Memoized so dragging one node doesn't re-render every other node on the canvas.
const NodeBox = React.memo(function NodeBox({
  node, selected, connecting, editingLabel, onMouseDown, onStartConnect, onCompleteConnect, onLabelChange, onLabelBlur,
  editingDesc, onStartDescEdit, onDescChange, onDescCommit, onDescBlur, descBusy, onDelete,
  onStartLabelEdit, onLabelCommit, labelBusy,
}) {
  const c     = NODE_COLORS[node.type] || NODE_COLORS.action;
  const out   = outputPort(node);
  const inp2  = inputPort(node);

  // Integration badge
  const integ = node.type === 'action' ? INTEGRATIONS[node.actionType || 'generic']
               : node.type === 'trigger' ? TRIGGER_INTEGRATION[node.triggerType]
               : null;

  // AI nodes show — and let you retype — the plain-language description; every
  // other node type shows its script/style config as before.
  const rawPreview = node.type === 'ai' ? (node.config?.simpleDesc || node.config?.script) : (node.config?.script || node.config?.style);
  const preview = (rawPreview || '').split('\n').find(l => l.trim()) || '';

  return (
    <g>
      {/* Input port */}
      <circle cx={inp2.x} cy={inp2.y} r={PORT_R + 7} fill="transparent"
        style={{ cursor: connecting ? 'crosshair' : 'default' }}
        onMouseUp={e => { e.stopPropagation(); if (connecting) onCompleteConnect(node); }}
        onClick={e => e.stopPropagation()} />
      <circle cx={inp2.x} cy={inp2.y} r={PORT_R}
        fill={connecting ? c.border : 'var(--n-card)'} stroke={c.border} strokeWidth={1.5}
        style={{ pointerEvents: 'none' }} />

      {/* Node body */}
      <foreignObject x={(node.x||0)+PAD} y={(node.y||0)+PAD} width={NODE_W} height={NODE_H} style={{ overflow: 'visible' }}>
        <div
          xmlns="http://www.w3.org/1999/xhtml"
          onMouseDown={e => { e.stopPropagation(); onMouseDown(e, node); }}
          onMouseUp={e => { if (connecting) { e.stopPropagation(); onCompleteConnect(node); } }}
          onClick={e => { e.stopPropagation(); if (connecting) onCompleteConnect(node); }}
          style={{
            width: NODE_W, height: NODE_H, boxSizing: 'border-box', overflow: 'hidden',
            background: c.text === '#ffffff'
              ? `linear-gradient(165deg, ${c.bg}, ${c.border})`
              : `linear-gradient(165deg, ${c.border}2E, ${c.bg}CC)`,
            backdropFilter: 'blur(14px) saturate(160%)', WebkitBackdropFilter: 'blur(14px) saturate(160%)',
            borderRadius: 11,
            border: `1.5px solid ${selected ? '#fff' : c.border + 'AA'}`,
            boxShadow: selected
              ? `inset 0 1px 0 rgba(255,255,255,0.18), 0 0 0 2px ${c.border}80, 0 8px 28px rgba(0,0,0,${c.text === '#ffffff' ? 0.22 : 0.6})`
              : `inset 0 1px 0 rgba(255,255,255,0.14), 0 4px 16px rgba(0,0,0,${c.text === '#ffffff' ? 0.16 : 0.45})`,
            cursor: connecting ? 'crosshair' : 'grab',
            userSelect: 'none', display: 'flex', flexDirection: 'column',
          }}>
          <div style={{ flex: 1, padding: '9px 11px 5px' }}>
            {/* Header row */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 5 }}>
              <span style={{ fontSize: 8, fontWeight: 700, color: c.text, letterSpacing: '0.06em', opacity: c.text === '#ffffff' ? 0.85 : 0.7 }}>
                {node.type === 'loop' ? '↻' : ''}{(NODE_COLORS[node.type]?.label || 'Node').toUpperCase()}
              </span>
              {/* Integration icon */}
              {integ?.bindingKey && (
                <div style={{ marginLeft: 'auto' }}>
                  <BrandIcon type={integ.bindingKey} size={18} />
                </div>
              )}
            </div>

            {/* Label — double-click to retype; Enter can redefine what this
                step actually does, not just rename it (Starter+) */}
            {editingLabel ? (
              <input
                autoFocus
                defaultValue={node.label}
                onFocus={e => e.target.select()}
                onChange={e => onLabelChange(node.id, e.target.value)}
                onBlur={e => onLabelCommit(node, e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') { e.preventDefault(); onLabelCommit(node, e.target.value); }
                  if (e.key === 'Escape') { e.target.value = node.label; e.target.blur(); }
                }}
                onClick={e => e.stopPropagation()}
                onMouseDown={e => e.stopPropagation()}
                style={{ width: '100%', fontSize: 12, fontWeight: 700, color: '#fff', background: 'transparent', border: 'none', outline: 'none', padding: 0, fontFamily: 'inherit', boxSizing: 'border-box', marginBottom: 2 }}
              />
            ) : (
              <div
                onDoubleClick={e => { e.stopPropagation(); onStartLabelEdit(node); }}
                title="Double-click to retype"
                style={{ fontSize: 12, fontWeight: 700, color: labelBusy ? 'rgba(255,255,255,0.5)' : '#fff', lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: 2, cursor: 'text' }}>
                {labelBusy ? 'Updating…' : node.label}
              </div>
            )}

            {node.type === 'ai' && editingDesc ? (
              <textarea
                autoFocus
                defaultValue={node.config?.simpleDesc || ''}
                onFocus={e => e.target.select()}
                onClick={e => e.stopPropagation()}
                onMouseDown={e => e.stopPropagation()}
                onChange={e => onDescChange(node.id, e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onDescCommit(node.id, e.target.value); }
                  if (e.key === 'Escape') e.target.blur();
                }}
                onBlur={onDescBlur}
                placeholder="Say what this step should do, then press Enter…"
                rows={2}
                style={{ width: '100%', fontSize: 9, color: 'rgba(255,255,255,0.9)', background: 'rgba(0,0,0,0.22)', border: '1px solid rgba(255,255,255,0.18)', borderRadius: 4, padding: '3px 5px', fontFamily: 'inherit', resize: 'none', outline: 'none', lineHeight: 1.35, boxSizing: 'border-box' }}
              />
            ) : node.type === 'ai' ? (
              <div
                onMouseDown={e => { e.stopPropagation(); onStartDescEdit(node); }}
                title="Click to retype what this step does"
                style={{ fontSize: 9, color: descBusy ? 'rgba(255,255,255,0.45)' : preview ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.5)', fontStyle: preview ? 'normal' : 'italic', lineHeight: 1.35, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', cursor: 'text' }}>
                {descBusy ? 'Rewriting instructions…' : preview ? preview.slice(0, 90) : 'Click to describe what this step does…'}
              </div>
            ) : preview ? (
              <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.72)', lineHeight: 1.35, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                {preview.slice(0, 90)}
              </div>
            ) : null}
          </div>

          {/* Bottom status bar */}
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.16)', padding: '3px 8px 4px 10px', display: 'flex', alignItems: 'center', gap: 5 }}>
            {integ && (
              <span style={{ fontSize: 8, color: 'rgba(255,255,255,0.62)' }}>{integ.label}</span>
            )}
            <span style={{ fontSize: 8, color: 'rgba(255,255,255,0.5)', marginLeft: 'auto' }}>
              {selected ? '● editing' : 'click to edit'}
            </span>
            {selected && (
              <button
                title="Delete node"
                onMouseDown={e => { e.stopPropagation(); onDelete(node); }}
                style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.55)', cursor: 'pointer', padding: '0 0 0 4px', display: 'flex', flexShrink: 0 }}
                onMouseOver={e => e.currentTarget.style.color = '#ff8a8a'} onMouseOut={e => e.currentTarget.style.color = 'rgba(255,255,255,0.55)'}>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>
              </button>
            )}
          </div>
        </div>
      </foreignObject>

      {/* Output port */}
      <circle cx={out.x} cy={out.y} r={PORT_R + 7} fill="transparent" style={{ cursor: 'crosshair' }}
        onMouseDown={e => { e.stopPropagation(); e.preventDefault(); onStartConnect(node); }} />
      <circle cx={out.x} cy={out.y} r={PORT_R}
        fill={selected ? '#fff' : c.border} stroke="transparent" strokeWidth={0}
        style={{ pointerEvents: 'none' }} />
    </g>
  );
});

// ── Panel shared styles ────────────────────────────────────────────────────────
const S = {
  lbl:  { display: 'block', fontSize: 9, color: GT.sub, fontWeight: 700, letterSpacing: '0.07em', marginBottom: 4, textTransform: 'uppercase' },
  inp:  { width: '100%', fontSize: 11, padding: '7px 9px', borderRadius: 7, background: 'var(--n-lift-6)', border: `1px solid ${GT.glassLine}`, color: 'var(--n-ink)', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' },
  sel:  { width: '100%', fontSize: 11, padding: '7px 9px', borderRadius: 7, background: 'var(--n-lift-6)', border: `1px solid ${GT.glassLine}`, color: 'var(--n-ink)', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box', cursor: 'pointer' },
  div:  { height: 1, background: GT.glassLine, margin: '0' },
  hint: { fontSize: 9, color: 'rgba(255,255,255,0.32)', marginTop: 4, lineHeight: 1.5 },
};

function F({ label, hint, children }) {
  return (
    <div style={{ marginBottom: 10 }}>
      {label && <label style={S.lbl}>{label}</label>}
      {children}
      {hint && <div style={S.hint}>{hint}</div>}
    </div>
  );
}

function ConnectBanner({ integ, navigate, instanceId, agentTitle }) {
  const isEmail = ['email', 'calendar', 'sheets'].includes(integ.bindingKey);
  function goConnect() {
    const params = new URLSearchParams();
    if (instanceId) params.set('returnTo', `/my-agents/${instanceId}`);
    if (agentTitle) params.set('returnLabel', agentTitle);
    const qs = params.toString();
    navigate(`/connections${qs ? `?${qs}` : ''}`);
  }
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 11px', background: 'var(--n-tint-5)', border: `1px solid ${GT.glassLine}`, borderRadius: 8, marginBottom: 10 }}>
      <BrandIcon type={integ.bindingKey} size={28} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 10, color: 'var(--n-ink-2)', fontWeight: 600 }}>{integ.label}</div>
        <div style={{ fontSize: 9, color: 'var(--n-ink-7)' }}>
          {isEmail ? 'Not connected — separate from signing in with Google' : 'Not connected'}
        </div>
      </div>
      <button onClick={goConnect}
        style={{ fontSize: 10, padding: '5px 11px', borderRadius: 6, border: '1px solid #2a2a2a', background: 'var(--n-card2)', color: 'var(--n-on-surface)', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, flexShrink: 0, whiteSpace: 'nowrap' }}>
        Connect →
      </button>
    </div>
  );
}

function ConnectedBadge({ integ }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, color: '#4cd97a', marginBottom: 10 }}>
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>
      {integ.label} connected
    </div>
  );
}

// Reads the real header row off a connected Google Sheet so you can click a
// column name instead of guessing/typing {{newRows.0.WhateverYouGuessed}} —
// e.g. the Coffee Chat agent's "which column has the email" problem, without
// needing a new OAuth scope (this reuses the read access the app already
// has once a sheet URL is pasted, it doesn't need to *list* your Drive).
function SheetColumnHelper({ sheetUrl, sheetTab }) {
  const [columns, setColumns] = useState(null);
  const [loading, setLoading] = useState(false);

  async function fetchColumns() {
    if (!sheetUrl?.trim()) return toast.error('Paste a spreadsheet URL above first');
    setLoading(true);
    try {
      const { data } = await api.post('/workflow/sheet-columns', { sheetUrl, sheetTab });
      if (!data.connected) { toast.error("Couldn't read that sheet — check it's shared with your connected Google account"); setColumns(null); }
      else if (!data.columns.length) { toast('No header row found in that tab', { icon: '⚠️' }); setColumns([]); }
      else setColumns(data.columns);
    } catch { toast.error('Failed to read the spreadsheet'); }
    finally { setLoading(false); }
  }

  function copyRef(col) {
    const ref = `{{newRows.0.${col}}}`;
    navigator.clipboard.writeText(ref).catch(() => {});
    toast.success(`Copied ${ref} — paste it into any field below, like an email's "To"`);
  }

  return (
    <div style={{ marginTop: 2, marginBottom: 10 }}>
      <button type="button" onClick={fetchColumns} disabled={loading}
        style={{ fontSize: 10, padding: '5px 10px', borderRadius: 6, background: 'rgba(52,168,83,0.08)', border: '1px solid rgba(52,168,83,0.3)', color: '#5fc888', cursor: loading ? 'default' : 'pointer', fontFamily: 'inherit', fontWeight: 600 }}>
        {loading ? 'Reading sheet…' : columns ? 'Refresh columns' : 'Show columns from this sheet'}
      </button>
      {columns?.length > 0 && (
        <>
          <div style={{ fontSize: 9, color: 'var(--n-ink-6)', margin: '7px 0 5px' }}>Click a column to copy a reference to it:</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {columns.map(col => (
              <button key={col} type="button" onClick={() => copyRef(col)} title={`Copy {{newRows.0.${col}}}`}
                style={{ fontSize: 10, padding: '4px 9px', borderRadius: 5, background: 'var(--n-raised)', border: '1px solid #2a2a2a', color: 'var(--n-ink-2)', cursor: 'pointer', fontFamily: 'inherit' }}
                onMouseOver={e => { e.currentTarget.style.borderColor = '#4a9e4a'; e.currentTarget.style.color = '#fff'; }}
                onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--n-line-2)'; e.currentTarget.style.color = 'var(--n-ink-2)'; }}>
                {col}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── Auto-layout: topological sort → column-based placement ────────────────────
function applyAutoLayout(nodes, edges) {
  if (!nodes.length) return nodes;
  const inDeg = new Map(nodes.map(n => [n.id, 0]));
  const adj   = new Map(nodes.map(n => [n.id, []]));
  edges.forEach(e => {
    if (adj.has(e.from)) adj.get(e.from).push(e.to);
    if (inDeg.has(e.to)) inDeg.set(e.to, inDeg.get(e.to) + 1);
  });
  const levels = new Map();
  const queue  = [];
  nodes.forEach(n => { if (!inDeg.get(n.id)) { queue.push(n.id); levels.set(n.id, 0); } });
  while (queue.length) {
    const id = queue.shift();
    const l  = levels.get(id);
    (adj.get(id) || []).forEach(nid => {
      const nl = l + 1;
      if (!levels.has(nid) || levels.get(nid) < nl) levels.set(nid, nl);
      inDeg.set(nid, inDeg.get(nid) - 1);
      if (inDeg.get(nid) <= 0) queue.push(nid);
    });
  }
  nodes.forEach(n => { if (!levels.has(n.id)) levels.set(n.id, 0); });
  const byLevel = {};
  nodes.forEach(n => { const l = levels.get(n.id); (byLevel[l] = byLevel[l] || []).push(n); });
  Object.values(byLevel).forEach(g => g.sort((a, b) => (a.y || 0) - (b.y || 0)));
  return nodes.map(n => {
    const l     = levels.get(n.id);
    const group = byLevel[l];
    const idx   = group.indexOf(n);
    const count = group.length;
    const totalH = (count - 1) * 160;
    return { ...n, x: 50 + l * 300, y: Math.max(10, 160 - totalH / 2 + idx * 160) };
  });
}

// ── Main component ─────────────────────────────────────────────────────────────
const NodeEditor = forwardRef(function NodeEditor({ workflow, onWorkflowChange, instanceId, knowledgeFiles = [], bindings = {}, agentTitle = '', onSelectionChange, onSaveWithoutInstance, onSaved, saveLabel, fitOnOpen = false }, ref) {
  const navigate = useNavigate();
  const isLight = useStore(s => s.theme === 'light');
  // Module-level so the node/edge helpers below can read it without threading
  // the theme through every one of them.
  NODE_COLORS = isLight ? NODE_COLORS_LIGHT : NODE_COLORS_DARK;
  const user = useStore(s => s.user);
  const isPro = ['pro', 'business'].includes(user?.plan);

  const [selectedId,     setSelectedId]     = useState(null);
  // Plain-English authoring is the default path now: you describe what the step
  // should do and the AI configures it. The typed fields still exist, but behind
  // "Advanced" — for most steps you should never have to think about a recipient
  // field or a duration unit.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [intentBusy,   setIntentBusy]   = useState(false);
  const [editingLabelId, setEditingLabelId] = useState(null);
  const [editingDescId,  setEditingDescId]  = useState(null);
  const [generatingId,   setGeneratingId]   = useState(null);
  const [retypingId,     setRetypingId]     = useState(null);
  const [showAddMenu,    setShowAddMenu]    = useState(false);
  const [saving,         setSaving]         = useState(false);
  const [connectingFrom, setConnectingFrom] = useState(null);
  const [mousePos,       setMousePos]       = useState({ x: 0, y: 0 });
  const [editingEdge,    setEditingEdge]    = useState(null);
  const [mcpTools,   setMcpTools]   = useState([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpError,   setMcpError]   = useState('');
  const [autofillLoading, setAutofillLoading] = useState(false);
  const [listUploading, setListUploading] = useState(false);
  const [listBatch, setListBatch] = useState(null);
  const [subAgents,  setSubAgents]  = useState([]);
  const svgRef    = useRef(null);
  const dragRef   = useRef(null);
  const panStart  = useRef(null);
  const [viewTx,    setViewTx]    = useState({ x: 0, y: 0, s: 1 });
  const [panning,   setPanning]   = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);

  function clientToCanvas(clientX, clientY) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 300, y: 200 };
    return {
      x: (clientX - rect.left - viewTx.x) / viewTx.s,
      y: (clientY - rect.top  - viewTx.y) / viewTx.s,
    };
  }

  function clientToSvg(clientX, clientY) {
    const { x, y } = clientToCanvas(clientX, clientY);
    return { x: x - NODE_W / 2, y: y - NODE_H / 2 };
  }

  function addNodeFromPalette(template, clientX, clientY) {
    const { x, y } = clientToSvg(clientX, clientY);
    const type = template.triggerType ? 'trigger'
               : template.promptType  ? 'ai'
               : template.conditionType ? 'condition'
               : 'action';
    const n = {
      id: `node-${Date.now()}`, type,
      x: Math.max(10, x), y: Math.max(10, y),
      config: template.conditionType === 'ai_branch' ? { branches: [{ label: 'Option A', script: '' }, { label: 'Option B', script: '' }] } : {},
      label: template.label,
      ...(template.triggerType    ? { triggerType:    template.triggerType    } : {}),
      ...(template.promptType     ? { promptType:     template.promptType     } : {}),
      ...(template.conditionType  ? { conditionType:  template.conditionType  } : {}),
      ...(template.actionType     ? { actionType:     template.actionType     } : {}),
    };
    commitNow({ ...workflow, nodes: [...nodes, n] });
    setSelectedId(n.id);
  }

  function handleCanvasDrop(e) {
    e.preventDefault();
    try {
      const raw = e.dataTransfer.getData('application/noctus-node');
      if (raw) addNodeFromPalette(JSON.parse(raw), e.clientX, e.clientY);
    } catch {}
  }

  const nodes = workflow?.nodes || [];
  const edges = workflow?.edges || [];
  const selectedNode = nodes.find(n => n.id === selectedId) || null;
  // Takes a sentence and configures the node from it. Reuses the same
  // /workflow/retype-node endpoint the double-click-retitle flow already used —
  // it returns an actionType plus starting config, which is exactly what's
  // needed here; it just wasn't reachable except by renaming a node.
  const commitIntent = useCallback(async (node, text) => {
    const desc = (text || '').trim();
    if (!desc || desc === node.config?.intent) return;
    setIntentBusy(true);
    try {
      const { data } = await api.post('/workflow/retype-node', {
        nodeType: node.type === 'ai' ? 'ai' : 'action',
        actionType: node.actionType, label: desc, agentTitle,
      });
      const next = {
        ...node,
        ...(data.actionType && node.type === 'action' ? { actionType: data.actionType } : {}),
        config: { ...(node.config || {}), ...(data.config || {}), intent: desc },
      };
      onWorkflowChange({ ...workflow, nodes: nodes.map(n => n.id === node.id ? next : n) });
      toast.success('Step configured from your description');
    } catch (err) {
      if (err?.response?.data?.upgradeRequired) toast.error('Describing steps in plain English is a Starter+ feature.');
      else toast.error(err?.response?.data?.error || 'Could not read that — try rewording it.');
    } finally { setIntentBusy(false); }
  }, [workflow, nodes, onWorkflowChange, agentTitle]);

  const canvasW = Math.max(1000, ...(nodes.map(n => (n.x||0) + NODE_W + PAD * 4)));
  const canvasH = Math.max(600,  ...(nodes.map(n => (n.y||0) + NODE_H + PAD * 4)));

  useEffect(() => { onSelectionChange?.(selectedId); }, [selectedId]);

  // ── Undo/redo history ───────────────────────────────────────────────────────
  // Kept as refs (not state) so pushing history never triggers an extra render,
  // and so stable (useCallback) handlers below always see the latest values.
  const ctxRef            = useRef(null);
  const pastRef           = useRef([]);
  const futureRef         = useRef([]);
  const pendingBaseRef    = useRef(null);
  const debounceTimerRef  = useRef(null);
  ctxRef.current = { workflow, nodes, edges, connectingFrom, selectedId, onWorkflowChange };

  function pushHistory(snapshot) {
    pastRef.current.push(snapshot);
    if (pastRef.current.length > 50) pastRef.current.shift();
    futureRef.current = [];
  }
  function flushPending() {
    if (debounceTimerRef.current) { clearTimeout(debounceTimerRef.current); debounceTimerRef.current = null; }
    if (pendingBaseRef.current !== null) {
      pushHistory(pendingBaseRef.current);
      pendingBaseRef.current = null;
    }
  }
  // Structural edits (add/delete node or edge, type change, re-layout) — one undo step each.
  function commitNow(next) {
    flushPending();
    pushHistory(workflow);
    onWorkflowChange?.(next);
  }
  // Continuous edits (dragging, typing) — coalesced into a single undo step per burst.
  function commitDebounced(next) {
    if (pendingBaseRef.current === null) pendingBaseRef.current = workflow;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(flushPending, 500);
    onWorkflowChange?.(next);
  }
  function undo() {
    flushPending();
    if (!pastRef.current.length) return;
    const prev = pastRef.current.pop();
    futureRef.current.push(workflow);
    onWorkflowChange?.(prev);
  }
  function redo() {
    if (!futureRef.current.length) return;
    const next = futureRef.current.pop();
    pastRef.current.push(workflow);
    onWorkflowChange?.(next);
  }
  useEffect(() => () => { if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current); }, []);

  // ── Drag ──────────────────────────────────────────────────────────────────
  // Stable identities (empty deps) so memoized NodeBoxes don't all re-render
  // on every mousemove — only the dragged node's props actually change.
  const handleNodeMouseDown = useCallback((e, node) => {
    if (ctxRef.current.connectingFrom) return;
    setSelectedId(node.id);
    setEditingLabelId(null);
    dragRef.current = { nodeId: node.id, startX: e.clientX, startY: e.clientY, origX: node.x||0, origY: node.y||0 };
  }, []);

  const startConnect = useCallback((fromNode) => {
    setConnectingFrom(fromNode.id);
  }, []);

  const completeConnect = useCallback((toNode) => {
    const { connectingFrom: cf, edges: eds, workflow: wf, onWorkflowChange: owc } = ctxRef.current;
    if (!cf || toNode.id === cf) { setConnectingFrom(null); return; }
    if (eds.some(e => e.from === cf && e.to === toNode.id)) {
      toast('Already connected'); setConnectingFrom(null); return;
    }
    flushPending();
    pushHistory(wf);
    owc?.({ ...wf, edges: [...eds, { from: cf, to: toNode.id, label: '' }] });
    setConnectingFrom(null);
  }, []);

  const handleDeleteNode = useCallback((node) => {
    const { workflow: wf, nodes: nds, edges: eds, onWorkflowChange: owc } = ctxRef.current;
    flushPending();
    pushHistory(wf);
    owc?.({ ...wf, nodes: nds.filter(n => n.id !== node.id), edges: eds.filter(e => e.from !== node.id && e.to !== node.id) });
    setSelectedId(null);
    toast('Node deleted — Cmd/Ctrl+Z to undo', { icon: '🗑️' });
  }, []);

  const handleLabelChange = useCallback((id, label) => {
    const { workflow: wf, nodes: nds, onWorkflowChange: owc } = ctxRef.current;
    if (pendingBaseRef.current === null) pendingBaseRef.current = wf;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(flushPending, 500);
    owc?.({ ...wf, nodes: nds.map(n => n.id === id ? { ...n, label } : n) });
  }, []);

  const handleLabelBlur = useCallback(() => {
    flushPending();
    setEditingLabelId(null);
  }, []);

  const startLabelEdit = useCallback((node) => {
    if (ctxRef.current.connectingFrom) return;
    setSelectedId(node.id);
    setEditingDescId(null);
    setEditingLabelId(node.id);
  }, []);

  // Double-click a node's title, retype it, hit Enter — for AI and action
  // nodes (Starter+) this doesn't just rename the node, it re-reads the new
  // title as an instruction and updates what the step actually does (for
  // action nodes, that can mean switching to a different action entirely,
  // e.g. retitling "Send Email" to "Text them instead" becomes an SMS node).
  const handleLabelCommit = useCallback(async (node, rawLabel) => {
    const label = (rawLabel ?? '').trim();
    flushPending();
    setEditingLabelId(null);
    if (!label || label === node.label) return;

    const { workflow: wf, nodes: nds, onWorkflowChange: owc } = ctxRef.current;
    const canRetype = ['starter', 'pro', 'business'].includes(useStore.getState().user?.plan);
    const retypable = node.type === 'ai' || node.type === 'action';

    if (!retypable || !canRetype) {
      pushHistory(wf);
      owc?.({ ...wf, nodes: nds.map(n => n.id === node.id ? { ...n, label } : n) });
      if (retypable && !canRetype) toast('Renamed — upgrade to Starter to have retyping redefine what the step does', { icon: '💡', duration: 5000 });
      return;
    }

    setRetypingId(node.id);
    try {
      const { data } = await api.post('/workflow/retype-node', {
        nodeType: node.type, actionType: node.actionType, triggerType: node.triggerType,
        conditionType: node.conditionType, promptType: node.promptType,
        label, agentTitle,
      });
      pushHistory(wf);
      owc?.({
        ...wf,
        nodes: nds.map(n => n.id === node.id ? {
          ...n, label,
          ...(data.actionType ? { actionType: data.actionType } : {}),
          config: { ...n.config, ...(data.config || {}) },
        } : n),
      });
      toast.success(data.actionType && data.actionType !== node.actionType ? `Now a ${data.actionType} step` : 'Updated');
    } catch (err) {
      // Retype failed — still keep the rename so the user's edit isn't lost.
      pushHistory(wf);
      owc?.({ ...wf, nodes: nds.map(n => n.id === node.id ? { ...n, label } : n) });
      toast.error(err.response?.data?.error || 'Renamed, but couldn\'t update the step\'s function');
    } finally {
      setRetypingId(null);
    }
  }, [agentTitle]);

  const startDescEdit = useCallback((node) => {
    if (ctxRef.current.connectingFrom) return;
    setSelectedId(node.id);
    setEditingLabelId(null);
    setEditingDescId(node.id);
  }, []);

  const handleDescChange = useCallback((id, value) => {
    const { workflow: wf, nodes: nds, onWorkflowChange: owc } = ctxRef.current;
    if (pendingBaseRef.current === null) pendingBaseRef.current = wf;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(flushPending, 500);
    owc?.({ ...wf, nodes: nds.map(n => n.id === id ? { ...n, config: { ...n.config, simpleDesc: value } } : n) });
  }, []);

  const handleDescBlur = useCallback(() => {
    flushPending();
    setEditingDescId(null);
  }, []);

  // Enter, typed straight into the node on the canvas, turns the plain
  // description into the actual AI instructions — the same action the old
  // side-panel "Generate AI instructions" button used to do.
  const handleDescCommit = useCallback(async (id, rawValue) => {
    const { workflow: wf, nodes: nds } = ctxRef.current;
    const desc = (rawValue ?? '').trim();
    const node = nds.find(n => n.id === id);
    if (!node) return;
    if (!desc) { toast.error('Type a description first'); return; }
    flushPending();
    setEditingDescId(null);
    setGeneratingId(id);
    try {
      const { data } = await api.post('/workflow/generate-prompt', { simpleDescription: desc, nodeLabel: node.label, agentTitle });
      if (data.prompt) {
        pushHistory(wf);
        ctxRef.current.onWorkflowChange?.({
          ...wf,
          nodes: nds.map(n => n.id === id ? { ...n, config: { ...n.config, simpleDesc: desc, script: data.prompt } } : n),
        });
        toast.success('Instructions updated');
      }
    } catch {
      toast.error('Generate failed');
    } finally {
      setGeneratingId(null);
    }
  }, [agentTitle]);

  const handleSvgMouseMove = useCallback((e) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (rect) {
      setMousePos({
        x: (e.clientX - rect.left - viewTx.x) / viewTx.s,
        y: (e.clientY - rect.top  - viewTx.y) / viewTx.s,
      });
    }
    if (panning && panStart.current) {
      // Read the ref synchronously, now, while we know it's non-null — the
      // updater below can run after React defers it, by which point a
      // mouseup may have already nulled panStart.current out from under it.
      const { ox, oy, mx, my } = panStart.current;
      const nextX = ox + e.clientX - mx;
      const nextY = oy + e.clientY - my;
      setViewTx(v => ({ ...v, x: nextX, y: nextY }));
      return;
    }
    if (!dragRef.current) return;
    const dx = (e.clientX - dragRef.current.startX) / viewTx.s;
    const dy = (e.clientY - dragRef.current.startY) / viewTx.s;
    commitDebounced({ ...workflow, nodes: nodes.map(n =>
      n.id === dragRef.current.nodeId ? { ...n, x: Math.max(0, dragRef.current.origX + dx), y: Math.max(0, dragRef.current.origY + dy) } : n
    )});
  }, [workflow, nodes, onWorkflowChange, panning, viewTx]);

  function handleMouseUp() {
    dragRef.current = null;
    if (panning) { setPanning(false); panStart.current = null; }
    if (connectingFrom) setConnectingFrom(null);
  }

  function handleWheel(e) {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const newS = Math.max(0.15, Math.min(4, viewTx.s * factor));
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - viewTx.x) / viewTx.s;
    const wy = (my - viewTx.y) / viewTx.s;
    setViewTx({ s: newS, x: mx - wx * newS, y: my - wy * newS });
  }

  function handleCanvasMouseDown(e) {
    if (connectingFrom) return;
    // Click-drag on empty canvas pans (Space is optional, not required — the
    // crash this used to cause is fixed at the actual source, in
    // handleSvgMouseMove, by not reading panStart.current inside a deferred
    // state updater).
    if (e.button === 1 || e.button === 0) {
      e.preventDefault();
      panStart.current = { ox: viewTx.x, oy: viewTx.y, mx: e.clientX, my: e.clientY };
      setPanning(true);
    }
  }

  // fitOnOpen: show the whole graph when it opens (zooming out only, never in).
  const fittedRef = useRef(false);
  // Safari draws the node cards (HTML inside the SVG) without the zoom, so it opens unzoomed there.
  useEffect(() => {
    if (!fitOnOpen || fittedRef.current || !nodes.length) return;
    fittedRef.current = true;
    if (/^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent)) return;
    setTimeout(() => {
      const svg = svgRef.current;
      const maxX = Math.max(...nodes.map(n => (n.x || 0))) + NODE_W + PAD * 3, maxY = Math.max(...nodes.map(n => (n.y || 0))) + NODE_H + PAD * 3;
      if (svg && maxX <= svg.clientWidth && maxY <= svg.clientHeight) return;   // it all fits: leave it at 100%
      fitView(1);
    }, 60);
  });

  function fitView(maxScale = 1.5) {
    if (!nodes.length) return;
    const svg = svgRef.current;
    if (!svg) return;
    const { clientWidth: cw, clientHeight: ch } = svg;
    const xs = nodes.map(n => n.x || 0);
    const ys = nodes.map(n => n.y || 0);
    const minX = Math.min(...xs) - PAD;
    const minY = Math.min(...ys) - PAD;
    const maxX = Math.max(...xs) + NODE_W + PAD * 3;
    const maxY = Math.max(...ys) + NODE_H + PAD * 3;
    const scale = Math.min(cw / (maxX - minX), ch / (maxY - minY), typeof maxScale === 'number' ? maxScale : 1.5) * 0.88;
    setViewTx({ s: scale, x: (cw - (maxX - minX) * scale) / 2 - minX * scale, y: (ch - (maxY - minY) * scale) / 2 - minY * scale });
  }

  // ── Edge condition click ───────────────────────────────────────────────────
  function handleEdgeClick(e, i, mx, my) {
    e.stopPropagation();
    if (connectingFrom) return;
    setEditingEdge({ idx: i, x: mx, y: my, label: edges[i]?.label || '' });
  }

  function confirmEdgeLabel() {
    if (!editingEdge) return;
    const newEdges = edges.map((e, i) => i === editingEdge.idx ? { ...e, label: editingEdge.label.trim() } : e);
    commitNow({ ...workflow, edges: newEdges });
    setEditingEdge(null);
  }

  function deleteEdge(idx) {
    commitNow({ ...workflow, edges: edges.filter((_, i) => i !== idx) });
  }

  // ── Node mutations ─────────────────────────────────────────────────────────
  function updateSelected(patch) {
    if (!selectedNode) return;
    commitDebounced({ ...workflow, nodes: nodes.map(n => n.id === selectedNode.id ? { ...n, ...patch } : n) });
  }
  function updateConfig(key, val) {
    updateSelected({ config: { ...(selectedNode?.config || {}), [key]: val } });
  }

  function addNode(type) {
    // Place new nodes in a cascading column layout with proper horizontal spacing.
    // Output port sits at x+230 (x+PAD+NODE_W); input port at x+40.
    // A 300px step gives a 110px edge-line gap between consecutive nodes.
    const existingXs = nodes.map(n => n.x || 0);
    const lastX = existingXs.length ? Math.max(...existingXs) : -250;
    const nextX = lastX + 300;
    const occupiedYsAtX = nodes.filter(n => Math.abs((n.x || 0) - nextX) < 50).map(n => n.y || 0);
    let nextY = 160;
    while (occupiedYsAtX.some(y => Math.abs(y - nextY) < 160)) nextY += 180;
    const n = {
      id: `node-${Date.now()}`, type,
      x: nextX, y: nextY,
      config: {},
      label: type === 'trigger' ? 'Trigger' : type === 'ai' ? 'AI Step' : type === 'loop' ? 'For Each' : type === 'condition' ? 'Decision' : 'Action',
      ...(type === 'trigger'   ? { triggerType: 'missed_call' } : {}),
      ...(type === 'ai'        ? {} : {}),
      ...(type === 'loop'      ? { config: { maxIterations: 20 } } : {}),
      ...(type === 'condition' ? { conditionType: 'ai_yesno' } : {}),
      ...(type === 'action'    ? { actionType: 'email' } : {}),
    };
    commitNow({ ...workflow, nodes: [...nodes, n] });
    setShowAddMenu(false);
    setSelectedId(n.id);
  }

  function deleteSelected() {
    if (!selectedNode) return;
    commitNow({ ...workflow, nodes: nodes.filter(n => n.id !== selectedId), edges: edges.filter(e => e.from !== selectedId && e.to !== selectedId) });
    setSelectedId(null);
  }

  // ── Target list upload (cold calling / cold email campaigns) ────────────────
  async function handleListUpload(file) {
    if (!file || !instanceId) return;
    setListUploading(true);
    setListBatch(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post(`/agents/my/${instanceId}/upload-list`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success(`${data.queued} contacts queued — running in the background`);
      setListBatch({ batchId: data.batchId, total: data.queued, processed: 0, succeeded: 0, failed: 0, done: false });
    } catch (err) {
      if (err.response?.status === 402) { toast.error('Add a payment method before running a campaign'); navigate('/billing'); }
      else toast.error(err.response?.data?.error || 'Upload failed');
    } finally {
      setListUploading(false);
    }
  }

  useEffect(() => {
    if (!listBatch || listBatch.done || !instanceId) return;
    const timer = setInterval(async () => {
      try {
        const { data } = await api.get(`/agents/my/${instanceId}/upload-list/${listBatch.batchId}`);
        setListBatch(prev => prev ? { ...prev, ...data } : prev);
        if (data.done) clearInterval(timer);
      } catch { clearInterval(timer); }
    }, 3000);
    return () => clearInterval(timer);
  }, [listBatch?.batchId, listBatch?.done, instanceId]);

  // ── AI auto-fill (Pro) ───────────────────────────────────────────────────────
  async function handleAutoFillNode() {
    if (!selectedNode) return;
    if (!isPro) { toast.error('Auto-fill with AI is a Pro feature'); navigate('/billing'); return; }
    setAutofillLoading(true);
    try {
      const { data } = await api.post('/workflow/autofill-node', {
        actionType: selectedNode.actionType,
        nodeLabel: selectedNode.label,
        agentTitle,
        config: selectedNode.config,
      });
      if (data.config && Object.keys(data.config).length) {
        updateSelected({ config: { ...selectedNode.config, ...data.config } });
        toast.success(
          selectedNode.actionType === 'sheets'
            ? (data.groundedInRealSheet ? 'Filled in from your actual spreadsheet' : 'Filled in with a generic guess — connect the sheet for a precise match')
            : 'Filled in with AI'
        );
      }
    } catch (err) {
      if (err.response?.status === 403) { toast.error('Auto-fill with AI is a Pro feature'); navigate('/billing'); }
      else toast.error(err.response?.data?.error || 'Auto-fill failed');
    } finally {
      setAutofillLoading(false);
    }
  }

  // ── MCP tool discovery ───────────────────────────────────────────────────────
  async function discoverMcpTools(serverUrl) {
    setMcpLoading(true); setMcpError('');
    try {
      const { data } = await api.get('/workflow/mcp/tools', { params: serverUrl ? { serverUrl } : {} });
      setMcpTools(data.tools || []);
      toast.success(`Found ${(data.tools || []).length} tool${(data.tools || []).length === 1 ? '' : 's'}`);
    } catch (err) {
      setMcpError(err.response?.data?.error || 'Could not reach that server');
    } finally {
      setMcpLoading(false);
    }
  }

  // ── Sub-agent list (for the "Call another agent" action) ───────────────────
  useEffect(() => {
    api.get('/agents/my').then(({ data }) => {
      setSubAgents((data.agents || []).filter(a => a.instanceId !== instanceId));
    }).catch(() => {});
  }, [instanceId]);

  // ── Save ──────────────────────────────────────────────────────────────────
  async function handleSave() {
    if (!instanceId) {
      // Building from scratch (Publish flow) — there's no agent instance to
      // PATCH yet, that only exists after the listing is actually published.
      // The caller decides what "save" means here (advancing to the next
      // step, where the workflow just built carries forward).
      if (onSaveWithoutInstance) return onSaveWithoutInstance(workflow);
      return toast.error('Open from My Agents to save');
    }
    setSaving(true);
    try {
      await api.patch(`/agents/my/${instanceId}/workflow`, { workflow });
      toast.success('Workflow saved');
      onSaved?.(workflow);
      return true;
    } catch { toast.error('Save failed'); return false; }
    finally { setSaving(false); }
  }

  // Lets a parent (AgentDetailPage's unsaved-changes guard) trigger a save
  // from outside — e.g. "Save & leave" in the tab-switch confirm dialog —
  // without duplicating the PATCH/toast logic that already lives here.
  useImperativeHandle(ref, () => ({ save: handleSave }), [instanceId, workflow, onSaved]);

  // Kept fresh via a ref (same pattern as wheelFnRef below) so the listener is
  // only ever attached once but never sees stale selectedNode/workflow state.
  function onKey(e) {
    const inField = ['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName);
    if (e.code === 'Space' && !inField) { e.preventDefault(); setSpaceHeld(true); }
    if (e.key === 'Escape') { setConnectingFrom(null); setEditingEdge(null); setShowAddMenu(false); setEditingLabelId(null); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNode && !inField) { e.preventDefault(); deleteSelected(); }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !inField && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && !inField && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  }
  const onKeyFnRef = useRef(null);
  onKeyFnRef.current = onKey;
  useEffect(() => {
    function onKeyUp(e) { if (e.code === 'Space') setSpaceHeld(false); }
    const handler = (e) => onKeyFnRef.current(e);
    window.addEventListener('keydown', handler);
    window.addEventListener('keyup', onKeyUp);
    return () => { window.removeEventListener('keydown', handler); window.removeEventListener('keyup', onKeyUp); };
  }, []);

  // Non-passive wheel listener so e.preventDefault() actually prevents page scroll
  const wheelFnRef = useRef(null);
  wheelFnRef.current = handleWheel;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handler = (e) => wheelFnRef.current(e);
    svg.addEventListener('wheel', handler, { passive: false });
    return () => svg.removeEventListener('wheel', handler);
  }, []);

  // Auto-layout on mount when stored coordinates are too compact to read (old workflows).
  // Detects compactness by checking if any edge spans less than 200px horizontally.
  useEffect(() => {
    if (!nodes.length || !onWorkflowChange) return;
    const nm = new Map(nodes.map(n => [n.id, n]));
    const compact = edges.some(e => {
      const f = nm.get(e.from), t = nm.get(e.to);
      return f && t && Math.abs((t.x || 0) - (f.x || 0)) < 200;
    }) || (nodes.length > 1 && edges.length === 0 && nodes.some(n => Math.abs((n.x || 0) - (nodes[0].x || 0)) < 200));
    if (compact) onWorkflowChange({ ...workflow, nodes: applyAutoLayout(nodes, edges) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Derived ────────────────────────────────────────────────────────────────
  const fromNode = connectingFrom ? nodes.find(n => n.id === connectingFrom) : null;
  const fromPort = fromNode ? outputPort(fromNode) : null;
  const outEdges = selectedNode ? edges.map((e, i) => ({ ...e, idx: i })).filter(e => e.from === selectedId) : [];

  // Integration for the selected action node
  const selInteg = selectedNode?.type === 'action' ? INTEGRATIONS[selectedNode.actionType || 'generic']
                 : selectedNode?.type === 'trigger' ? TRIGGER_INTEGRATION[selectedNode.triggerType]
                 : null;
  const selConnected = selInteg?.bindingKey ? !!bindings[selInteg.bindingKey] : true;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', height: '100%', background: BG_GRADIENT, overflow: 'hidden', position: 'relative', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      <NightSky />

      {/* ── Canvas ── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, position: 'relative', zIndex: 1 }}>

        {/* Toolbar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderBottom: `1px solid ${GT.glassLine}`, background: GT.glass, flexShrink: 0 }}>
          {connectingFrom ? (
            <span style={{ fontSize: 11, color: 'var(--n-ink-4)', fontWeight: 500 }}>
              Drag to a target node to connect &nbsp;·&nbsp;
              <span style={{ cursor: 'pointer', textDecoration: 'underline', color: 'var(--n-ink-5)' }} onClick={() => setConnectingFrom(null)}>Cancel</span>
            </span>
          ) : (
            <div style={{ position: 'relative' }}>
              <button onClick={() => setShowAddMenu(v => !v)}
                style={{ fontSize: 11, padding: '5px 12px', borderRadius: 7, background: GT.glass, border: `1px solid ${GT.glassLine}`, color: 'var(--n-on-surface)', cursor: 'pointer', fontFamily: 'inherit' }}>
                + Add node
              </button>
              {showAddMenu && (
                <div style={{ position: 'absolute', top: 34, left: 0, width: 148, borderRadius: 9, overflow: 'hidden', zIndex: 50, background: 'var(--n-panel)', border: `1px solid ${GT.glassLine}`, boxShadow: '0 12px 36px rgba(0,0,0,0.8)' }}>
                  {Object.entries(NODE_COLORS).map(([type, c]) => (
                    <button key={type} onClick={() => addNode(type)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 9, padding: '9px 12px', fontSize: 12, textAlign: 'left', color: c.text, background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                      onMouseOver={e => e.currentTarget.style.background = 'var(--n-raised-2)'} onMouseOut={e => e.currentTarget.style.background = 'none'}>
                      <div style={{ width: 7, height: 7, borderRadius: '50%', background: c.border, flexShrink: 0 }} />
                      {type === 'loop' ? '↻ Loop' : c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedNode && !connectingFrom && (
            <button onClick={deleteSelected}
              style={{ fontSize: 11, padding: '5px 11px', borderRadius: 7, background: 'none', border: `1px solid ${GT.glassLine}`, color: GT.sub, cursor: 'pointer', fontFamily: 'inherit' }}
              onMouseOver={e => { e.currentTarget.style.color = '#f06060'; e.currentTarget.style.borderColor = '#3a1010'; }}
              onMouseOut={e => { e.currentTarget.style.color = GT.sub; e.currentTarget.style.borderColor = GT.glassLine; }}>
              Delete node
            </button>
          )}

          {!connectingFrom && nodes.length > 1 && (
            <button onClick={() => commitNow({ ...workflow, nodes: applyAutoLayout(nodes, edges) })}
              style={{ fontSize: 11, padding: '5px 11px', borderRadius: 7, background: 'none', border: `1px solid ${GT.glassLine}`, color: GT.sub, cursor: 'pointer', fontFamily: 'inherit' }}
              onMouseOver={e => { e.currentTarget.style.color = 'var(--n-ink-3)'; e.currentTarget.style.borderColor = GT.glassLineHover; }}
              onMouseOut={e => { e.currentTarget.style.color = GT.sub; e.currentTarget.style.borderColor = GT.glassLine; }}>
              Re-layout
            </button>
          )}

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            {nodes.length > 0 && (() => {
              const base = nodes.reduce((s, n) => s + nodeRunCost(n), 0);
              const total = base * 1.25;
              return total > 0 ? (
                <span style={{ fontSize: 10, color: '#4cd97a' }}>${total.toFixed(4)}/run</span>
              ) : null;
            })()}
            <span style={{ fontSize: 10, color: GT.sub }}>{nodes.length} nodes · {edges.length} connections</span>
            {/* Zoom controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 3, border: `1px solid ${GT.glassLine}`, borderRadius: 7, overflow: 'hidden' }}>
              <button onClick={() => setViewTx(v => ({ ...v, s: Math.max(0.15, v.s / 1.2) }))}
                style={{ fontSize: 14, width: 24, height: 26, background: 'none', border: 'none', color: GT.sub, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}
                onMouseOver={e => e.currentTarget.style.color='#fff'} onMouseOut={e => e.currentTarget.style.color=GT.sub}>−</button>
              <span style={{ fontSize: 10, color: GT.sub, minWidth: 34, textAlign: 'center', userSelect: 'none' }}>{Math.round(viewTx.s * 100)}%</span>
              <button onClick={() => setViewTx(v => ({ ...v, s: Math.min(4, v.s * 1.2) }))}
                style={{ fontSize: 14, width: 24, height: 26, background: 'none', border: 'none', color: GT.sub, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}
                onMouseOver={e => e.currentTarget.style.color='#fff'} onMouseOut={e => e.currentTarget.style.color=GT.sub}>+</button>
            </div>
            <button onClick={fitView}
              style={{ fontSize: 11, padding: '5px 10px', borderRadius: 7, background: 'none', border: `1px solid ${GT.glassLine}`, color: GT.sub, cursor: 'pointer', fontFamily: 'inherit' }}
              onMouseOver={e => { e.currentTarget.style.color='var(--n-ink-3)'; e.currentTarget.style.borderColor=GT.glassLineHover; }}
              onMouseOut={e => { e.currentTarget.style.color=GT.sub; e.currentTarget.style.borderColor=GT.glassLine; }}>Fit</button>
            <button onClick={handleSave} disabled={saving}
              style={{ fontSize: 11, padding: '5px 18px', borderRadius: 7, background: saving ? 'var(--n-tint-8)' : 'var(--n-cta-bg)', color: saving ? GT.sub : 'var(--n-cta-fg)', border: 'none', fontWeight: 700, cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit', opacity: saving ? 0.5 : 1 }}>
              {saving ? 'Saving…' : saveLabel || (!instanceId && onSaveWithoutInstance ? 'Save & Continue →' : 'Save')}
            </button>
          </div>
        </div>

        {/* SVG Canvas */}
        <div style={{ flex: 1, position: 'relative', overflow: 'hidden' }}>
        <svg
          ref={svgRef}
          style={{ width: '100%', height: '100%', display: 'block', cursor: panning ? 'grabbing' : connectingFrom ? 'crosshair' : 'grab' }}
          onMouseMove={handleSvgMouseMove} onMouseUp={handleMouseUp} onMouseLeave={handleMouseUp}
          onMouseDown={handleCanvasMouseDown}
          onClick={() => { setShowAddMenu(false); setEditingEdge(null); }}
          onDragOver={e => e.preventDefault()}
          onDrop={handleCanvasDrop}
        >
          <defs>
            <pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="0"  cy="0"  r="1.2" fill="rgba(110,110,110,0.3)" />
              <circle cx="28" cy="0"  r="1.2" fill="rgba(110,110,110,0.3)" />
              <circle cx="0"  cy="28" r="1.2" fill="rgba(110,110,110,0.3)" />
              <circle cx="28" cy="28" r="1.2" fill="rgba(110,110,110,0.3)" />
            </pattern>
            <marker id="arr"    markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto"><path d="M0,0 L0,7 L7,3.5 z" fill="#2e2e2e"/></marker>
            <marker id="arr-hi" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto"><path d="M0,0 L0,7 L7,3.5 z" fill="#444"/></marker>
            <marker id="arr-co" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto"><path d="M0,0 L0,7 L7,3.5 z" fill="#666"/></marker>
          </defs>

          {/* Background — transparent so the page's night-sky gradient shows through */}
          <rect width="100%" height="100%" fill="transparent" />
          <g transform={`translate(${viewTx.x},${viewTx.y}) scale(${viewTx.s})`}>
          {/* Infinite dot grid inside transform so it pans/zooms with content */}
          <rect x="-5000" y="-5000" width="10000" height="10000" fill="url(#dots)" />

          {/* Edges */}
          {edges.map((edge, i) => {
            const from = nodes.find(n => n.id === edge.from);
            const to   = nodes.find(n => n.id === edge.to);
            if (!from || !to) return null;
            const op = outputPort(from);
            const ip = inputPort(to);
            const mx = (op.x + ip.x) / 2;
            const my = (op.y + ip.y) / 2;
            const hi = from.id === selectedId || to.id === selectedId;
            const lc = pillColor(edge.label);
            const lw = Math.max(36, (edge.label?.length || 0) * 7.5 + 18);
            const isEditingThis = editingEdge?.idx === i;

            return (
              <g key={i}>
                {/* Invisible wide click area */}
                <path d={`M${op.x},${op.y} C${mx},${op.y} ${mx},${ip.y} ${ip.x},${ip.y}`}
                  fill="none" stroke="transparent" strokeWidth={22} style={{ cursor: 'pointer' }}
                  onClick={e => handleEdgeClick(e, i, mx, my)} />
                {/* Visible edge */}
                <path d={`M${op.x},${op.y} C${mx},${op.y} ${mx},${ip.y} ${ip.x},${ip.y}`}
                  fill="none" stroke={hi ? '#4a4a4a' : '#282828'} strokeWidth={hi ? 2 : 1.5}
                  markerEnd={hi ? 'url(#arr-hi)' : 'url(#arr)'} style={{ pointerEvents: 'none' }} />
                {/* Condition label pill (only if has label and not currently editing) */}
                {edge.label && !isEditingThis && (
                  <g style={{ cursor: 'pointer' }} onClick={e => handleEdgeClick(e, i, mx, my)}>
                    <rect x={mx - lw/2} y={my - 10} width={lw} height={20} rx={10}
                      fill={lc.bg} stroke={lc.stroke} strokeWidth={1} />
                    <text x={mx} y={my + 4} fill={lc.fg} fontSize="9.5" fontWeight="700"
                      textAnchor="middle" fontFamily="system-ui, sans-serif">{edge.label}</text>
                  </g>
                )}
                {/* Inline condition editor on the edge */}
                {isEditingThis && (
                  <foreignObject x={mx - 80} y={my - 16} width={160} height={32} style={{ overflow: 'visible' }}>
                    <input
                      xmlns="http://www.w3.org/1999/xhtml"
                      autoFocus
                      value={editingEdge.label}
                      onChange={e => setEditingEdge(v => ({ ...v, label: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter') confirmEdgeLabel(); if (e.key === 'Escape') setEditingEdge(null); }}
                      onBlur={confirmEdgeLabel}
                      onClick={e => e.stopPropagation()}
                      placeholder="label this path (optional)"
                      style={{ width: '100%', fontSize: 10, padding: '5px 9px', borderRadius: 8, background: 'var(--n-raised)', border: '1px solid #2a2a2a', color: 'var(--n-on-surface)', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box', textAlign: 'center' }}
                    />
                  </foreignObject>
                )}
              </g>
            );
          })}

          {/* Rubber-band preview */}
          {connectingFrom && fromPort && (
            <path
              d={`M${fromPort.x},${fromPort.y} C${(fromPort.x+mousePos.x)/2},${fromPort.y} ${(fromPort.x+mousePos.x)/2},${mousePos.y} ${mousePos.x},${mousePos.y}`}
              fill="none" stroke="#444" strokeWidth={1.5} strokeDasharray="6 4"
              markerEnd="url(#arr-co)" />
          )}

          {/* Nodes */}
          {nodes.map(node => (
            <NodeBox key={node.id} node={node}
              selected={node.id === selectedId}
              connecting={!!connectingFrom}
              editingLabel={editingLabelId === node.id}
              onMouseDown={handleNodeMouseDown}
              onStartConnect={startConnect}
              onCompleteConnect={completeConnect}
              onLabelChange={handleLabelChange}
              onLabelBlur={handleLabelBlur}
              onStartLabelEdit={startLabelEdit}
              onLabelCommit={handleLabelCommit}
              labelBusy={retypingId === node.id}
              editingDesc={editingDescId === node.id}
              onStartDescEdit={startDescEdit}
              onDescChange={handleDescChange}
              onDescCommit={handleDescCommit}
              onDescBlur={handleDescBlur}
              descBusy={generatingId === node.id}
              onDelete={handleDeleteNode}
            />
          ))}

          </g>
        </svg>

        {nodes.length === 0 && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, pointerEvents: 'none' }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--n-on-surface-45)' }}>Start building your workflow</div>
            <div style={{ display: 'flex', gap: 8, pointerEvents: 'auto' }}>
              {Object.entries(NODE_COLORS).map(([type, c]) => (
                <button key={type} onClick={() => addNode(type)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 600, padding: '9px 16px',
                    borderRadius: 9, background: `${c.border}1A`, backdropFilter: 'blur(10px)',
                    border: `1px solid ${c.border}60`, color: c.text, cursor: 'pointer', fontFamily: 'inherit',
                    transition: 'background 0.15s, border-color 0.15s',
                  }}
                  onMouseOver={e => { e.currentTarget.style.background = `${c.border}30`; e.currentTarget.style.borderColor = c.border; }}
                  onMouseOut={e => { e.currentTarget.style.background = `${c.border}1A`; e.currentTarget.style.borderColor = `${c.border}60`; }}>
                  <div style={{ width: 7, height: 7, borderRadius: '50%', background: c.border, flexShrink: 0 }} />
                  {type === 'loop' ? '↻ Loop' : `+ ${c.label}`}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 10, color: 'var(--n-on-surface-30)' }}>Hold Space + drag to pan · Scroll to zoom</div>
          </div>
        )}
        </div>
      </div>

      {/* ── Properties panel ── */}
      {selectedNode && (
        <div style={{ width: 300, flexShrink: 0, borderLeft: `1px solid ${GT.glassLine}`, background: GT.glass, overflowY: 'auto', display: 'flex', flexDirection: 'column', position: 'relative', zIndex: 1 }}>

          {/* Panel header */}
          <div style={{ padding: '12px 14px 10px', borderBottom: `1px solid ${GT.glassLine}`, flexShrink: 0 }}>
            {/* Type buttons */}
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 10 }}>
              {Object.entries(NODE_COLORS).map(([t, c]) => (
                <button key={t} onClick={() => updateSelected({ type: t })}
                  style={{ fontSize: 9, padding: '3px 7px', borderRadius: 4, border: `1px solid ${selectedNode.type === t ? c.border : GT.glassLine}`, background: selectedNode.type === t ? c.border + '18' : 'transparent', color: selectedNode.type === t ? c.text : GT.sub, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700 }}>
                  {t === 'loop' ? '↻ Loop' : c.label}
                </button>
              ))}
              <button onClick={() => setSelectedId(null)}
                style={{ marginLeft: 'auto', background: 'none', border: 'none', color: GT.sub, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 2px', flexShrink: 0 }}
                onMouseOver={e => e.currentTarget.style.color = '#fff'} onMouseOut={e => e.currentTarget.style.color = GT.sub}>
                ×
              </button>
            </div>
            {/* Editable node title — click to activate inline edit on canvas */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                value={selectedNode.label}
                onChange={e => updateSelected({ label: e.target.value })}
                style={{ flex: 1, fontSize: 14, fontWeight: 700, color: 'var(--n-on-surface)', background: 'none', border: 'none', outline: 'none', padding: 0, fontFamily: 'inherit' }}
                placeholder="Node name…"
              />
              <button title="Edit label on canvas"
                onClick={() => setEditingLabelId(editingLabelId === selectedNode.id ? null : selectedNode.id)}
                style={{ background: 'none', border: 'none', color: GT.sub, cursor: 'pointer', fontSize: 11, padding: 0, flexShrink: 0 }}>
                ✎
              </button>
              <button title="Delete this node (Cmd/Ctrl+Z to undo)"
                onClick={() => { deleteSelected(); toast('Node deleted — Cmd/Ctrl+Z to undo', { icon: '🗑️' }); }}
                style={{ background: 'none', border: 'none', color: GT.sub, cursor: 'pointer', padding: 0, flexShrink: 0, display: 'flex' }}
                onMouseOver={e => e.currentTarget.style.color = '#f06060'} onMouseOut={e => e.currentTarget.style.color = GT.sub}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
              </button>
            </div>
          </div>

          {/* ─ WHAT THIS STEP DOES (plain English, the default path) ─
              Deliberately named "What this step does" rather than "AI
              instructions": AI nodes already have a field by that name, and
              this one exists on every node type, including ones with no AI in
              them at all. */}
          <div style={{ padding: '13px 14px 14px', borderBottom: `1px solid ${GT.glassLine}` }}>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: GT.sub, marginBottom: 7 }}>
              What this step does
            </div>
            <div style={{ position: 'relative' }}>
            <MentionTextarea
              key={selectedNode.id + '-intent'}
              value={selectedNode.config?.intent || ''}
              onChange={e => updateConfig('intent', e.target.value)}
              onSubmit={text => commitIntent(selectedNode, text)}
              mentions={knowledgeFiles.map(f => ({ id: f.id, label: f.name }))}
              placeholder={
                selectedNode.type === 'trigger' ? 'when a cart is abandoned' :
                selectedNode.type === 'condition' ? 'if they replied and sounded interested' :
                selectedNode.type === 'loop' ? 'for every row in the uploaded list' :
                selectedNode.type === 'ai' ? 'write a recovery email using /outreach-script' :
                'send them the email we just wrote'
              }
              rows={4}
              style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6, paddingRight: 40 }}
            />
            <button
              onClick={() => commitIntent(selectedNode, selectedNode.config?.intent)}
              disabled={intentBusy || !(selectedNode.config?.intent || '').trim()}
              title="Configure this step from your description (or press Enter)"
              style={{
                position: 'absolute', right: 8, bottom: 8,
                width: 26, height: 26, borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                border: '1px solid rgba(91,138,255,0.45)',
                background: intentBusy ? 'rgba(91,138,255,0.1)' : '#2f4fa8',
                color: '#dce7ff', cursor: intentBusy || !(selectedNode.config?.intent || '').trim() ? 'default' : 'pointer',
                opacity: !(selectedNode.config?.intent || '').trim() ? 0.35 : 1, padding: 0,
              }}>
              {intentBusy ? (
                <span style={{ width: 11, height: 11, border: '1.6px solid rgba(220,231,255,0.3)', borderTopColor: '#dce7ff', borderRadius: '50%', display: 'block', animation: 'nodeSpin 0.7s linear infinite' }} />
              ) : (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12h13M12 5l7 7-7 7" />
                </svg>
              )}
            </button>
            </div>
            <style>{`@keyframes nodeSpin { to { transform: rotate(360deg) } }`}</style>
            <div style={{ fontSize: 10, color: GT.sub, marginTop: 7, lineHeight: 1.5 }}>
              {intentBusy
                ? 'Reading that…'
                : <>Write it how you’d say it out loud, then press Enter. Type <b style={{ color: '#999' }}>/</b> to reference a knowledge file.</>}
            </div>
          </div>

          {/* ─ ADVANCED ─ every typed field lives in here now ─ */}
          <button
            onClick={() => setAdvancedOpen(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 7, width: '100%', padding: '11px 14px', background: 'none',
              border: 'none', borderBottom: `1px solid ${GT.glassLine}`, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={GT.sub} strokeWidth="2.5" strokeLinecap="round"
              style={{ transition: 'transform 0.18s', transform: advancedOpen ? 'rotate(90deg)' : 'none', flexShrink: 0 }}>
              <path d="M9 18l6-6-6-6" />
            </svg>
            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: GT.sub }}>Advanced</span>
            <span style={{ fontSize: 10, color: '#3a3a3a', marginLeft: 'auto' }}>
              {advancedOpen ? 'hide' : 'recipients, timing, exact fields'}
            </span>
          </button>

          {/* ─ TRIGGER ─ */}
          {advancedOpen && selectedNode.type === 'trigger' && (() => {
            const tt = selectedNode.triggerType || 'missed_call';
            const codeStyle = { color: 'var(--n-ink-5)', fontFamily: 'monospace', fontSize: 9 };
            const VarBox = ({ vars }) => (
              <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.8, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e', marginTop: 6 }}>
                Variables: {vars.map(v => <code key={v} style={codeStyle}>{`{{${v}}}`} </code>)}
              </div>
            );
            return (
              <div style={{ padding: 14 }}>
                <F label="What starts this workflow">
                  <select value={tt} onChange={e => updateSelected({ triggerType: e.target.value, config: {} })} style={S.sel}>
                    <optgroup label="Manual">
                      <option value="manual">Run button only — no automatic trigger</option>
                    </optgroup>
                    <optgroup label="This app">
                      <option value="app_data">When the app’s data changes</option>
                      <option value="app_upload">When a file is uploaded</option>
                      <option value="app_schedule">On a custom schedule</option>
                    </optgroup>
                    <optgroup label="Calls & Messages (Twilio)">
                      <option value="missed_call">Inbound / missed call</option>
                      <option value="inbound_voice">Live voice call</option>
                      <option value="inbound_message">SMS / chat message</option>
                    </optgroup>
                    <optgroup label="Email">
                      <option value="email_received">Email received (Gmail)</option>
                    </optgroup>
                    <optgroup label="Web">
                      <option value="webhook">Webhook / API call</option>
                      <option value="input_conditions">Input conditions</option>
                    </optgroup>
                    <optgroup label="Campaigns">
                      <option value="list_upload">Upload a target list (CSV)</option>
                    </optgroup>
                    <optgroup label="Scheduled">
                      <option value="cron_hourly">Every hour</option>
                      <option value="cron_daily">Daily at a set time</option>
                      <option value="cron_daily_check">Daily check (fixed 9am)</option>
                      <option value="cron_daily_schedule">Daily (fixed 10am)</option>
                      <option value="cron_weekly">Weekly on set days</option>
                      <option value="cron_midweek">Midweek (fixed Wed 8am)</option>
                      <option value="cron_monthly">Monthly (fixed 1st, 9am)</option>
                    </optgroup>
                    <optgroup label="E-Commerce (Shopify)">
                      <option value="shopify_cart_abandoned">Cart abandoned</option>
                      <option value="shopify_order_delivered">Order delivered</option>
                    </optgroup>
                    <optgroup label="Google Sheets">
                      <option value="sheets_row_added">New row added</option>
                    </optgroup>
                    <optgroup label="Payments (Stripe)">
                      <option value="stripe_payment">Payment received</option>
                    </optgroup>
                    <optgroup label="CRM (HubSpot)">
                      <option value="hubspot_deal_changed">Deal stage changed</option>
                      <option value="new_contact_added">New contact created</option>
                    </optgroup>
                  </select>
                </F>

                {/* Integration banner */}
                {selInteg && (selConnected ? <ConnectedBadge integ={selInteg} /> : <ConnectBanner integ={selInteg} navigate={navigate} instanceId={instanceId} agentTitle={agentTitle} />)}

                {/* ── Manual (run button only) ── */}
                {tt === 'manual' && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.8, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e', marginTop: 6 }}>
                    No automatic trigger — this agent only runs when you press Run from its detail page or the dashboard.
                  </div>
                )}

                {/* ── Twilio call/message triggers ── */}
                {(tt === 'missed_call' || tt === 'inbound_voice' || tt === 'inbound_message') && (
                  <>
                    <F label="Twilio phone number" hint="The number to listen on. Leave blank to use your default number.">
                      <input value={selectedNode.config?.phoneNumber || ''} onChange={e => updateConfig('phoneNumber', e.target.value)} placeholder="+15551234567" style={S.inp} />
                    </F>
                    {tt === 'inbound_message' && (
                      <F label="Keyword filter" hint="Only trigger if the message contains this keyword (case-insensitive). Leave blank for all messages.">
                        <input value={selectedNode.config?.keyword || ''} onChange={e => updateConfig('keyword', e.target.value)} placeholder="e.g. HELP, BOOK, INFO (leave blank = all)" style={S.inp} />
                      </F>
                    )}
                    <VarBox vars={['callerNumber', 'callerName', 'text']} />
                  </>
                )}

                {/* ── Email trigger ── */}
                {tt === 'email_received' && (
                  <>
                    <F label="From (filter)" hint="Only trigger for emails from these senders. Add multiple separated by commas.">
                      <input value={selectedNode.config?.fromFilter || ''} onChange={e => updateConfig('fromFilter', e.target.value)} placeholder="boss@company.com, invoices@stripe.com" style={S.inp} />
                    </F>
                    <F label="Subject contains" hint="Only trigger if the subject contains this text (case-insensitive). Leave blank for all.">
                      <input value={selectedNode.config?.subjectFilter || ''} onChange={e => updateConfig('subjectFilter', e.target.value)} placeholder="Invoice, Order #, Urgent" style={S.inp} />
                    </F>
                    <F label="Gmail label" hint="Only process emails in this label. Use INBOX for all incoming mail.">
                      <input value={selectedNode.config?.gmailLabel || ''} onChange={e => updateConfig('gmailLabel', e.target.value)} placeholder="INBOX" style={S.inp} />
                    </F>
                    <F label="Watch up to N emails per run" hint="Max emails to process per check (1–25).">
                      <input type="number" min="1" max="25" value={selectedNode.config?.maxEmails ?? 5} onChange={e => updateConfig('maxEmails', parseInt(e.target.value))} style={{ ...S.inp, width: 70 }} />
                    </F>
                    <VarBox vars={['from', 'fromName', 'subject', 'body', 'receivedAt', 'attachmentCount']} />
                  </>
                )}

                {/* ── App triggers (Noctus 2 apps): set from the agent's brief ── */}
                {tt === 'app_data' && (
                  <div style={{ fontSize: 10, color: 'var(--n-ink-6)', lineHeight: 1.7, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e', marginTop: 6 }}>
                    Runs the moment a row meets this condition: <b style={{ color: 'var(--n-ink-2)' }}>{selectedNode.label}</b>. Each row fires once until it stops matching. Change the condition in the agent&rsquo;s brief or its Advanced settings.
                  </div>
                )}
                {tt === 'app_upload' && (
                  <div style={{ fontSize: 10, color: 'var(--n-ink-6)', lineHeight: 1.7, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e', marginTop: 6 }}>
                    Runs on every new file{selectedNode.config?.uploads?.length ? ` in ${selectedNode.config.uploads.join(', ')}` : ''}, with the file&rsquo;s text.
                  </div>
                )}
                {tt === 'app_schedule' && (
                  <F label="Schedule (cron)" hint="Five fields: minute hour day-of-month month day-of-week. e.g. 0 9 1-7 * 1 = first Monday at 9am.">
                    <input value={selectedNode.config?.cron || ''} onChange={e => updateConfig('cron', e.target.value)} placeholder="0 9 * * 1" style={S.inp} />
                  </F>
                )}
                {/^cron_/.test(tt) && selectedNode.config?.cron && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, marginBottom: 6 }}>Runs in the app&rsquo;s timezone{selectedNode.config?.timezone ? ` (${selectedNode.config.timezone})` : ''}. Saving updates the agent&rsquo;s schedule.</div>
                )}

                {/* ── Hourly cron ── */}
                {tt === 'cron_hourly' && (
                  <>
                    <F label="Run at minute" hint="Which minute past each hour to trigger.">
                      <select value={selectedNode.config?.minute ?? 0} onChange={e => updateConfig('minute', parseInt(e.target.value))} style={S.sel}>
                        <option value={0}>:00 — top of the hour</option>
                        <option value={15}>:15 — quarter past</option>
                        <option value={30}>:30 — half past</option>
                        <option value={45}>:45 — quarter to</option>
                      </select>
                    </F>
                    <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>This workflow runs every hour at the chosen minute, 24/7.</div>
                  </>
                )}

                {/* ── Daily cron ── */}
                {tt === 'cron_daily' && (
                  <>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <F label="Hour (0–23)">
                        <input type="number" min="0" max="23" value={selectedNode.config?.hour ?? 9} onChange={e => updateConfig('hour', parseInt(e.target.value))} style={{ ...S.inp, width: 64 }} />
                      </F>
                      <F label="Minute">
                        <select value={selectedNode.config?.minute ?? 0} onChange={e => updateConfig('minute', parseInt(e.target.value))} style={{ ...S.sel, width: 72 }}>
                          <option value={0}>:00</option><option value={15}>:15</option><option value={30}>:30</option><option value={45}>:45</option>
                        </select>
                      </F>
                    </div>
                    <F label="Which days">
                      <select value={selectedNode.config?.days || 'every'} onChange={e => updateConfig('days', e.target.value)} style={S.sel}>
                        <option value="every">Every day</option>
                        <option value="weekdays">Weekdays only (Mon–Fri)</option>
                        <option value="weekends">Weekends only (Sat–Sun)</option>
                      </select>
                    </F>
                    <F label="Timezone">
                      <select value={selectedNode.config?.timezone || 'America/New_York'} onChange={e => updateConfig('timezone', e.target.value)} style={S.sel}>
                        {TIMEZONES.map(tz => <option key={tz.value} value={tz.value}>{tz.label}</option>)}
                      </select>
                    </F>
                  </>
                )}

                {/* ── Weekly cron ── */}
                {tt === 'cron_weekly' && (
                  <>
                    <F label="Day(s) of week" hint="Select one or more days.">
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d, i) => {
                          const days = selectedNode.config?.weekDays || [1];
                          const active = days.includes(i + 1);
                          return (
                            <button key={d} onClick={() => {
                              const next = active ? days.filter(x => x !== i + 1) : [...days, i + 1];
                              updateConfig('weekDays', next.length ? next.sort() : [i + 1]);
                            }} style={{ fontSize: 10, padding: '5px 9px', borderRadius: 5, border: `1px solid ${active ? '#4cd97a50' : 'var(--n-border)'}`, background: active ? '#061408' : 'transparent', color: active ? '#4cd97a' : 'var(--n-ink-7)', cursor: 'pointer', fontFamily: 'inherit', fontWeight: active ? 700 : 400 }}>{d}</button>
                          );
                        })}
                      </div>
                    </F>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <F label="Hour (0–23)">
                        <input type="number" min="0" max="23" value={selectedNode.config?.hour ?? 9} onChange={e => updateConfig('hour', parseInt(e.target.value))} style={{ ...S.inp, width: 64 }} />
                      </F>
                      <F label="Minute">
                        <select value={selectedNode.config?.minute ?? 0} onChange={e => updateConfig('minute', parseInt(e.target.value))} style={{ ...S.sel, width: 72 }}>
                          <option value={0}>:00</option><option value={15}>:15</option><option value={30}>:30</option><option value={45}>:45</option>
                        </select>
                      </F>
                    </div>
                    <F label="Timezone">
                      <select value={selectedNode.config?.timezone || 'America/New_York'} onChange={e => updateConfig('timezone', e.target.value)} style={S.sel}>
                        {TIMEZONES.map(tz => <option key={tz.value} value={tz.value}>{tz.label}</option>)}
                      </select>
                    </F>
                  </>
                )}

                {/* ── Fixed-schedule crons (server-side timing, not per-agent configurable) ── */}
                {tt === 'cron_daily_check' && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e' }}>
                    Runs every day at a fixed 9:00 AM server time, alongside every other agent using this trigger. Not individually configurable.
                  </div>
                )}
                {tt === 'cron_daily_schedule' && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e' }}>
                    Runs every day at a fixed 10:00 AM server time, alongside every other agent using this trigger. Not individually configurable.
                  </div>
                )}
                {tt === 'cron_midweek' && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e' }}>
                    Runs every Wednesday at a fixed 8:00 AM server time. Not individually configurable.
                  </div>
                )}
                {tt === 'cron_monthly' && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e' }}>
                    Runs on the 1st of every month at a fixed 9:00 AM server time. Not individually configurable.
                  </div>
                )}

                {/* ── Shopify cart abandoned ── */}
                {tt === 'shopify_cart_abandoned' && (
                  <>
                    <F label="Hours after abandonment" hint="How long to wait before triggering the workflow.">
                      <select value={selectedNode.config?.hoursAfter ?? 1} onChange={e => updateConfig('hoursAfter', parseInt(e.target.value))} style={S.sel}>
                        <option value={1}>1 hour</option><option value={2}>2 hours</option><option value={4}>4 hours</option>
                        <option value={8}>8 hours</option><option value={24}>24 hours</option><option value={48}>48 hours</option>
                      </select>
                    </F>
                    <F label="Min cart value ($)" hint="Only trigger if cart total is at least this amount. Set 0 for any value.">
                      <input type="number" min="0" step="1" value={selectedNode.config?.minCartValue ?? 0} onChange={e => updateConfig('minCartValue', parseFloat(e.target.value))} style={{ ...S.inp, width: 90 }} />
                    </F>
                    <VarBox vars={['customerEmail', 'customerName', 'cartValue', 'cartItems', 'checkoutUrl']} />
                  </>
                )}

                {/* ── Shopify order delivered ── */}
                {tt === 'shopify_order_delivered' && (
                  <>
                    <F label="Min order value ($)" hint="Only trigger for orders at or above this amount. Set 0 for any.">
                      <input type="number" min="0" step="1" value={selectedNode.config?.minOrderValue ?? 0} onChange={e => updateConfig('minOrderValue', parseFloat(e.target.value))} style={{ ...S.inp, width: 90 }} />
                    </F>
                    <F label="Product tag filter" hint="Only trigger if the order contains a product with this tag. Leave blank for all orders.">
                      <input value={selectedNode.config?.productTag || ''} onChange={e => updateConfig('productTag', e.target.value)} placeholder="premium, subscription, vip" style={S.inp} />
                    </F>
                    <VarBox vars={['customerEmail', 'customerName', 'orderTotal', 'orderItems', 'trackingNumber', 'deliveredAt']} />
                  </>
                )}

                {/* ── Webhook ── */}
                {tt === 'webhook' && (
                  <>
                    <F label="Your webhook URL" hint="POST to this URL to trigger the workflow. Accepts JSON or form data.">
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input readOnly value={instanceId ? `[your-api-url]/webhooks/${instanceId}` : 'Save agent first to get URL'} style={{ ...S.inp, flex: 1, color: 'var(--n-ink-6)', fontSize: 10 }} />
                        {instanceId && <button onClick={() => { navigator.clipboard.writeText(`/webhooks/${instanceId}`); toast.success('Copied!'); }}
                          style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid #1a1a1a', background: 'var(--n-card2)', color: 'var(--n-ink-5)', cursor: 'pointer', fontSize: 10, fontFamily: 'inherit', flexShrink: 0 }}>Copy</button>}
                      </div>
                    </F>
                    <F label="Expected fields (for docs)" hint="List what your webhook will send — becomes available as template variables.">
                      <input value={selectedNode.config?.expectedFields || ''} onChange={e => updateConfig('expectedFields', e.target.value)} placeholder="name, email, message, source" style={S.inp} />
                    </F>
                    <F label="Secret key (optional)" hint="If set, Noctus validates the X-Noctus-Signature header.">
                      <input value={selectedNode.config?.webhookSecret || ''} onChange={e => updateConfig('webhookSecret', e.target.value)} placeholder="my-secret-key-123" style={S.inp} />
                    </F>
                    <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>POST body fields are automatically available as variables in downstream nodes.</div>
                  </>
                )}

                {/* ── Form submit ── */}
                {tt === 'form_submit' && (
                  <>
                    <F label="Form endpoint URL" hint="Point your HTML form's action attribute to this URL.">
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input readOnly value={instanceId ? `[your-api-url]/forms/${instanceId}` : 'Save agent first to get URL'} style={{ ...S.inp, flex: 1, color: 'var(--n-ink-6)', fontSize: 10 }} />
                        {instanceId && <button onClick={() => { navigator.clipboard.writeText(`/forms/${instanceId}`); toast.success('Copied!'); }}
                          style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid #1a1a1a', background: 'var(--n-card2)', color: 'var(--n-ink-5)', cursor: 'pointer', fontSize: 10, fontFamily: 'inherit', flexShrink: 0 }}>Copy</button>}
                      </div>
                    </F>
                    <F label="Form fields" hint="Comma-separated field names that your form submits.">
                      <input value={selectedNode.config?.formFields || ''} onChange={e => updateConfig('formFields', e.target.value)} placeholder="name, email, phone, message" style={S.inp} />
                    </F>
                    <F label="Redirect after submit" hint="Where to send the user after successful form submission.">
                      <input value={selectedNode.config?.redirectUrl || ''} onChange={e => updateConfig('redirectUrl', e.target.value)} placeholder="https://yoursite.com/thank-you" style={S.inp} />
                    </F>
                    <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Form fields become template variables in downstream nodes.</div>
                  </>
                )}

                {/* ── Input conditions (manual-run form) ── */}
                {tt === 'input_conditions' && (
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5, marginBottom: 4 }}>
                    No external system triggers this — someone runs it by hand from the Overview tab, filling in the fields you define below first.
                  </div>
                )}

                {/* ── Target list upload (cold calling / cold email campaigns) ── */}
                {tt === 'list_upload' && (
                  <>
                    {!instanceId ? (
                      <div style={{ fontSize: 10, color: 'var(--n-ink-6)', padding: '7px 9px', background: 'var(--n-raised)', border: '1px solid #1e1e1e', borderRadius: 7 }}>
                        Save this agent first, then come back here to upload your list.
                      </div>
                    ) : (
                      <F label="Target list (CSV or Excel)" hint="First row must be column headers — name, email, phone, company, whatever you reference as {{variables}} downstream. .csv or .xlsx both work. Max 250 contacts per upload.">
                        <label style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                          padding: '14px', borderRadius: 8, border: '1.5px dashed #2e2e2e', cursor: listUploading ? 'default' : 'pointer',
                          color: listUploading ? 'var(--n-ink-7)' : 'var(--n-ink-4)', fontSize: 11, fontWeight: 600, background: 'var(--n-raised)',
                        }}>
                          {listUploading ? (
                            <div style={{ width: 12, height: 12, border: '1.5px solid #333', borderTopColor: 'var(--n-ink-4)', borderRadius: '50%', animation: 'spin .7s linear infinite' }} />
                          ) : (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                          )}
                          {listUploading ? 'Uploading…' : 'Choose a .csv or .xlsx file'}
                          <input type="file" accept=".csv,.txt,.xlsx,.xls" disabled={listUploading} onChange={e => { const f = e.target.files?.[0]; if (f) handleListUpload(f); e.target.value = ''; }} style={{ display: 'none' }} />
                        </label>
                      </F>
                    )}

                    {listBatch && (
                      <div style={{ padding: '9px 10px', background: 'var(--n-raised)', border: '1px solid #1e1e1e', borderRadius: 8, marginTop: 4 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--n-ink-4)', marginBottom: 6 }}>
                          <span>{listBatch.done ? 'Campaign complete' : 'Running…'}</span>
                          <span>{listBatch.processed} / {listBatch.total}</span>
                        </div>
                        <div style={{ height: 4, borderRadius: 3, background: 'var(--n-card)', overflow: 'hidden', marginBottom: listBatch.done ? 6 : 0 }}>
                          <div style={{ height: '100%', width: `${listBatch.total ? (listBatch.processed / listBatch.total) * 100 : 0}%`, background: listBatch.done ? '#4cd97a' : '#5B8AFF', transition: 'width 0.4s ease' }} />
                        </div>
                        {listBatch.done && (
                          <div style={{ fontSize: 9, color: 'var(--n-ink-5)' }}>{listBatch.succeeded} succeeded, {listBatch.failed} failed</div>
                        )}
                      </div>
                    )}

                    <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5, marginTop: 8 }}>
                      Runs this workflow once per row, staggered a few seconds apart so it reads as real outreach — not a spam burst. Every column becomes a <code style={{ fontFamily: 'monospace' }}>{'{{variable}}'}</code> downstream (e.g. a "phone" column becomes <code style={{ fontFamily: 'monospace' }}>{'{{phone}}'}</code>).
                    </div>
                  </>
                )}

                {/* ── Google Sheets row added ── */}
                {tt === 'sheets_row_added' && (
                  <>
                    <F label="Spreadsheet URL" hint="Paste the full Google Sheets URL.">
                      <input value={selectedNode.config?.sheetUrl || ''} onChange={e => updateConfig('sheetUrl', e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." style={S.inp} />
                    </F>
                    <F label="Sheet tab" hint="The name of the tab to watch for new rows.">
                      <input value={selectedNode.config?.sheetTab || ''} onChange={e => updateConfig('sheetTab', e.target.value)} placeholder="Sheet1" style={S.inp} />
                    </F>
                    <SheetColumnHelper sheetUrl={selectedNode.config?.sheetUrl} sheetTab={selectedNode.config?.sheetTab} />
                    <F label="Column filter (optional)" hint="Only trigger if this column has a value. Leave blank to fire on any new row.">
                      <input value={selectedNode.config?.filterColumn || ''} onChange={e => updateConfig('filterColumn', e.target.value)} placeholder="Status, Email, Name…" style={S.inp} />
                    </F>
                    <VarBox vars={['rowData', 'rowIndex', 'sheetName', 'addedAt']} />
                  </>
                )}

                {/* ── Stripe payment ── */}
                {tt === 'stripe_payment' && (
                  <>
                    <F label="Minimum amount ($)" hint="Only trigger for payments at or above this amount. Set 0 for any payment.">
                      <input type="number" min="0" step="0.01" value={selectedNode.config?.minAmount ?? 0} onChange={e => updateConfig('minAmount', parseFloat(e.target.value))} style={{ ...S.inp, width: 100 }} />
                    </F>
                    <F label="Payment type">
                      <select value={selectedNode.config?.paymentType || 'any'} onChange={e => updateConfig('paymentType', e.target.value)} style={S.sel}>
                        <option value="any">Any payment</option>
                        <option value="one_time">One-time charge only</option>
                        <option value="subscription">Subscription renewal only</option>
                        <option value="first">First payment / new customer</option>
                      </select>
                    </F>
                    <F label="Product / price filter (optional)" hint="Only trigger for a specific Stripe Price ID. Leave blank for all products.">
                      <input value={selectedNode.config?.priceId || ''} onChange={e => updateConfig('priceId', e.target.value)} placeholder="price_1A2B3C4D5E…" style={S.inp} />
                    </F>
                    <VarBox vars={['amount', 'currency', 'customerEmail', 'customerName', 'productName', 'invoiceId']} />
                  </>
                )}

                {/* ── HubSpot deal changed ── */}
                {tt === 'hubspot_deal_changed' && (
                  <>
                    <F label="Trigger when deal moves to" hint="Leave blank to trigger on any stage change.">
                      <input value={selectedNode.config?.toDealStage || ''} onChange={e => updateConfig('toDealStage', e.target.value)} placeholder="Closed Won, Proposal Sent…" style={S.inp} />
                    </F>
                    <F label="Pipeline (optional)" hint="Limit to a specific HubSpot pipeline name.">
                      <input value={selectedNode.config?.pipeline || ''} onChange={e => updateConfig('pipeline', e.target.value)} placeholder="Sales Pipeline" style={S.inp} />
                    </F>
                    <F label="Min deal value ($)" hint="Only trigger for deals at or above this amount.">
                      <input type="number" min="0" value={selectedNode.config?.minDealValue ?? 0} onChange={e => updateConfig('minDealValue', parseFloat(e.target.value))} style={{ ...S.inp, width: 100 }} />
                    </F>
                    <VarBox vars={['dealName', 'dealStage', 'dealValue', 'contactEmail', 'contactName', 'ownerId']} />
                  </>
                )}

                {/* ── New contact added ── */}
                {tt === 'new_contact_added' && (
                  <>
                    <F label="Source filter (optional)" hint="Only trigger for contacts from a specific source.">
                      <select value={selectedNode.config?.contactSource || 'any'} onChange={e => updateConfig('contactSource', e.target.value)} style={S.sel}>
                        <option value="any">Any source</option>
                        <option value="form">Web form</option>
                        <option value="email">Email capture</option>
                        <option value="import">CSV import</option>
                        <option value="manual">Manual entry</option>
                        <option value="api">API / webhook</option>
                      </select>
                    </F>
                    <F label="Tag filter (optional)" hint="Only trigger if the new contact has this tag.">
                      <input value={selectedNode.config?.requiredTag || ''} onChange={e => updateConfig('requiredTag', e.target.value)} placeholder="lead, enterprise, vip…" style={S.inp} />
                    </F>
                    <VarBox vars={['contactEmail', 'contactName', 'contactPhone', 'company', 'source', 'createdAt']} />
                  </>
                )}

                {/* ── Manual input fields — the real path in is picking "Input conditions"
                     above; the `schema.length > 0` half keeps this editable for older
                     agents that got their fields while this lived under a different
                     trigger type (usually webhook), instead of silently hiding them. ── */}
                {(() => {
                  const schema = selectedNode.config?.inputSchema || [];
                  if (tt !== 'input_conditions' && schema.length === 0) return null;
                  const slugify = s => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
                  const updateField = (i, patch) => updateConfig('inputSchema', schema.map((f, idx) => idx === i ? { ...f, ...patch } : f));
                  const removeField = i => updateConfig('inputSchema', schema.filter((_, idx) => idx !== i));
                  const addField = () => updateConfig('inputSchema', [...schema, { key: `field${schema.length + 1}`, label: '', type: 'text', required: false, placeholder: '' }]);
                  return (
                    <div style={{ marginTop: 4, paddingTop: 14, borderTop: '1px solid #1c1c1c' }}>
                      <F label="Manual input fields" hint="Shown as a form on the Overview tab when someone runs this agent by hand — each field becomes a {{variable}} you can use in your prompts.">
                        {schema.length === 0 && (
                          <div style={{ fontSize: 10, color: 'var(--n-ink-7)', marginBottom: 8 }}>No input fields yet.</div>
                        )}
                        {schema.map((f, i) => (
                          <div key={i} style={{ marginBottom: 8, padding: 10, borderRadius: 8, background: 'var(--n-raised)', border: '1px solid #232323' }}>
                            <div style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
                              <input
                                value={f.label}
                                onChange={e => updateField(i, { label: e.target.value, key: slugify(e.target.value) })}
                                placeholder="Field label, e.g. Blog Topic"
                                style={{ ...S.inp, flex: 1 }}
                              />
                              <button onClick={() => removeField(i)} title="Remove field"
                                style={{ background: 'none', border: 'none', color: 'var(--n-ink-6)', cursor: 'pointer', fontSize: 14, padding: '0 4px', flexShrink: 0 }}
                                onMouseOver={e => e.currentTarget.style.color = '#f06060'} onMouseOut={e => e.currentTarget.style.color = 'var(--n-ink-6)'}>×</button>
                            </div>
                            <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                              <select value={f.type} onChange={e => updateField(i, { type: e.target.value })} style={{ ...S.sel, flex: 1 }}>
                                <option value="text">Text</option>
                                <option value="textarea">Long text</option>
                                <option value="number">Number</option>
                                <option value="date">Date</option>
                                <option value="url">URL</option>
                                <option value="select">Dropdown</option>
                              </select>
                              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: 'var(--n-ink-4)', flexShrink: 0, cursor: 'pointer', userSelect: 'none' }}>
                                <input type="checkbox" checked={!!f.required} onChange={e => updateField(i, { required: e.target.checked })} />
                                Required
                              </label>
                            </div>
                            {f.type === 'select' ? (
                              <input
                                value={(f.options || []).join(', ')}
                                onChange={e => updateField(i, { options: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                                placeholder="Option A, Option B, Option C"
                                style={S.inp}
                              />
                            ) : (
                              <input
                                value={f.placeholder || ''}
                                onChange={e => updateField(i, { placeholder: e.target.value })}
                                placeholder="Placeholder text (optional)"
                                style={S.inp}
                              />
                            )}
                            <div style={{ fontSize: 9, color: '#454545', marginTop: 5 }}>
                              Variable: <code style={codeStyle}>{`{{${f.key}}}`}</code>
                            </div>
                          </div>
                        ))}
                        <button onClick={addField}
                          style={{ fontSize: 10.5, padding: '6px 12px', borderRadius: 7, background: 'var(--n-border)', border: '1px solid #2e2e2e', color: 'var(--n-ink-2)', cursor: 'pointer', fontFamily: 'inherit', width: '100%' }}>
                          + Add input field
                        </button>
                      </F>
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          {/* ─ AI ─ */}
          {advancedOpen && selectedNode.type === 'ai' && (
            <div style={{ padding: 14 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '9px 10px', background: 'var(--n-raised)', border: '1px solid #1e1e1e', borderRadius: 8, marginBottom: 14 }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#666" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0, marginTop: 1 }}><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                <div style={{ fontSize: 10, color: 'var(--n-ink-4)', lineHeight: 1.6 }}>
                  Click the text on this node on the canvas and retype what it should do, then press <strong style={{ color: 'var(--n-ink-3)' }}>Enter</strong> — that turns it into the instructions below.
                </div>
              </div>

              <F label="AI instructions (editable)"
                hint="This is what the AI actually reads. Edit directly, or retype the node on the canvas and press Enter to regenerate it. Type / to pull in a knowledge document by name.">
                <MentionTextarea
                  key={selectedNode.id}
                  value={selectedNode.config?.script || ''}
                  onChange={e => updateConfig('script', e.target.value)}
                  mentions={knowledgeFiles.map(f => ({ id: f.id, label: f.name }))}
                  placeholder={aiPlaceholder}
                  rows={7}
                  style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }}
                />
              </F>

              {/* Knowledge doc */}
              <F label="Reference document"
                hint={knowledgeFiles.length === 0 ? 'Upload files in the Knowledge tab first.' : 'This AI step reads this document when answering.'}>
                {knowledgeFiles.length > 0 ? (
                  <select value={selectedNode.config?.knowledgeDoc || ''} onChange={e => updateConfig('knowledgeDoc', e.target.value)} style={S.sel}>
                    <option value="">All uploaded documents</option>
                    {knowledgeFiles.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                ) : (
                  <div style={{ fontSize: 10, color: 'var(--n-ink-6)', padding: '7px 9px', background: 'var(--n-raised)', border: '1px solid #1e1e1e', borderRadius: 7 }}>
                    No documents yet — upload in the Knowledge tab.
                  </div>
                )}
              </F>
            </div>
          )}

          {/* ─ LOOP ─ */}
          {advancedOpen && selectedNode.type === 'loop' && (
            <div style={{ padding: 14 }}>
              <div style={{ fontSize: 10, color: GT.sub, lineHeight: 1.6, marginBottom: 14 }}>
                A For Each node re-runs everything connected after it once per item — e.g. once per new row from a Google Sheets trigger, or once per contact in an uploaded list.
              </div>
              <F label="Loop over" hint="The field to iterate — e.g. newRows from a Sheets trigger, or rows from an uploaded list. Leave blank to auto-detect the first list found in the data above it.">
                <input value={selectedNode.config?.over || ''} onChange={e => updateConfig('over', e.target.value)} placeholder="newRows" style={S.inp} />
              </F>
              <F label="Max iterations" hint="Safety cap — stops runaway loops from a huge sheet or list.">
                <input type="number" min="1" max="200" value={selectedNode.config?.maxIterations ?? 20} onChange={e => updateConfig('maxIterations', parseInt(e.target.value))} style={{ ...S.inp, width: 70 }} />
              </F>
              <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5, marginTop: 4 }}>
                Inside each iteration, the current item's fields are available the same way trigger variables are — e.g. <code style={{ fontFamily: 'monospace' }}>{'{{Name}}'}</code>, <code style={{ fontFamily: 'monospace' }}>{'{{Email}}'}</code> — matching whatever columns the item has.
              </div>
            </div>
          )}

          {/* ─ CONDITION ─ */}
          {advancedOpen && selectedNode.type === 'condition' && (() => {
            const isBranch = (selectedNode.conditionType ?? selectedNode.config?.conditionType) === 'ai_branch';
            const branches = selectedNode.config?.branches || [];

            function setBranchMode(toBranch) {
              if (toBranch) {
                updateSelected({
                  conditionType: 'ai_branch',
                  config: { ...selectedNode.config, branches: branches.length ? branches : [{ label: 'Option A', script: '' }, { label: 'Option B', script: '' }] },
                });
              } else {
                updateSelected({ conditionType: 'ai_yesno' });
              }
            }
            function updateBranch(i, key, val) {
              const next = branches.map((b, idx) => idx === i ? { ...b, [key]: val } : b);
              updateConfig('branches', next);
            }
            function addBranch() {
              updateConfig('branches', [...branches, { label: `Option ${String.fromCharCode(65 + branches.length)}`, script: '' }]);
            }
            function removeBranch(i) {
              updateConfig('branches', branches.filter((_, idx) => idx !== i));
            }

            return (
              <div style={{ padding: 14 }}>
                <F label="Condition type" hint={isBranch ? 'AI reads live data and picks exactly one of these outcomes. Draw an edge for each branch and label it to match a name below.' : 'AI reads live data and answers Yes or No. Draw a Yes edge and a No edge from this node.'}>
                  <select value={isBranch ? 'ai_branch' : 'ai_yesno'} onChange={e => setBranchMode(e.target.value === 'ai_branch')} style={S.sel}>
                    <option value="ai_yesno">If ___ (Yes / No)</option>
                    <option value="ai_branch">Multiple outcomes (AI picks one)</option>
                  </select>
                </F>

                {!isBranch ? (
                  <F label="If ___ — what is this decision checking?" hint="Describe in plain language. Type / to pull in a knowledge document by name.">
                    <MentionTextarea key={selectedNode.id} value={selectedNode.config?.script || ''} onChange={e => updateConfig('script', e.target.value)}
                      mentions={knowledgeFiles.map(f => ({ id: f.id, label: f.name }))}
                      placeholder="If the caller asked to book an appointment…"
                      rows={4} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                ) : (
                  <>
                    {branches.map((b, i) => {
                      const pc = pillColor(b.label);
                      return (
                        <div key={i} style={{ border: `1px solid ${pc.stroke}`, background: `${pc.bg}80`, borderRadius: 8, padding: 8, marginBottom: 8 }}>
                          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                            <input value={b.label} onChange={e => updateBranch(i, 'label', e.target.value)}
                              placeholder="Branch name (e.g. Interested)"
                              style={{ ...S.inp, flex: 1, color: pc.fg, fontWeight: 700 }} />
                            {branches.length > 1 && (
                              <button onClick={() => removeBranch(i)} title="Remove branch"
                                style={{ background: 'none', border: 'none', color: 'var(--n-ink-6)', cursor: 'pointer', fontSize: 15, padding: '0 4px' }}
                                onMouseOver={e => e.currentTarget.style.color = '#f06060'} onMouseOut={e => e.currentTarget.style.color = 'var(--n-ink-6)'}>×</button>
                            )}
                          </div>
                          <textarea value={b.script} onChange={e => updateBranch(i, 'script', e.target.value)}
                            placeholder="What makes this branch true — e.g. the contact replied saying they're interested in a coffee chat."
                            rows={2} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.5, fontSize: 10 }} />
                        </div>
                      );
                    })}
                    <button onClick={addBranch}
                      style={{ width: '100%', padding: '7px', borderRadius: 7, border: `1px dashed ${GT.glassLine}`, background: 'transparent', color: GT.sub, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' }}
                      onMouseOver={e => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.borderColor = GT.glassLineHover; }}
                      onMouseOut={e => { e.currentTarget.style.color = GT.sub; e.currentTarget.style.borderColor = GT.glassLine; }}>
                      + Add branch
                    </button>
                  </>
                )}

                <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5, marginTop: 10 }}>
                  Tip: click on any connection drawn from this node to label it — {isBranch ? 'match a branch name above so the AI\'s pick routes down the right edge.' : <>use <span style={{ color: '#4cd97a' }}>Yes</span> or <span style={{ color: '#f06060' }}>No</span>.</>}
                </div>
              </div>
            );
          })()}

          {/* ─ ACTION ─ */}
          {advancedOpen && selectedNode.type === 'action' && (
            <div style={{ padding: 14 }}>
              <F label="Action type">
                <div style={{ position: 'relative' }}>
                  <select value={selectedNode.actionType || 'email'} onChange={e => updateSelected({ actionType: e.target.value, config: {} })} style={{ ...S.sel, paddingLeft: selInteg?.bindingKey ? 30 : undefined }}>
                    <optgroup label="Messaging">
                      <option value="sms">Send SMS (Twilio)</option>
                      <option value="phone">Send SMS (legacy phone action)</option>
                      <option value="email">Send email (Gmail)</option>
                      <option value="voice_call">Make voice call (Telnyx)</option>
                      <option value="slack">Post to Slack</option>
                    </optgroup>
                    <optgroup label="Scheduling">
                      <option value="calendar">Book on Google Calendar</option>
                      <option value="wait">Wait / delay</option>
                    </optgroup>
                    <optgroup label="Contacts & CRM">
                      <option value="save_contact">Save contact</option>
                      <option value="crm">Add to HubSpot CRM</option>
                      <option value="hubspot_deal">Create / update deal</option>
                      <option value="tag_contact">Tag a contact</option>
                      <option value="assign">Assign to team member</option>
                    </optgroup>
                    <optgroup label="Data & Reports">
                      <option value="sheets">Append to Google Sheets</option>
                      <option value="send_report">Send email report</option>
                      <option value="memory_write">Save to memory</option>
                      <option value="memory_read">Read from memory</option>
                    </optgroup>
                    <optgroup label="Finance">
                      <option value="create_invoice">Create invoice (QuickBooks)</option>
                      <option value="accounting">Post to accounting (QuickBooks/Xero)</option>
                    </optgroup>
                    <optgroup label="Web & Research">
                      <option value="web_search">Web search</option>
                      <option value="web_fetch">Fetch a URL</option>
                      <option value="scrape">Scrape webpage</option>
                      <option value="rss_fetch">Fetch RSS feed</option>
                      <option value="mcp">MCP tool call</option>
                    </optgroup>
                    <optgroup label="E-Commerce">
                      <option value="shopify">Shopify action</option>
                    </optgroup>
                    <optgroup label="Other">
                      <option value="escalate">Escalate to human</option>
                      <option value="social_post">Post to social media</option>
                      <option value="agent">Call another agent</option>
                      <option value="generic">Log / internal note</option>
                    </optgroup>
                  </select>
                  {selInteg?.bindingKey && (
                    <div style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>
                      <BrandIcon type={selInteg.bindingKey} size={13} />
                    </div>
                  )}
                </div>
              </F>

              {/* Connect / connected banner */}
              {selInteg?.bindingKey && (selConnected ? <ConnectedBadge integ={selInteg} /> : <ConnectBanner integ={selInteg} navigate={navigate} instanceId={instanceId} agentTitle={agentTitle} />)}

              <F label="Output" hint="What kind of result this step produces — for now this is just a label to keep track of, nothing downstream reads it yet.">
                <select value={selectedNode.config?.outputType || 'text'} onChange={e => updateConfig('outputType', e.target.value)} style={S.sel}>
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                  <option value="list">List</option>
                  <option value="link">File or link</option>
                  <option value="status">Status / confirmation</option>
                  <option value="structured">Structured data</option>
                </select>
              </F>

              {/* AI auto-fill (Pro) */}
              {AUTOFILL_ACTION_TYPES.has(selectedNode.actionType) && (
                <button onClick={handleAutoFillNode} disabled={autofillLoading}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    padding: '8px', borderRadius: 8, marginBottom: 14, fontFamily: 'inherit', fontSize: 11, fontWeight: 600,
                    border: `1px solid ${isPro ? 'rgba(160,112,224,0.3)' : 'var(--n-line-2)'}`,
                    background: isPro ? 'rgba(160,112,224,0.08)' : 'var(--n-raised)',
                    color: autofillLoading ? 'var(--n-ink-6)' : isPro ? '#c0a0f0' : 'var(--n-ink-5)',
                    cursor: autofillLoading ? 'default' : 'pointer',
                  }}>
                  {autofillLoading ? (
                    <div style={{ width: 11, height: 11, border: '1.5px solid #444', borderTopColor: '#c0a0f0', borderRadius: '50%', animation: 'spin .7s linear infinite' }} />
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5z"/><path d="M19 15l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7z"/></svg>
                  )}
                  {autofillLoading ? 'Filling in…' : isPro ? 'Auto-fill with AI' : 'Auto-fill with AI — Pro'}
                </button>
              )}

              {/* ── SMS ── */}
              {selectedNode.actionType === 'sms' && (
                <>
                  <F label="Recipients" hint="One number per line. Use {{callerNumber}} to reply to the caller, or enter fixed numbers like +15551234567.">
                    <textarea value={selectedNode.config?.to || ''} onChange={e => updateConfig('to', e.target.value)}
                      placeholder={"{{callerNumber}}\n+15551234567"} rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.8 }} />
                  </F>
                  <F label="From number" hint="Leave blank to use your default Twilio number.">
                    <input value={selectedNode.config?.from || ''} onChange={e => updateConfig('from', e.target.value)} placeholder="(default Twilio number)" style={S.inp} />
                  </F>
                  <F label="Message" hint="Variables: {{name}} {{callerNumber}} {{text}} {{email}}">
                    <textarea value={selectedNode.config?.body || ''} onChange={e => updateConfig('body', e.target.value)}
                      placeholder="Hi {{name}}, thanks for reaching out! We'll get back to you shortly." rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)' }}>One SMS is sent per recipient. Standard Twilio rates apply.</div>
                </>
              )}

              {/* ── Email ── */}
              {selectedNode.actionType === 'email' && (
                <>
                  <F label="To" hint="Recipient(s). Separate multiple addresses with commas.">
                    <input value={selectedNode.config?.to || ''} onChange={e => updateConfig('to', e.target.value)} placeholder="{{email}}, manager@company.com" style={S.inp} />
                  </F>
                  <F label="CC" hint="Carbon-copy recipients (optional).">
                    <input value={selectedNode.config?.cc || ''} onChange={e => updateConfig('cc', e.target.value)} placeholder="team@company.com" style={S.inp} />
                  </F>
                  <F label="BCC" hint="Blind-copy recipients (optional).">
                    <input value={selectedNode.config?.bcc || ''} onChange={e => updateConfig('bcc', e.target.value)} placeholder="archive@company.com" style={S.inp} />
                  </F>
                  <F label="Subject">
                    <input value={selectedNode.config?.subject || ''} onChange={e => updateConfig('subject', e.target.value)} placeholder="Your appointment — {{name}}" style={S.inp} />
                  </F>
                  <F label="Body" hint="Supports {{name}} {{email}} {{phone}} {{bookingTime}} and any trigger variable.">
                    <textarea value={selectedNode.config?.body || ''} onChange={e => updateConfig('body', e.target.value)}
                      placeholder={"Hi {{name}},\n\nYour appointment is confirmed for {{bookingTime}}.\n\nBest,\nThe Team"} rows={5} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Reply-to (optional)">
                    <input value={selectedNode.config?.replyTo || ''} onChange={e => updateConfig('replyTo', e.target.value)} placeholder="noreply@yourcompany.com" style={S.inp} />
                  </F>
                </>
              )}

              {/* ── Slack ── */}
              {selectedNode.actionType === 'slack' && (
                <>
                  <F label="Channel" hint="Include the # sign. You can also use a Slack channel ID.">
                    <input value={selectedNode.config?.channel || ''} onChange={e => updateConfig('channel', e.target.value)} placeholder="#general" style={S.inp} />
                  </F>
                  <F label="Message" hint="Slack markdown supported. Use *bold*, _italic_, `code`. Variables: {{name}} {{email}} etc.">
                    <textarea value={selectedNode.config?.body || ''} onChange={e => updateConfig('body', e.target.value)}
                      placeholder={"🚨 New lead: *{{name}}*\nEmail: {{email}}\nPhone: {{phone}}"} rows={4} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Mention users (optional)" hint="Slack user IDs to @-mention. Find in Slack profile → Copy member ID.">
                    <input value={selectedNode.config?.mentions || ''} onChange={e => updateConfig('mentions', e.target.value)} placeholder="U012AB3CD, U045EF6GH" style={S.inp} />
                  </F>
                  <F label="Send as thread reply" hint="If you want this to reply to an existing thread (advanced).">
                    <select value={selectedNode.config?.threadMode || 'new'} onChange={e => updateConfig('threadMode', e.target.value)} style={S.sel}>
                      <option value="new">New message</option>
                      <option value="thread">Reply to thread (requires thread_ts)</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Calendar ── */}
              {selectedNode.actionType === 'calendar' && (
                <>
                  <F label="Calendar ID" hint="'primary' = your main Google Calendar. Find others in Google Calendar → Settings.">
                    <input value={selectedNode.config?.calendarId || ''} onChange={e => updateConfig('calendarId', e.target.value)} placeholder="primary" style={S.inp} />
                  </F>
                  <F label="Event title">
                    <input value={selectedNode.config?.eventTitle || ''} onChange={e => updateConfig('eventTitle', e.target.value)} placeholder="Appointment with {{name}}" style={S.inp} />
                  </F>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <F label="Duration">
                      <select value={selectedNode.config?.duration || '30'} onChange={e => updateConfig('duration', e.target.value)} style={S.sel}>
                        <option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option>
                        <option value="60">1 hour</option><option value="90">90 min</option><option value="120">2 hours</option>
                      </select>
                    </F>
                    <F label="Start time">
                      <input value={selectedNode.config?.bookingTime || ''} onChange={e => updateConfig('bookingTime', e.target.value)} placeholder="{{requestedTime}}" style={S.inp} />
                    </F>
                  </div>
                  <F label="Attendee email(s)" hint="Separate multiple with commas.">
                    <input value={selectedNode.config?.attendeeEmail || ''} onChange={e => updateConfig('attendeeEmail', e.target.value)} placeholder="{{email}}, colleague@co.com" style={S.inp} />
                  </F>
                  <F label="Location / meeting link">
                    <input value={selectedNode.config?.location || ''} onChange={e => updateConfig('location', e.target.value)} placeholder="https://meet.google.com/abc-xyz or 123 Main St" style={S.inp} />
                  </F>
                  <F label="Event description">
                    <textarea value={selectedNode.config?.eventDescription || ''} onChange={e => updateConfig('eventDescription', e.target.value)} placeholder={"Booked by AI assistant.\n\nClient: {{name}}\nPhone: {{phone}}"} rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Send confirmation email to attendees">
                    <select value={selectedNode.config?.sendInvite ?? 'yes'} onChange={e => updateConfig('sendInvite', e.target.value)} style={S.sel}>
                      <option value="yes">Yes — send Google Calendar invite</option>
                      <option value="no">No — just create the event</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Save contact ── */}
              {selectedNode.actionType === 'save_contact' && (
                <>
                  <F label="Where to save" hint="Noctus Contacts is built-in and always works.">
                    <select value={selectedNode.config?.destination || 'noctus'} onChange={e => updateConfig('destination', e.target.value)} style={S.sel}>
                      <option value="noctus">Noctus Contacts (built-in)</option>
                      <option value="sheets">Google Sheets (new row)</option>
                      <option value="hubspot">HubSpot CRM (new contact)</option>
                    </select>
                  </F>
                  {selectedNode.config?.destination === 'sheets' && (
                    <>
                      {!bindings['sheets'] ? <ConnectBanner integ={INTEGRATIONS.sheets} navigate={navigate} instanceId={instanceId} agentTitle={agentTitle} /> : <ConnectedBadge integ={INTEGRATIONS.sheets} />}
                      <F label="Spreadsheet URL"><input value={selectedNode.config?.sheetId || ''} onChange={e => updateConfig('sheetId', e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." style={S.inp} /></F>
                      <F label="Sheet tab"><input value={selectedNode.config?.sheetTab || ''} onChange={e => updateConfig('sheetTab', e.target.value)} placeholder="Sheet1" style={S.inp} /></F>
                    </>
                  )}
                  {selectedNode.config?.destination === 'hubspot' && (
                    <>
                      {!bindings['crm'] ? <ConnectBanner integ={INTEGRATIONS.crm} navigate={navigate} instanceId={instanceId} agentTitle={agentTitle} /> : <ConnectedBadge integ={INTEGRATIONS.crm} />}
                      <F label="Pipeline stage"><input value={selectedNode.config?.hubspotStage || ''} onChange={e => updateConfig('hubspotStage', e.target.value)} placeholder="New Lead" style={S.inp} /></F>
                      <F label="Owner (email)"><input value={selectedNode.config?.hubspotOwner || ''} onChange={e => updateConfig('hubspotOwner', e.target.value)} placeholder="sales@yourcompany.com" style={S.inp} /></F>
                    </>
                  )}
                  <F label="Tags to apply (optional)" hint="Comma-separated tags to label this contact.">
                    <input value={selectedNode.config?.tags || ''} onChange={e => updateConfig('tags', e.target.value)} placeholder="lead, web-form, high-value" style={S.inp} />
                  </F>
                </>
              )}

              {/* ── HubSpot CRM ── */}
              {selectedNode.actionType === 'crm' && (
                <>
                  <F label="Action">
                    <select value={selectedNode.config?.crmAction || 'create_contact'} onChange={e => updateConfig('crmAction', e.target.value)} style={S.sel}>
                      <option value="create_contact">Create / update contact</option>
                      <option value="create_deal">Create deal</option>
                      <option value="add_note">Add note to contact</option>
                      <option value="add_task">Create task</option>
                    </select>
                  </F>
                  <F label="Pipeline stage"><input value={selectedNode.config?.hubspotStage || ''} onChange={e => updateConfig('hubspotStage', e.target.value)} placeholder="New Lead" style={S.inp} /></F>
                  <F label="Owner (email, optional)"><input value={selectedNode.config?.hubspotOwner || ''} onChange={e => updateConfig('hubspotOwner', e.target.value)} placeholder="sales@yourcompany.com" style={S.inp} /></F>
                  {(selectedNode.config?.crmAction === 'create_deal') && (
                    <F label="Deal value ($)"><input type="number" min="0" value={selectedNode.config?.dealValue || ''} onChange={e => updateConfig('dealValue', e.target.value)} placeholder="0" style={{ ...S.inp, width: 100 }} /></F>
                  )}
                  {(selectedNode.config?.crmAction === 'add_note' || selectedNode.config?.crmAction === 'add_task') && (
                    <F label="Note / task body"><textarea value={selectedNode.config?.noteBody || ''} onChange={e => updateConfig('noteBody', e.target.value)} placeholder="{{aiSummary}}" rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} /></F>
                  )}
                </>
              )}

              {/* ── Assign ── */}
              {selectedNode.actionType === 'assign' && (
                <>
                  <F label="Assign to" hint="Email address of the team member to notify.">
                    <input value={selectedNode.config?.assignTo || ''} onChange={e => updateConfig('assignTo', e.target.value)} placeholder="agent@yourcompany.com" style={S.inp} />
                  </F>
                  <F label="Notification method">
                    <select value={selectedNode.config?.notifyVia || 'email'} onChange={e => updateConfig('notifyVia', e.target.value)} style={S.sel}>
                      <option value="email">Email</option>
                      <option value="slack">Slack DM</option>
                      <option value="both">Both email and Slack</option>
                    </select>
                  </F>
                  <F label="Message" hint="What to tell the assignee.">
                    <textarea value={selectedNode.config?.assignMessage || ''} onChange={e => updateConfig('assignMessage', e.target.value)}
                      placeholder={"New task assigned:\n\nContact: {{name}} ({{email}})\nNotes: {{aiSummary}}"} rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Priority">
                    <select value={selectedNode.config?.priority || 'normal'} onChange={e => updateConfig('priority', e.target.value)} style={S.sel}>
                      <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Google Sheets ── */}
              {selectedNode.actionType === 'sheets' && (
                <>
                  {!bindings['sheets'] ? <ConnectBanner integ={INTEGRATIONS.sheets} navigate={navigate} instanceId={instanceId} agentTitle={agentTitle} /> : <ConnectedBadge integ={INTEGRATIONS.sheets} />}
                  <F label="Spreadsheet URL"><input value={selectedNode.config?.sheetId || ''} onChange={e => updateConfig('sheetId', e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." style={S.inp} /></F>
                  <F label="Sheet tab"><input value={selectedNode.config?.sheetTab || ''} onChange={e => updateConfig('sheetTab', e.target.value)} placeholder="Sheet1" style={S.inp} /></F>
                  <F label="Row data" hint="Comma-separated column values. Use variables like {{name}}, {{email}}, {{timestamp}}.">
                    <textarea value={selectedNode.config?.rowData || ''} onChange={e => updateConfig('rowData', e.target.value)}
                      placeholder={"{{name}}, {{email}}, {{phone}}, {{timestamp}}"} rows={2} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Action">
                    <select value={selectedNode.config?.sheetsAction || 'append'} onChange={e => updateConfig('sheetsAction', e.target.value)} style={S.sel}>
                      <option value="append">Append new row</option>
                      <option value="update">Update existing row (by email)</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Memory write ── */}
              {selectedNode.actionType === 'memory_write' && (
                <>
                  <F label="Memory key" hint="A name for this piece of memory. Same key overwrites previous value.">
                    <input value={selectedNode.config?.memoryKey || ''} onChange={e => updateConfig('memoryKey', e.target.value)} placeholder="last_contact_{{callerNumber}}" style={S.inp} />
                  </F>
                  <F label="Value to store">
                    <textarea value={selectedNode.config?.memoryValue || ''} onChange={e => updateConfig('memoryValue', e.target.value)}
                      placeholder={"{{name}} called at {{timestamp}} about {{aiSummary}}"} rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Expires after">
                    <select value={selectedNode.config?.memoryTtl || 'never'} onChange={e => updateConfig('memoryTtl', e.target.value)} style={S.sel}>
                      <option value="never">Never (permanent)</option>
                      <option value="1h">1 hour</option><option value="24h">24 hours</option>
                      <option value="7d">7 days</option><option value="30d">30 days</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Memory read ── */}
              {selectedNode.actionType === 'memory_read' && (
                <>
                  <F label="Memory key to read" hint="The key you saved with a Memory Write node.">
                    <input value={selectedNode.config?.memoryKey || ''} onChange={e => updateConfig('memoryKey', e.target.value)} placeholder="last_contact_{{callerNumber}}" style={S.inp} />
                  </F>
                  <F label="Output variable name" hint="The value is stored in this variable for downstream nodes.">
                    <input value={selectedNode.config?.outputVar || ''} onChange={e => updateConfig('outputVar', e.target.value)} placeholder="lastContact" style={S.inp} />
                  </F>
                  <F label="Default if not found">
                    <input value={selectedNode.config?.defaultValue || ''} onChange={e => updateConfig('defaultValue', e.target.value)} placeholder="(no previous contact)" style={S.inp} />
                  </F>
                </>
              )}

              {/* ── Web search ── */}
              {selectedNode.actionType === 'web_search' && (
                <>
                  <F label="Search query" hint="Use variables from earlier nodes like {{name}} or {{topic}}.">
                    <input value={selectedNode.config?.query || ''} onChange={e => updateConfig('query', e.target.value)} placeholder="latest news about {{topic}}" style={S.inp} />
                  </F>
                  <F label="Number of results">
                    <select value={selectedNode.config?.numResults || 5} onChange={e => updateConfig('numResults', parseInt(e.target.value))} style={S.sel}>
                      <option value={3}>Top 3</option><option value={5}>Top 5</option><option value={10}>Top 10</option>
                    </select>
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Results are passed to the next node as <code style={{ color: 'var(--n-ink-5)' }}>{'{{searchResults}}'}</code>.</div>
                </>
              )}

              {/* ── Web fetch ── */}
              {selectedNode.actionType === 'web_fetch' && (
                <>
                  <F label="URL to fetch">
                    <input value={selectedNode.config?.url || ''} onChange={e => updateConfig('url', e.target.value)} placeholder="https://api.example.com/data" style={S.inp} />
                  </F>
                  <F label="HTTP method">
                    <select value={selectedNode.config?.method || 'GET'} onChange={e => updateConfig('method', e.target.value)} style={S.sel}>
                      <option value="GET">GET</option><option value="POST">POST</option><option value="PUT">PUT</option><option value="PATCH">PATCH</option>
                    </select>
                  </F>
                  <F label="Headers (JSON, optional)">
                    <textarea value={selectedNode.config?.headers || ''} onChange={e => updateConfig('headers', e.target.value)}
                      placeholder={'{"Authorization": "Bearer {{apiKey}}", "Content-Type": "application/json"}'} rows={2} style={{ ...S.inp, resize: 'vertical', fontFamily: 'monospace', fontSize: 10, lineHeight: 1.5 }} />
                  </F>
                  {selectedNode.config?.method !== 'GET' && (
                    <F label="Body (JSON, optional)">
                      <textarea value={selectedNode.config?.body || ''} onChange={e => updateConfig('body', e.target.value)}
                        placeholder={'{"name": "{{name}}", "email": "{{email}}"}'} rows={3} style={{ ...S.inp, resize: 'vertical', fontFamily: 'monospace', fontSize: 10, lineHeight: 1.5 }} />
                    </F>
                  )}
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Response body available as <code style={{ color: 'var(--n-ink-5)' }}>{'{{fetchResponse}}'}</code> in downstream nodes.</div>
                </>
              )}

              {/* ── Scrape ── */}
              {selectedNode.actionType === 'scrape' && (
                <>
                  <F label="URL to scrape">
                    <input value={selectedNode.config?.url || ''} onChange={e => updateConfig('url', e.target.value)} placeholder="https://example.com/products" style={S.inp} />
                  </F>
                  <F label="What to extract" hint="Describe in plain language what data you want — no code needed.">
                    <textarea value={selectedNode.config?.extractDesc || ''} onChange={e => updateConfig('extractDesc', e.target.value)}
                      placeholder="Extract all product names, prices, and availability status from the page." rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="CSS selector (optional)" hint="If you know the exact selector, enter it here for faster extraction.">
                    <input value={selectedNode.config?.cssSelector || ''} onChange={e => updateConfig('cssSelector', e.target.value)} placeholder=".product-card .price" style={{ ...S.inp, fontFamily: 'monospace', fontSize: 10 }} />
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Extracted data available as <code style={{ color: 'var(--n-ink-5)' }}>{'{{scrapedData}}'}</code>.</div>
                </>
              )}

              {/* ── RSS fetch ── */}
              {selectedNode.actionType === 'rss_fetch' && (
                <>
                  <F label="Feed URL">
                    <input value={selectedNode.config?.feedUrl || ''} onChange={e => updateConfig('feedUrl', e.target.value)} placeholder="https://feeds.example.com/news.rss" style={S.inp} />
                  </F>
                  <F label="Max items">
                    <select value={selectedNode.config?.maxItems || 5} onChange={e => updateConfig('maxItems', parseInt(e.target.value))} style={S.sel}>
                      <option value={1}>Latest 1</option><option value={3}>Latest 3</option><option value={5}>Latest 5</option><option value={10}>Latest 10</option>
                    </select>
                  </F>
                  <F label="Only items newer than">
                    <select value={selectedNode.config?.newerThan || '24h'} onChange={e => updateConfig('newerThan', e.target.value)} style={S.sel}>
                      <option value="1h">1 hour</option><option value="6h">6 hours</option><option value="24h">24 hours</option><option value="7d">7 days</option><option value="all">All items</option>
                    </select>
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Feed items available as <code style={{ color: 'var(--n-ink-5)' }}>{'{{feedItems}}'}</code> (array with title, link, pubDate, summary).</div>
                </>
              )}

              {/* ── Shopify ── */}
              {selectedNode.actionType === 'shopify' && (
                <>
                  <F label="Shopify action">
                    <select value={selectedNode.config?.shopifyAction || 'add_tag'} onChange={e => updateConfig('shopifyAction', e.target.value)} style={S.sel}>
                      <option value="add_tag">Add tag to customer</option>
                      <option value="remove_tag">Remove tag from customer</option>
                      <option value="create_discount">Create discount code</option>
                      <option value="cancel_order">Cancel order</option>
                      <option value="fulfill_order">Mark order fulfilled</option>
                      <option value="add_note">Add note to order</option>
                    </select>
                  </F>
                  {(selectedNode.config?.shopifyAction === 'add_tag' || selectedNode.config?.shopifyAction === 'remove_tag') && (
                    <F label="Tag name"><input value={selectedNode.config?.tagName || ''} onChange={e => updateConfig('tagName', e.target.value)} placeholder="vip, churned, re-engaged" style={S.inp} /></F>
                  )}
                  {selectedNode.config?.shopifyAction === 'create_discount' && (
                    <>
                      <F label="Discount amount"><input value={selectedNode.config?.discountAmount || ''} onChange={e => updateConfig('discountAmount', e.target.value)} placeholder="10 (for 10% or $10)" style={S.inp} /></F>
                      <F label="Discount type">
                        <select value={selectedNode.config?.discountType || 'percentage'} onChange={e => updateConfig('discountType', e.target.value)} style={S.sel}>
                          <option value="percentage">Percentage (%)</option>
                          <option value="fixed">Fixed amount ($)</option>
                          <option value="free_shipping">Free shipping</option>
                        </select>
                      </F>
                      <F label="Code prefix"><input value={selectedNode.config?.codePrefix || ''} onChange={e => updateConfig('codePrefix', e.target.value)} placeholder="WINBACK" style={S.inp} /></F>
                    </>
                  )}
                  {(selectedNode.config?.shopifyAction === 'add_note' || selectedNode.config?.shopifyAction === 'cancel_order') && (
                    <F label="Note / reason"><textarea value={selectedNode.config?.shopifyNote || ''} onChange={e => updateConfig('shopifyNote', e.target.value)} placeholder="Customer requested cancellation via AI agent." rows={2} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} /></F>
                  )}
                </>
              )}

              {/* ── Escalate ── */}
              {selectedNode.actionType === 'escalate' && (
                <>
                  <F label="Notify via">
                    <select value={selectedNode.config?.escalateVia || 'email'} onChange={e => updateConfig('escalateVia', e.target.value)} style={S.sel}>
                      <option value="email">Email</option>
                      <option value="sms">SMS</option>
                      <option value="slack">Slack</option>
                      <option value="call">Phone call</option>
                    </select>
                  </F>
                  <F label="Notify who" hint="Email, phone, or Slack channel depending on method above.">
                    <input value={selectedNode.config?.escalateTo || ''} onChange={e => updateConfig('escalateTo', e.target.value)} placeholder="manager@company.com or +15551234567" style={S.inp} />
                  </F>
                  <F label="Priority">
                    <select value={selectedNode.config?.escalatePriority || 'high'} onChange={e => updateConfig('escalatePriority', e.target.value)} style={S.sel}>
                      <option value="normal">Normal</option><option value="high">High</option><option value="critical">Critical — immediate</option>
                    </select>
                  </F>
                  <F label="Message template">
                    <textarea value={selectedNode.config?.escalateMessage || ''} onChange={e => updateConfig('escalateMessage', e.target.value)}
                      placeholder={"🚨 Escalation needed:\n\nContact: {{name}} ({{callerNumber}})\nIssue: {{aiSummary}}\n\nPlease follow up ASAP."} rows={4} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  {/* Opt-in, not the default: an escalate node has always been
                      fire-and-forget, and flipping that for every existing
                      agent would silently freeze workflows mid-run. */}
                  <F label="Pause for approval" hint="The run stops here and waits for you to approve or reject it on your dashboard. Nothing after this step happens until you decide.">
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--n-ink-2)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!selectedNode.config?.requiresApproval}
                        onChange={e => updateConfig('requiresApproval', e.target.checked)} />
                      Wait for my approval before continuing
                    </label>
                  </F>
                </>
              )}

              {/* ── Generate media (Higgsfield) ── */}
              {selectedNode.actionType === 'generate_media' && (
                <>
                  <F label="What to generate">
                    <select value={selectedNode.config?.model || 'image'} onChange={e => updateConfig('model', e.target.value)} style={S.sel}>
                      <option value="image">Image — standard</option>
                      <option value="image_hd">Image — HD (1080p)</option>
                      <option value="video">Video — fast</option>
                      <option value="video_hq">Video — high quality</option>
                      <option value="custom">Custom endpoint…</option>
                    </select>
                  </F>
                  {selectedNode.config?.model === 'custom' && (
                    <>
                      <F label="Endpoint" hint="Any model path from your Higgsfield account, e.g. higgsfield-ai/soul/v2/standard">
                        <input value={selectedNode.config?.endpoint || ''} onChange={e => updateConfig('endpoint', e.target.value)}
                          placeholder="higgsfield-ai/soul/v2/standard" style={S.inp} />
                      </F>
                      <F label="Output type">
                        <select value={selectedNode.config?.mediaType || 'image'} onChange={e => updateConfig('mediaType', e.target.value)} style={S.sel}>
                          <option value="image">Image</option><option value="video">Video</option>
                        </select>
                      </F>
                    </>
                  )}
                  <F label="Prompt" hint="Trigger fields are bare — {{productName}}. Earlier steps are namespaced — {{ai_1.text}}. Wire an AI node in front to write the prompt for you.">
                    <textarea value={selectedNode.config?.prompt || ''} onChange={e => updateConfig('prompt', e.target.value)}
                      placeholder={"Product photo of {{productName}} on a clean studio backdrop, soft daylight"} rows={3}
                      style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  {String(selectedNode.config?.model || 'image').startsWith('image') && (
                    <>
                      <F label="Size">
                        <select value={selectedNode.config?.size || '1536x1536'} onChange={e => updateConfig('size', e.target.value)} style={S.sel}>
                          <option value="1536x1536">Square 1536×1536</option>
                          <option value="1536x2048">Portrait 1536×2048</option>
                          <option value="2048x1536">Landscape 2048×1536</option>
                        </select>
                      </F>
                      <F label="How many" hint="Each image spends its own credits.">
                        <select value={selectedNode.config?.batchSize || 1} onChange={e => updateConfig('batchSize', Number(e.target.value))} style={S.sel}>
                          <option value={1}>1</option><option value={4}>4</option>
                        </select>
                      </F>
                    </>
                  )}
                  {String(selectedNode.config?.model || '').startsWith('video') && (
                    <F label="Starting image URL" hint="Optional. Wire an image step in front and reference it, e.g. {{action_1.url}}.">
                      <input value={selectedNode.config?.inputImageUrl || ''} onChange={e => updateConfig('inputImageUrl', e.target.value)}
                        placeholder="{{action_1.url}}" style={S.inp} />
                    </F>
                  )}
                  <div style={{ fontSize: 11, color: 'var(--n-on-surface-45)', lineHeight: 1.6, padding: '2px 2px 0' }}>
                    Runs on <strong style={{ color: 'var(--n-on-surface-70)' }}>your own Higgsfield credits</strong> — connect your
                    key in Integrations. The step outputs <code style={{ color: '#7C5CFF' }}>{'{{this.url}}'}</code>, a link you can
                    email, post to Slack, or write to Sheets. Video can outlast this step; if it does you get the request id back
                    and the file finishes on Higgsfield.
                  </div>
                </>
              )}

              {/* ── Approval gate ── */}
              {selectedNode.actionType === 'approval' && (
                <>
                  <F label="What am I approving?" hint="Shown as the heading on the approval card.">
                    <input value={selectedNode.config?.approvalTitle || ''} onChange={e => updateConfig('approvalTitle', e.target.value)}
                      placeholder="Approve outbound refund" style={S.inp} />
                  </F>
                  <F label="Details" hint="Supports {{nodeId.field}} — pull in the values you need to make the call.">
                    <textarea value={selectedNode.config?.escalateMessage || ''} onChange={e => updateConfig('escalateMessage', e.target.value)}
                      placeholder={"Refund {{ai_1.amount}} to {{triggerPayload.email}}?\n\nReason: {{ai_1.reason}}"} rows={4}
                      style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Priority">
                    <select value={selectedNode.config?.escalatePriority || 'high'} onChange={e => updateConfig('escalatePriority', e.target.value)} style={S.sel}>
                      <option value="normal">Normal</option><option value="high">High</option><option value="critical">Critical — immediate</option>
                    </select>
                  </F>
                  <div style={{ fontSize: 11, color: 'var(--n-on-surface-45)', lineHeight: 1.6, padding: '2px 2px 0' }}>
                    Everything downstream of this node waits. Rejecting stops the run —
                    the remaining steps are skipped, not executed. Approval gates can't
                    be placed inside a loop.
                  </div>
                </>
              )}

              {/* ── Social post ── */}
              {selectedNode.actionType === 'social_post' && (
                <>
                  <F label="Platform">
                    <select value={selectedNode.config?.platform || 'twitter'} onChange={e => updateConfig('platform', e.target.value)} style={S.sel}>
                      <option value="twitter">X / Twitter</option>
                      <option value="linkedin">LinkedIn</option>
                      <option value="instagram">Instagram</option>
                      <option value="facebook">Facebook Page</option>
                    </select>
                  </F>
                  <F label="Post content" hint="Use {{aiGenerated}} to let an AI node write the post, or write it directly.">
                    <textarea value={selectedNode.config?.postContent || ''} onChange={e => updateConfig('postContent', e.target.value)}
                      placeholder={"{{aiGenerated}}"} rows={4} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Schedule" hint="When to publish.">
                    <select value={selectedNode.config?.postSchedule || 'immediate'} onChange={e => updateConfig('postSchedule', e.target.value)} style={S.sel}>
                      <option value="immediate">Immediately</option>
                      <option value="best_time">Best time (AI picks)</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Wait ── */}
              {selectedNode.actionType === 'wait' && (
                <>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <F label="Amount">
                      <input type="number" min="1" value={selectedNode.config?.waitAmount || 1} onChange={e => updateConfig('waitAmount', parseInt(e.target.value))} style={{ ...S.inp, width: 70 }} />
                    </F>
                    <F label="Unit">
                      <select value={selectedNode.config?.waitUnit || 'minutes'} onChange={e => updateConfig('waitUnit', e.target.value)} style={S.sel}>
                        <option value="seconds">Seconds</option><option value="minutes">Minutes</option>
                        <option value="hours">Hours</option><option value="days">Days</option>
                      </select>
                    </F>
                  </div>
                  <F label="Continue on">
                    <select value={selectedNode.config?.waitMode || 'after'} onChange={e => updateConfig('waitMode', e.target.value)} style={S.sel}>
                      <option value="after">After the delay</option>
                      <option value="business_hours">Next business hour</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Generic / Log ── */}
              {selectedNode.actionType === 'generic' && (
                <F label="Note (internal)" hint="This is for documentation only — the agent logs this text and moves on.">
                  <textarea value={selectedNode.config?.note || ''} onChange={e => updateConfig('note', e.target.value)}
                    placeholder="Log: {{name}} reached the end of the workflow at {{timestamp}}" rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                </F>
              )}

              {/* ── Voice call ── */}
              {selectedNode.actionType === 'voice_call' && (
                <>
                  <F label="Call to" hint="Phone number to dial. Use {{callerNumber}} to call back the person who triggered this, or enter a fixed number.">
                    <input value={selectedNode.config?.to || ''} onChange={e => updateConfig('to', e.target.value)} placeholder="{{callerNumber}} or +15551234567" style={S.inp} />
                  </F>
                  <F label="From number" hint="Your Telnyx number to call from. Leave blank to use the default.">
                    <input value={selectedNode.config?.from || ''} onChange={e => updateConfig('from', e.target.value)} placeholder="(default Telnyx number)" style={S.inp} />
                  </F>
                  <F label="AI script / message" hint="What the AI will say when the call connects. Use {{name}}, {{aiSummary}}, etc. Type / to pull in a knowledge document by name.">
                    <MentionTextarea key={selectedNode.id} value={selectedNode.config?.script || ''} onChange={e => updateConfig('script', e.target.value)}
                      mentions={knowledgeFiles.map(f => ({ id: f.id, label: f.name }))}
                      placeholder={"Hi {{name}}, this is an automated call from {{businessName}}. We wanted to follow up on your recent inquiry. {{aiSummary}}"} rows={4} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Max call duration (seconds)">
                    <select value={selectedNode.config?.maxDuration || 120} onChange={e => updateConfig('maxDuration', parseInt(e.target.value))} style={S.sel}>
                      <option value={30}>30 sec</option><option value={60}>1 min</option>
                      <option value={120}>2 min</option><option value={300}>5 min</option>
                    </select>
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Powered by Telnyx. Requires phone binding. ~$0.02/min.</div>
                </>
              )}

              {/* ── HubSpot deal ── */}
              {selectedNode.actionType === 'hubspot_deal' && (
                <>
                  <F label="Action">
                    <select value={selectedNode.config?.dealAction || 'create'} onChange={e => updateConfig('dealAction', e.target.value)} style={S.sel}>
                      <option value="create">Create new deal</option>
                      <option value="update_stage">Move deal to stage</option>
                      <option value="close_won">Mark as Closed Won</option>
                      <option value="close_lost">Mark as Closed Lost</option>
                    </select>
                  </F>
                  <F label="Deal name">
                    <input value={selectedNode.config?.dealName || ''} onChange={e => updateConfig('dealName', e.target.value)} placeholder="Deal with {{contactName}} — {{timestamp}}" style={S.inp} />
                  </F>
                  {(selectedNode.config?.dealAction === 'create' || selectedNode.config?.dealAction === 'update_stage') && (
                    <F label="Pipeline stage">
                      <input value={selectedNode.config?.dealStage || ''} onChange={e => updateConfig('dealStage', e.target.value)} placeholder="Appointment Scheduled, Proposal Sent…" style={S.inp} />
                    </F>
                  )}
                  <F label="Deal value ($)">
                    <input type="number" min="0" value={selectedNode.config?.dealValue || ''} onChange={e => updateConfig('dealValue', e.target.value)} placeholder="0" style={{ ...S.inp, width: 110 }} />
                  </F>
                  <F label="Associate contact email" hint="Links the deal to this contact in HubSpot.">
                    <input value={selectedNode.config?.contactEmail || ''} onChange={e => updateConfig('contactEmail', e.target.value)} placeholder="{{email}}" style={S.inp} />
                  </F>
                </>
              )}

              {/* ── Create invoice ── */}
              {selectedNode.actionType === 'create_invoice' && (
                <>
                  <F label="Customer name / email">
                    <input value={selectedNode.config?.customer || ''} onChange={e => updateConfig('customer', e.target.value)} placeholder="{{name}} — {{email}}" style={S.inp} />
                  </F>
                  <F label="Line items" hint="One item per line: Description | Amount. Use {{variables}} as needed.">
                    <textarea value={selectedNode.config?.lineItems || ''} onChange={e => updateConfig('lineItems', e.target.value)}
                      placeholder={"Service fee | {{amount}}\nConsultation (1hr) | 150"} rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6, fontFamily: 'monospace', fontSize: 10 }} />
                  </F>
                  <F label="Due date">
                    <select value={selectedNode.config?.dueDate || 'net30'} onChange={e => updateConfig('dueDate', e.target.value)} style={S.sel}>
                      <option value="on_receipt">Due on receipt</option>
                      <option value="net7">Net 7 days</option>
                      <option value="net15">Net 15 days</option>
                      <option value="net30">Net 30 days</option>
                    </select>
                  </F>
                  <F label="Memo (optional)">
                    <input value={selectedNode.config?.memo || ''} onChange={e => updateConfig('memo', e.target.value)} placeholder="Thanks for your business!" style={S.inp} />
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Requires QuickBooks connection. Invoice ID available as <code style={{ color: 'var(--n-ink-5)' }}>{'{{invoiceId}}'}</code>.</div>
                </>
              )}

              {/* ── Tag contact ── */}
              {selectedNode.actionType === 'tag_contact' && (
                <>
                  <F label="Contact to tag" hint="Email or CRM ID to identify the contact.">
                    <input value={selectedNode.config?.contactId || ''} onChange={e => updateConfig('contactId', e.target.value)} placeholder="{{email}} or {{contactId}}" style={S.inp} />
                  </F>
                  <F label="Tags to add" hint="Comma-separated tags to apply to the contact.">
                    <input value={selectedNode.config?.tagsToAdd || ''} onChange={e => updateConfig('tagsToAdd', e.target.value)} placeholder="hot-lead, follow-up-needed, vip" style={S.inp} />
                  </F>
                  <F label="Tags to remove (optional)" hint="Comma-separated tags to remove at the same time.">
                    <input value={selectedNode.config?.tagsToRemove || ''} onChange={e => updateConfig('tagsToRemove', e.target.value)} placeholder="cold-lead, unresponsive" style={S.inp} />
                  </F>
                  <F label="Apply to">
                    <select value={selectedNode.config?.tagTarget || 'noctus'} onChange={e => updateConfig('tagTarget', e.target.value)} style={S.sel}>
                      <option value="noctus">Noctus Contacts (built-in)</option>
                      <option value="hubspot">HubSpot CRM</option>
                    </select>
                  </F>
                </>
              )}

              {/* ── Send report ── */}
              {selectedNode.actionType === 'send_report' && (
                <>
                  <F label="Recipients" hint="Email addresses to send the report to. Separate with commas.">
                    <input value={selectedNode.config?.reportTo || ''} onChange={e => updateConfig('reportTo', e.target.value)} placeholder="owner@company.com, team@company.com" style={S.inp} />
                  </F>
                  <F label="Report subject">
                    <input value={selectedNode.config?.reportSubject || ''} onChange={e => updateConfig('reportSubject', e.target.value)} placeholder="Weekly summary — {{timestamp}}" style={S.inp} />
                  </F>
                  <F label="Report content" hint="Use {{variables}} from upstream nodes. AI summary available as {{aiSummary}}.">
                    <textarea value={selectedNode.config?.reportBody || ''} onChange={e => updateConfig('reportBody', e.target.value)}
                      placeholder={"Here's your weekly report:\n\n{{aiSummary}}\n\nTotal processed: {{count}}\nPeriod: {{startDate}} – {{endDate}}"} rows={5} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                  <F label="Format">
                    <select value={selectedNode.config?.reportFormat || 'email'} onChange={e => updateConfig('reportFormat', e.target.value)} style={S.sel}>
                      <option value="email">Plain email</option>
                      <option value="html">HTML formatted email</option>
                    </select>
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>Requires Gmail connection to send from your address.</div>
                </>
              )}

              {/* ── MCP tool call ── */}
              {selectedNode.actionType === 'mcp' && (
                <>
                  <F label="Tool" hint="Choose a built-in tool (no setup needed), or discover tools from a custom MCP server below.">
                    <select value={selectedNode.config?.tool || ''} onChange={e => updateConfig('tool', e.target.value)} style={S.sel}>
                      <option value="">Select a tool…</option>
                      <optgroup label="Built-in (no server needed)">
                        <option value="web_search">web_search</option>
                        <option value="web_fetch">web_fetch</option>
                        <option value="extract_content">extract_content</option>
                        <option value="rss_fetch">rss_fetch</option>
                      </optgroup>
                      {mcpTools.filter(t => !t.builtin && !t.error).length > 0 && (
                        <optgroup label="From server">
                          {mcpTools.filter(t => !t.builtin && !t.error).map(t => (
                            <option key={t.name} value={t.name}>{t.name}</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </F>
                  <F label="MCP server URL (optional)" hint="Leave blank to use only built-in tools. Point at any MCP server exposing tools over JSON-RPC 2.0.">
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input value={selectedNode.config?.serverUrl || ''} onChange={e => updateConfig('serverUrl', e.target.value)}
                        placeholder="https://mcp.example.com" style={{ ...S.inp, flex: 1 }} />
                      <button onClick={() => discoverMcpTools(selectedNode.config?.serverUrl)} disabled={mcpLoading}
                        style={{ padding: '7px 10px', borderRadius: 7, border: '1px solid #1a1a1a', background: 'var(--n-card2)', color: mcpLoading ? 'var(--n-ink-7)' : 'var(--n-ink-4)', cursor: mcpLoading ? 'default' : 'pointer', fontSize: 10, fontFamily: 'inherit', flexShrink: 0, whiteSpace: 'nowrap' }}>
                        {mcpLoading ? '…' : 'Discover'}
                      </button>
                    </div>
                  </F>
                  {mcpError && <div style={{ fontSize: 9, color: '#f06060', marginTop: -6, marginBottom: 10 }}>{mcpError}</div>}
                  <F label="Arguments (JSON)" hint={'Passed to the tool. Use {{variable}} for values from upstream nodes, e.g. {"query": "{{topic}}"}.'}>
                    <textarea
                      key={selectedNode.id}
                      defaultValue={JSON.stringify(selectedNode.config?.args || {}, null, 2)}
                      onBlur={e => {
                        try { updateConfig('args', JSON.parse(e.target.value || '{}')); }
                        catch { toast.error('Arguments must be valid JSON'); }
                      }}
                      rows={5} spellCheck={false}
                      style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6, fontFamily: 'monospace', fontSize: 10 }}
                    />
                  </F>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>
                    Built-in tools need zero setup. A server URL calls any external MCP server (Notion, GitHub, Slack, etc. all ship official ones) via JSON-RPC instead.
                  </div>
                </>
              )}

              {/* ── Accounting ── */}
              {selectedNode.actionType === 'accounting' && (
                <>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e', marginBottom: 10 }}>
                    Posts to your connected accounting platform (QuickBooks or Xero). Requires an Accounting connection in Settings → Integrations — until then this step logs a note instead of posting.
                  </div>
                  <F label="Memo / description" hint="Optional note attached to the accounting entry.">
                    <input value={selectedNode.config?.memo || ''} onChange={e => updateConfig('memo', e.target.value)} placeholder="e.g. Auto-logged from invoice automation" style={S.inp} />
                  </F>
                </>
              )}

              {/* ── Phone (legacy SMS alias) ── */}
              {selectedNode.actionType === 'phone' && (
                <>
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.6, padding: '8px 10px', background: 'var(--n-raised)', borderRadius: 7, border: '1px solid #1e1e1e', marginBottom: 10 }}>
                    Legacy action — sends an SMS the same way "Send SMS" does. Prefer Send SMS for new workflows.
                  </div>
                  <F label="Recipients" hint="One number per line. Use {{callerNumber}} to reply to the caller.">
                    <textarea value={selectedNode.config?.to || ''} onChange={e => updateConfig('to', e.target.value)}
                      placeholder={"{{callerNumber}}\n+15551234567"} rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.8 }} />
                  </F>
                  <F label="Message">
                    <textarea value={selectedNode.config?.body || ''} onChange={e => updateConfig('body', e.target.value)}
                      placeholder="Hi {{name}}, thanks for reaching out!" rows={3} style={{ ...S.inp, resize: 'vertical', lineHeight: 1.6 }} />
                  </F>
                </>
              )}

              {/* ── Sub-agent call ── */}
              {selectedNode.actionType === 'agent' && (
                <>
                  <F label="Target agent" hint="Which of your installed agents should this step call? Its full workflow runs synchronously and the result flows back into this one.">
                    <select value={selectedNode.config?.agentInstanceId || ''} onChange={e => updateConfig('agentInstanceId', e.target.value)} style={S.sel}>
                      <option value="">Select an agent…</option>
                      {subAgents.map(a => <option key={a.instanceId} value={a.instanceId}>{a.title}</option>)}
                    </select>
                  </F>
                  {subAgents.length === 0 && (
                    <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5 }}>No other installed agents found to call. Install one from the Marketplace first.</div>
                  )}
                  <div style={{ fontSize: 9, color: 'var(--n-ink-6)', lineHeight: 1.5, marginTop: 6 }}>
                    The target agent's most recent AI text output becomes available downstream, as <code style={{ fontFamily: 'monospace' }}>{'{{parentOutput}}'}</code>. Nesting depth is capped to prevent runaway loops.
                  </div>
                </>
              )}
            </div>
          )}

          {/* ─ Connections out ─ */}
          <div style={{ height: 1, background: '#1c1c1c' }} />
          <div style={{ padding: 14 }}>
            <div style={{ fontSize: 9, color: 'var(--n-ink-5)', fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', marginBottom: 8 }}>
              Connections out {selectedNode.type === 'condition' && outEdges.length > 0 && '(your Yes/No branches)'}
            </div>
            {outEdges.length === 0
              ? <div style={{ fontSize: 10, color: 'var(--n-ink-7)' }}>None — click the white dot on the node's right edge to draw one.</div>
              : (
                <>
                  <div style={{ fontSize: 9, color: '#3a3a3a', marginBottom: 6 }}>Click the × to remove a branch.</div>
                  {outEdges.map(e => {
                    const toN = nodes.find(n => n.id === e.to);
                    const lc = pillColor(e.label);
                    return (
                      <div key={e.idx} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 7px', borderRadius: 6, background: 'var(--n-raised)', marginBottom: 3 }}>
                        {e.label && <span style={{ fontSize: 9, fontWeight: 700, color: lc.fg, padding: '1px 6px', background: lc.bg, border: `1px solid ${lc.stroke}`, borderRadius: 8, flexShrink: 0 }}>{e.label}</span>}
                        <span style={{ fontSize: 10, color: 'var(--n-ink-6)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>→ {toN?.label || '?'}</span>
                        <button onClick={() => deleteEdge(e.idx)}
                          style={{ background: 'none', border: 'none', color: '#3a3a3a', cursor: 'pointer', fontSize: 14, padding: 0, lineHeight: 1, flexShrink: 0 }}
                          onMouseOver={e => e.currentTarget.style.color = '#f06060'} onMouseOut={e => e.currentTarget.style.color = '#3a3a3a'}>×</button>
                      </div>
                    );
                  })}
                </>
              )}
          </div>
        </div>
      )}

      <style>{`
        select option, select optgroup { background: #1a1a1a; color: #ccc; }
        textarea, input { scrollbar-width: thin; scrollbar-color: #1a1a1a transparent; }
      `}</style>
    </div>
  );
});

export default NodeEditor;

const aiPlaceholder = `You are the AI receptionist for [Business Name]. When a call comes in, greet the caller warmly by name if available, otherwise say "Hi, thanks for calling!". Ask how you can help, then answer their question using the uploaded FAQ. Keep responses short and friendly.

Variables you can use: {{callerNumber}} {{callerName}} {{text}} {{name}} {{email}}`;

const loopPlaceholder = `Answer the caller's questions one at a time. Use the FAQ document for accurate answers. Keep responses under 2 sentences and always end by asking if there's anything else you can help with.

The loop ends when the caller has no more questions or asks to book.`;
