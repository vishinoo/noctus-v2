/**
 * Real integration handlers.
 *
 * Each handler receives:
 *   - node: the workflow node being executed { id, type, label, config }
 *   - context: accumulated data from previous nodes { triggerPayload, [nodeId]: output, ... }
 *   - credentials: decrypted user credentials map { phone: {...}, email: {...}, slack: {...}, ... }
 *
 * Returns an output object that gets merged into context under the node's id.
 */

import twilio from 'twilio';
import nodemailer from 'nodemailer';
import { google } from 'googleapis';
import { WebClient as SlackClient } from '@slack/web-api';
import Anthropic from '@anthropic-ai/sdk';
import { recordUsage, meterUid } from '../billing/meter.js';
import { modelFor } from '../billing/gate.js';
import OpenAI from 'openai';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { readMemory, writeMemory, listMemory } from '../data/memory.js';
import { callMcpTool, safeGet } from './mcp.js';

// ---- AI NODE ----

const OLLAMA_BASE  = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL    || 'llama3.2';
const GROQ_MODEL   = process.env.GROQ_MODEL      || 'openai/gpt-oss-120b';

// Simple prompt types can use a smaller/cheaper model; complex ones need 70B
const SIMPLE_PROMPT_TYPES = new Set([
  'classify', 'route', 'filter', 'financial_filter', 'brand_sentiment',
  'meeting_actions', 'price_extract', 'market_signals',
]);

function isSimpleTask(node) {
  return SIMPLE_PROMPT_TYPES.has(node.config?.promptType) ||
         (node.config?.model === 'fast');
}

async function callOpenAICompat(baseURL, apiKey, model, prompt, maxTokens = 1024, effort = 'low') {
  const clientOpts = { apiKey };
  if (baseURL) clientOpts.baseURL = baseURL;
  const client = new OpenAI(clientOpts);
  // Groq's free tier counts prompt + max_tokens against 8,000 tokens a minute; asking for
  // more fails the call (413) and drops the run to a weaker fallback. Fit the budget.
  if (/groq\.com/.test(baseURL || '')) {
    const promptTokens = Math.ceil(String(prompt).length / 3.3);
    maxTokens = Math.max(1200, Math.min(maxTokens, (Number(process.env.GROQ_TPM) || 8000) - promptTokens - 200));
    // Thinking harder only helps when there's room left for the answer too.
    if (effort !== 'low' && maxTokens < 5000) effort = 'low';
  }
  const completion = await client.chat.completions.create({
    model,
    messages: [{ role: 'user', content: prompt }],
    max_tokens: maxTokens,
    // gpt-oss thinks before answering and its thinking is billed as output. Low
    // effort by default; an app agent's main step asks for medium (config.reasoning),
    // because plans and analysis came out visibly shallow on low.
    ...(/gpt-oss/.test(model) ? { reasoning_effort: ['low', 'medium', 'high'].includes(effort) ? effort : 'low' } : {}),
  });
  // Charged to whoever's action this is (Backend/billing/meter.js): Groq and Gemini
  // at their own prices; the rarer backups at Groq's rate.
  recordUsage({ provider: /groq\.com/.test(baseURL || '') ? 'groq' : /googleapis\.com/.test(baseURL || '') ? 'gemini' : 'fallback', model, usage: completion.usage });
  const text = completion.choices[0]?.message?.content || '';
  // Thinking can use the whole budget and leave no answer: try once more, thinking less.
  const cut = completion.choices[0]?.finish_reason === 'length' && text.length < 1500;
  if ((!text.trim() || cut) && /gpt-oss/.test(model) && effort && effort !== 'low') {
    console.warn(`[integrations] ${model} returned nothing at ${effort} effort (finish: ${completion.choices[0]?.finish_reason}); retrying at low`);
    return callOpenAICompat(baseURL, apiKey, model, prompt, maxTokens, 'low');
  }
  return text;
}

// Same provider cascade as runAiNode, but for short, standalone completions
// (condition evaluation) that shouldn't carry the company/knowledge-base
// context a real AI step gets — those prompts are self-contained already.
async function getAiCompletion(prompt) {
  if (process.env.GROQ_API_KEY) {
    try {
      const text = await callOpenAICompat('https://api.groq.com/openai/v1', process.env.GROQ_API_KEY, 'openai/gpt-oss-20b', prompt);
      return { text, model: 'groq:openai/gpt-oss-20b' };
    } catch (e) { console.warn('[integrations] Groq (condition) error:', e.message); }
  }
  if (process.env.CEREBRAS_API_KEY) {
    try {
      const text = await callOpenAICompat('https://api.cerebras.ai/v1', process.env.CEREBRAS_API_KEY, 'llama3.1-8b', prompt);
      return { text, model: 'cerebras:llama3.1-8b' };
    } catch (e) { console.warn('[integrations] Cerebras (condition) error:', e.message); }
  }
  if (process.env.TOGETHER_API_KEY) {
    try {
      const text = await callOpenAICompat('https://api.together.xyz/v1', process.env.TOGETHER_API_KEY, 'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo', prompt);
      return { text, model: 'together:llama-3.1-8b' };
    } catch (e) { console.warn('[integrations] Together AI (condition) error:', e.message); }
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const msg = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 40,
      messages: [{ role: 'user', content: prompt }],
    });
    recordUsage({ provider: 'fallback', model: 'claude-haiku-4-5', usage: msg.usage });
    return { text: msg.content[0]?.text || '', model: 'claude-haiku' };
  }
  if (process.env.OPENAI_API_KEY) {
    const text = await callOpenAICompat(null, process.env.OPENAI_API_KEY, 'gpt-4o-mini', prompt);
    return { text, model: 'gpt-4o-mini' };
  }
  try {
    const resp = await axios.post(`${OLLAMA_BASE}/api/generate`, { model: OLLAMA_MODEL, prompt, stream: false }, { timeout: 25000 });
    return { text: resp.data?.response || '', model: `ollama:${OLLAMA_MODEL}` };
  } catch (ollamaErr) {
    const isOffline = ollamaErr.code === 'ECONNREFUSED' || ollamaErr.code === 'ECONNRESET' || ollamaErr.code === 'ETIMEDOUT';
    if (!isOffline) console.warn('[integrations] Ollama (condition) error:', ollamaErr.message);
  }
  return { text: '', model: 'none' };
}

function extractKnowledge(context, node) {
  const mem = context.__memory;
  if (!mem || typeof mem !== 'object') return '';
  let fileKeys = Object.keys(mem).filter(k => k.startsWith('__file__:'));
  if (!fileKeys.length) return '';
  // node.config.knowledgeDoc holds the file's id (empty/unset = "all files").
  const selectedDoc = node?.config?.knowledgeDoc;
  let scoped = selectedDoc ? fileKeys.filter(k => k.split(':')[1] === selectedDoc) : [];
  // A [[filename]] mention typed into the instructions text always pulls that
  // file in too, even if the dropdown above points elsewhere or is unset —
  // it's an explicit, inline ask from whoever wrote the prompt.
  // Case-insensitive: the mention picker always inserts the exact stored
  // filename, but this also has to tolerate anyone typing "[[...]]" by hand.
  const mentioned = [...(node?.config?.script || '').matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1].toLowerCase());
  if (mentioned.length) {
    const byName = fileKeys.filter(k => mentioned.includes(k.split(':').slice(2).join(':').toLowerCase()));
    scoped = [...new Set([...scoped, ...byName])];
  }
  if (scoped.length) fileKeys = scoped;
  // Per-file budget, and a total cap so many uploads can't flood the prompt.
  // App agents raise the per-file budget (config.knowledgeChars); legacy
  // nodes keep the old 4,000.
  const perFile = Math.min(Number(node?.config?.knowledgeChars) || 4000, 20000);
  let budget = Math.max(perFile, Number(node?.config?.knowledgeTotal) || 16000);
  const sections = [];
  for (const k of fileKeys) {
    if (budget <= 0) break;
    const name    = k.split(':').slice(2).join(':');
    const content = typeof mem[k] === 'string' ? mem[k] : JSON.stringify(mem[k]);
    const take = content.slice(0, Math.min(perFile, budget));
    budget -= take.length;
    sections.push(`--- ${name} ---\n${take}`);
  }
  return `\n\n[Agent Knowledge]\n${sections.join('\n\n')}`;
}

function extractCompanyContext(company) {
  if (!company || !(company.name || company.industry)) return '';
  const lines = ['You are working for the following business:'];
  if (company.name)           lines.push(`Company: ${company.name}`);
  if (company.industry)       lines.push(`Industry: ${company.industry}`);
  if (company.serviceArea)    lines.push(`Service area: ${company.serviceArea}`);
  if (company.avgJobValue)    lines.push(`Average job value: $${company.avgJobValue}`);
  if (company.targetCustomer) lines.push(`Target customer: ${company.targetCustomer}`);
  if (company.description)    lines.push(`About: ${company.description}`);
  if (company.services?.length) lines.push(`Services offered: ${company.services.map(s => s.name || s).join(', ')}`);
  lines.push('Always tailor your response to this specific business context.\n');
  return lines.join('\n') + '\n';
}

export async function runAiNode(node, context, credentials) {
  const companyCtx = extractCompanyContext(context.__company);
  const prompt = companyCtx + buildAiPrompt(node, context) + extractKnowledge(context, node);
  const simple = isSimpleTask(node);
  // Long-form outputs (memos, exams, briefings) need more room than a one-line
  // classification. App agents set this; everything else keeps the old cap.
  const maxTokens = Math.min(Number(node.config?.maxTokens) || 1024, 8000);

  // 0. An explicitly chosen Claude model (app agent Settings → Model) goes
  //    first when an Anthropic key is present; otherwise the cascade below
  //    answers as before, so picking a model never breaks a run.
  // A premium model the user's plan doesn't include runs on Auto instead
  // (e.g. an app added from Explore that its author set to Opus).
  const picked = node.config?.model;
  const chosen = picked && /^claude-/.test(picked) ? await modelFor(meterUid(), picked) : picked;
  if (chosen && /^claude-/.test(chosen) && process.env.ANTHROPIC_API_KEY) {
    try {
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      const msg = await client.messages.create({
        model: chosen, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }],
      });
      recordUsage({ provider: 'anthropic', model: chosen, usage: msg.usage });
      return { text: msg.content[0]?.text || '', model: chosen, nodeLabel: node.label };
    } catch (e) {
      console.warn(`[integrations] ${chosen} error, falling back:`, e.message);
    }
  }

  // 0b. An expert agent (trade construction, risk, research synthesis: the builder marks them)
  //     runs on the strongest model there is. Plans without it (Free) run on the cascade below.
  if (node.config?.expert && process.env.GEMINI_API_KEY) {
    const want = process.env.GEMINI_MODEL_EXPERT || 'gemini-pro-latest';
    if (await modelFor(meterUid(), 'gemini-pro').catch(() => null)) {
      try {
        // A thinking model: its thinking shares the budget, so it gets room to answer after.
        const text = await callOpenAICompat('https://generativelanguage.googleapis.com/v1beta/openai', process.env.GEMINI_API_KEY, want, prompt, 32000);
        if (text.trim()) return { text, model: `gemini:${want}`, nodeLabel: node.label };
      } catch (e) { console.warn(`[integrations] ${want} (expert) error, falling back:`, e.message); }
    }
  }

  let groqLimited = false;
  // A deep job (an app agent's main step) that can't fit Groq's per-minute budget with room to
  // answer goes to the roomier Gemini model first, instead of being cut off half-way.
  const deep = ['medium', 'high'].includes(node.config?.reasoning);
  if (deep && process.env.GEMINI_API_KEY && Math.ceil(prompt.length / 3.3) + Math.max(maxTokens, 5000) > (Number(process.env.GROQ_TPM) || 8000)) {
    const model = process.env.GEMINI_MODEL_DEEP || 'gemini-flash-latest';
    try {
      const text = await callOpenAICompat('https://generativelanguage.googleapis.com/v1beta/openai', process.env.GEMINI_API_KEY, model, prompt, 16000);
      if (text.trim()) return { text, model: `gemini:${model}`, nodeLabel: node.label };
    } catch (e) { console.warn('[integrations] Gemini (deep) error, trying Groq:', e.message); }
  }
  // 1. Groq — free tier (14,400 req/day), OpenAI's open-weight GPT-OSS models
  if (process.env.GROQ_API_KEY) {
    const model = simple ? 'openai/gpt-oss-20b' : GROQ_MODEL;
    try {
      const text = await callOpenAICompat('https://api.groq.com/openai/v1', process.env.GROQ_API_KEY, model, prompt, maxTokens, node.config?.reasoning);
      return { text, model: `groq:${model}`, nodeLabel: node.label };
    } catch (e) {
      console.warn('[integrations] Groq error:', e.message);
      if (/429|rate limit/i.test(e.message)) groqLimited = true;
    }
  }

  // 1b. Gemini (OpenAI-compatible endpoint) — the fallback when Groq is at its limit or down.
  let limited = false;
  if (process.env.GEMINI_API_KEY) {
    // An app agent's main step (reasoning: medium) gets the full Flash model, not the lite default.
    const model = node.config?.reasoning === 'medium' || node.config?.reasoning === 'high'
      ? (process.env.GEMINI_MODEL_DEEP || 'gemini-flash-latest') : (process.env.GEMINI_MODEL || 'gemini-2.5-flash');
    try {
      // Gemini's limits are roomy; a thinking model needs space for its answer after it thinks.
      const text = await callOpenAICompat('https://generativelanguage.googleapis.com/v1beta/openai', process.env.GEMINI_API_KEY, model, prompt, Math.max(maxTokens, /latest|pro|3\.\d-flash$/.test(model) ? 16000 : 4096));
      return { text, model: `gemini:${model}`, nodeLabel: node.label };
    } catch (e) {
      if (/429|rate|quota/i.test(e.message)) limited = true;
      console.warn('[integrations] Gemini error:', e.message);
    }
  }

  // 2. Cerebras — free tier (1M tokens/day), fastest inference (wafer chips), same Llama models
  if (process.env.CEREBRAS_API_KEY) {
    const model = simple ? 'llama3.1-8b' : 'llama-3.3-70b';
    try {
      const text = await callOpenAICompat('https://api.cerebras.ai/v1', process.env.CEREBRAS_API_KEY, model, prompt, maxTokens);
      return { text, model: `cerebras:${model}`, nodeLabel: node.label };
    } catch (e) {
      console.warn('[integrations] Cerebras error:', e.message);
    }
  }

  // 3. Together AI — cheapest paid ($0.10/1M for 8B, $0.90/1M for 70B), hosts open-source models
  if (process.env.TOGETHER_API_KEY) {
    const model = simple
      ? 'meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo'
      : 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo';
    try {
      const text = await callOpenAICompat('https://api.together.xyz/v1', process.env.TOGETHER_API_KEY, model, prompt, maxTokens);
      return { text, model: `together:${model.split('/').pop()}`, nodeLabel: node.label };
    } catch (e) {
      console.warn('[integrations] Together AI error:', e.message);
    }
  }

  // 4. Anthropic Claude Haiku (best quality-per-dollar on paid)
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const msg = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }],
    });
    recordUsage({ provider: 'fallback', model: 'claude-haiku-4-5', usage: msg.usage });
    const text = msg.content[0]?.text || '';
    return { text, model: 'claude-haiku', nodeLabel: node.label };
  }

  // 5. OpenAI GPT-4o mini (paid fallback)
  if (process.env.OPENAI_API_KEY) {
    const text = await callOpenAICompat(null, process.env.OPENAI_API_KEY, 'gpt-4o-mini', prompt, maxTokens);
    return { text, model: 'gpt-4o-mini', nodeLabel: node.label };
  }

  // 6. Ollama — local dev only (not suitable for production SaaS)
  try {
    const resp = await axios.post(
      `${OLLAMA_BASE}/api/generate`,
      { model: OLLAMA_MODEL, prompt, stream: false },
      { timeout: 25000 }
    );
    const text = resp.data?.response || '';
    return { text, model: `ollama:${OLLAMA_MODEL}`, nodeLabel: node.label };
  } catch (ollamaErr) {
    const isOffline = ollamaErr.code === 'ECONNREFUSED' || ollamaErr.code === 'ECONNRESET' || ollamaErr.code === 'ETIMEDOUT';
    if (!isOffline) console.warn('[integrations] Ollama error:', ollamaErr.message);
  }

  // Every provider there is failed: say why, so the output doesn't look like a real answer.
  const configured = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'TOGETHER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].some(k => process.env[k]);
  if (configured) {
    throw Object.assign(new Error(groqLimited || limited
      ? 'The AI is at its usage limit right now. Try again in a few minutes.'
      : 'The AI didn’t answer. Try again in a moment.'), { aiUnavailable: true });
  }
  return {
    text: '[No AI configured — set GROQ_API_KEY (free at console.groq.com)]',
    model: 'none',
    nodeLabel: node.label,
  };
}

// Flatten all context values into a single object for {{variable}} substitution.
// trigger payload fields are available directly; node outputs are available as nodeId.field.
function collectVars(context) {
  const vars = { ...(context.triggerPayload || {}) };
  for (const [key, val] of Object.entries(context)) {
    if (key === 'triggerPayload' || key === '__uid') continue;
    if (val && typeof val === 'object') {
      Object.assign(vars, val);        // flat: {{text}}, {{email}}, etc.
      vars[key] = val;                 // namespaced: {{nodeId.text}}, etc.
    }
  }
  return vars;
}

// Apply {{variable}} substitution to any string field using the current execution context.
function resolveVars(template, context) {
  if (!template || typeof template !== 'string') return template;
  const vars = collectVars(context);
  return template.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_, path) => {
    const val = path.split('.').reduce((o, k) => (o?.[k] !== undefined ? o[k] : undefined), vars);
    return val !== undefined ? String(val) : `[${path}]`;
  });
}

// Builds the LLM prompt from node.promptType (explicit) or falls back to label inference.
// If node.config.script is set, it overrides the promptType — the script IS the instruction.
function buildAiPrompt(node, context) {
  const trigger = context.triggerPayload || {};

  // ── Script-driven mode ───────────────────────────────────────────────────────
  // When the user writes a script/instructions in the node, that becomes the AI's job.
  // {{variable}} placeholders are substituted from trigger payload and previous node outputs.
  if (node.config?.script?.trim()) {
    const vars = collectVars(context);
    const instruction = node.config.script.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_, key) => {
      const val = key.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), vars);
      return val !== undefined ? String(val) : `[${key}]`;
    });
    // The request goes last, on its own: buried in the context JSON after long
    // standing instructions, models do their usual job instead of what was asked.
    const ask = typeof trigger.request === 'string' && trigger.request.trim() ? `\n\nTHE REQUEST TO DO NOW (it comes first; your standing instructions say how to do it well):\n${trigger.request.trim()}` : '';
    return `${instruction}\n\nContext data:\n${JSON.stringify(trigger, null, 2)}${ask}`;
  }

  // ── PromptType-driven mode (used when no custom script is set) ────────────────
  const promptType = node.promptType ?? inferPromptType(node.label);
  if (!node.promptType) {
    console.warn(`[integrations] AI node "${node.label}" missing promptType — inferred "${promptType}".`);
  }

  switch (promptType) {
    case 'qualify_lead':
      return `You are a lead qualification AI. Given this lead data, determine if they are a good prospect (reply with JSON: {"qualified": true/false, "reason": "..."}). Lead data: ${JSON.stringify(trigger)}`;
    case 'extract_invoice':
      return `Extract structured invoice data from this email content and return JSON with fields: vendor, amount, dueDate, invoiceNumber. Content: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'classify_intent':
      return `Classify this customer support message as either "simple" (can be auto-replied) or "complex" (needs human). Return JSON: {"intent": "simple"|"complex", "category": "..."}. Message: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'generate_offer':
      return `Write a compelling cart recovery email offering a discount. Cart contents: ${JSON.stringify(trigger)}. Be friendly, concise, and include a 10% discount code. Return just the email body text.`;
    case 'analyze_sentiment':
      return `Analyze the sentiment of this review and return JSON: {"sentiment": "positive"|"negative"|"neutral", "score": 1-5, "keyPoints": [...]}. Review: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'draft_response': {
      const sentiment = context[Object.keys(context).find(k => context[k]?.sentiment)] || {};
      return `Write a professional, empathetic response to this ${sentiment.sentiment || ''} review. Keep it under 3 sentences. Review: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    }
    case 'detect_changes':
      return `Compare these two versions of competitor content and identify significant changes. Return JSON: {"changesFound": true/false, "changes": ["..."]}. Previous: ${JSON.stringify(context.previous || {})}. Current: ${JSON.stringify(trigger)}`;
    case 'generate_content':
      return `Generate engaging social media content based on: ${JSON.stringify(trigger)}. Return JSON with keys: twitter (280 chars), linkedin (500 chars), instagram (200 chars).`;
    case 'generate_insights':
      return `Analyze this business data and write a concise weekly insights report (3-5 bullet points). Data: ${JSON.stringify(trigger)}. Return plain text suitable for an email.`;
    case 'auto_reply':
      return `Write a helpful, professional auto-reply to this customer support request. Be concise. Request: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'tweet_thread':
      return `Turn this content into a compelling Twitter/X thread. Return JSON: {"tweets": ["tweet1", "tweet2", ...]}. Content: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'linkedin_post':
      return `Rewrite this content as a professional LinkedIn post (max 500 chars). Content: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'newsletter':
      return `Transform this content into a newsletter section with a heading and 2-3 paragraphs. Content: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'shorts_script':
      return `Write a 60-second YouTube Shorts script based on this content. Include hook, main points, and CTA. Content: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'parse_content':
      return `Extract the key ideas, quotes, and facts from this content as JSON: {"keyIdeas": [...], "quotes": [...], "facts": [...]}. Content: ${trigger.body || trigger.text || JSON.stringify(trigger)}`;
    case 'chat_response': {
      const hist = trigger.history || '';
      const script = trigger.script || '';
      return `You are a helpful business assistant. ${script ? `Your instructions: ${script}\n\n` : ''}Conversation so far:\n${hist}\n\nCustomer's latest message: ${trigger.text || ''}\n\nReply naturally and helpfully in one or two sentences.`;
    }
    case 'receptionist_greet':
      return `You are a friendly AI receptionist. A customer just called or messaged. Their message or caller info: ${JSON.stringify(trigger)}. Greet them warmly, find out what they need (appointment, quote, support, or other), and return JSON: {"greeting": "your warm reply", "intent": "appointment|quote|support|other", "name": "if mentioned or null"}. Keep the greeting under 2 sentences.`;
    case 'lead_followup_message': {
      const biz = trigger.businessType || trigger.industry || 'your business';
      return `Write a warm, personal follow-up message to a lead who enquired about ${biz}. Their details: ${JSON.stringify(trigger)}. The message should feel human, mention their specific interest, and ask one clear question to move the conversation forward. Return plain text (SMS-friendly, under 160 characters if possible).`;
    }
    case 'booking_response': {
      const slots = trigger.availableSlots || ['tomorrow at 10am', 'tomorrow at 2pm', 'Thursday at 11am'];
      return `You are a booking assistant. A customer wants to book an appointment. Their message: "${trigger.text || trigger.body || ''}". Available slots: ${slots.join(', ')}. Reply naturally offering those slots and asking which works. Return JSON: {"reply": "your message", "wantsBooking": true|false}.`;
    }
    case 'invoice_reminder': {
      const days = trigger.daysOverdue || 0;
      const tone = days > 30 ? 'firm but professional' : days > 14 ? 'politely persistent' : 'friendly';
      return `Write a ${tone} payment reminder email. Invoice details: amount ${trigger.amount || 'outstanding'}, due ${trigger.dueDate || 'recently'}, invoice #${trigger.invoiceNumber || 'N/A'}, client ${trigger.clientName || 'valued client'}. ${days > 0 ? `It is ${days} days overdue.` : ''} Return just the email body text (no subject line).`;
    }
    case 'review_request': {
      const service = trigger.serviceType || trigger.appointmentType || 'your recent service';
      const name = trigger.customerName || trigger.name || 'there';
      return `Write a short, genuine SMS asking ${name} to leave a Google review after ${service}. It must feel personal, not spammy. Include a placeholder [REVIEW_LINK] for the Google review URL. Under 160 characters. Return just the message text.`;
    }
    case 'email_classify':
      return `Classify this email and return JSON: {"emailType": "urgent"|"sales"|"support"|"newsletter"|"other", "summary": "one sentence", "requiresReply": true|false, "priority": "high"|"medium"|"low"}. Email subject: "${trigger.subject || ''}". Email body: ${(trigger.body || trigger.text || JSON.stringify(trigger)).slice(0, 800)}`;
    case 'email_draft_reply': {
      const classification = context[Object.keys(context).find(k => context[k]?.emailType)] || {};
      return `Draft a professional, concise reply to this email. Context: ${classification.summary || ''}. Original email: "${trigger.body || trigger.text || JSON.stringify(trigger)}". Write only the reply body — no subject, no salutation headers. Keep it under 150 words.`;
    }
    case 'proposal_draft': {
      const company = trigger.companyName || trigger.name || 'your company';
      const need = trigger.projectDescription || trigger.need || trigger.body || JSON.stringify(trigger);
      return `Write a professional business proposal for ${company}. Their requirement: ${need}. Structure it as: 1) Understanding of the brief, 2) Proposed approach (3 bullet points), 3) Timeline, 4) Investment (use placeholder [PRICE]). Keep it concise — max 400 words. Return plain text formatted for email.`;
    }
    case 'knowledge_answer': {
      const kb = trigger.knowledgeBase || context.knowledgeBase || '';
      const question = trigger.text || trigger.question || trigger.body || '';
      return `You are an internal knowledge assistant. Answer this employee question using only the company knowledge base below. If you cannot answer confidently, say so clearly. Return JSON: {"answer": "your answer", "confident": true|false, "sources": ["relevant section names"]}. Knowledge base: ${kb.slice(0, 2000)}. Question: ${question}`;
    }

    // ── Research & Web ───────────────────────────────────────────────────────
    case 'research_synthesis': {
      const searchResults = findInContext(context, ['results', 'items', 'content']);
      const memory = context.__memory || {};
      const topic = trigger.topic || trigger.query || trigger.text || '';
      return `You are a research analyst. Synthesize the following search results and web content into a comprehensive, structured research report on: "${topic}".

Search results: ${JSON.stringify(searchResults).slice(0, 3000)}
Memory from past research: ${JSON.stringify(memory).slice(0, 1000)}

Write a structured report with: Executive Summary (3 sentences), Key Findings (5 bullet points), Implications, and Sources. Use clear headers.`;
    }
    case 'research_key_points': {
      const prev = collectAllText(context);
      return `Extract the 7 most important, non-obvious key points from this research. Return JSON: {"keyPoints": [{"point": "...", "evidence": "...", "importance": "high|medium|low"}]}. Research: ${prev.slice(0, 3000)}`;
    }
    case 'research_report_draft': {
      const analysis = collectAllText(context);
      const topic = trigger.topic || trigger.text || '';
      return `Write a professional research report on "${topic}" using the analysis below. Structure: Title, Executive Summary, Background, Findings (with subheadings), Strategic Implications, Conclusion, Sources. Aim for 600-800 words. Analysis: ${analysis.slice(0, 3000)}`;
    }

    // ── News & Digest ────────────────────────────────────────────────────────
    case 'news_summarize': {
      const items = findInContext(context, ['items', 'results']);
      return `Summarize each of these news items in 1-2 sentences. Extract the core fact and why it matters. Return JSON: {"summaries": [{"title": "...", "summary": "...", "importance": "high|medium|low", "category": "..."}]}. Items: ${JSON.stringify(items).slice(0, 3000)}`;
    }
    case 'news_digest_format': {
      const summaries = findInContext(context, ['summaries', 'results']);
      return `Format these news summaries into a clean daily digest email. Group by category. Use emoji for each section header. Add a 1-sentence "What it means for you" after each story. Return the email body as plain text. Date: ${new Date().toLocaleDateString()}. Summaries: ${JSON.stringify(summaries).slice(0, 3000)}`;
    }

    // ── Blog & SEO ──────────────────────────────────────────────────────────
    case 'blog_outline': {
      const searchData = collectAllText(context);
      const keyword = trigger.keyword || trigger.topic || trigger.title || trigger.text || '';
      return `Create a comprehensive blog post outline for the keyword/topic: "${keyword}". Based on search research: ${searchData.slice(0, 1500)}. Include: title (with primary keyword), meta description, H1-H3 structure (8-12 sections), key points for each section, FAQ section, and internal linking opportunities. Return as structured JSON.`;
    }
    case 'blog_write': {
      const outline = findInContext(context, ['outline', 'structure', 'text']);
      const keyword = trigger.keyword || trigger.topic || trigger.text || '';
      const outlineStr = typeof outline === 'object' ? JSON.stringify(outline) : String(outline || '');
      return `Write a complete, engaging blog post following this outline. Target keyword: "${keyword}". Outline: ${outlineStr.slice(0, 1500)}. Write naturally for humans first, search engines second. Include examples, data points, and actionable advice. 800-1200 words. Return the full article text.`;
    }
    case 'seo_optimize': {
      const content = collectAllText(context);
      return `Optimize this content for SEO while keeping it natural and readable. Return JSON: {"optimizedContent": "...", "title": "...", "metaDescription": "...", "targetKeyword": "...", "readabilityScore": "A|B|C", "changes": ["what was changed and why"]}. Original content: ${content.slice(0, 2000)}`;
    }
    case 'seo_analysis': {
      const content = trigger.content || trigger.text || trigger.body || '';
      const keywords = findInContext(context, ['results', 'keywords']);
      return `Perform an SEO analysis of this content. Return JSON: {"score": 0-100, "primaryKeyword": "...", "keywordDensity": "...", "readability": "...", "issues": ["..."], "opportunities": ["..."]}. Keywords from research: ${JSON.stringify(keywords).slice(0, 500)}. Content: ${content.slice(0, 2000)}`;
    }
    case 'seo_rewrite': {
      const analysis = findInContext(context, ['analysis', 'issues', 'opportunities']);
      const content = trigger.content || trigger.text || trigger.body || '';
      return `Rewrite this content addressing the SEO issues identified. Make it more engaging and keyword-rich while sounding completely natural. Analysis: ${JSON.stringify(analysis).slice(0, 800)}. Original: ${content.slice(0, 2000)}. Return the rewritten content as plain text.`;
    }

    // ── Code Review ─────────────────────────────────────────────────────────
    case 'code_security': {
      const code = trigger.code || trigger.body || trigger.text || '';
      return `Perform a security review of this code. Look for: SQL injection, XSS, authentication flaws, insecure dependencies, secrets in code, OWASP Top 10 issues. Return JSON: {"securityIssues": [{"severity": "critical|high|medium|low", "line": "...", "issue": "...", "fix": "..."}], "overallRisk": "critical|high|medium|low"}. Code: ${code.slice(0, 3000)}`;
    }
    case 'code_logic': {
      const code = trigger.code || trigger.body || trigger.text || '';
      return `Review this code for logic errors, performance issues, and best practice violations. Return JSON: {"logicIssues": [{"line": "...", "issue": "...", "fix": "..."}], "performanceIssues": [...], "suggestions": [...], "positives": [...]}. Code: ${code.slice(0, 3000)}`;
    }
    case 'code_report': {
      const security = findInContext(context, ['securityIssues', 'overallRisk']);
      const logic = findInContext(context, ['logicIssues', 'suggestions']);
      return `Compile this code review into a clear, actionable report for the developer. Prioritize critical issues first. Include a summary score (1-10) and a "Top 3 Things to Fix" section. Security findings: ${JSON.stringify(security).slice(0, 1000)}. Logic findings: ${JSON.stringify(logic).slice(0, 1000)}. Return as formatted plain text.`;
    }

    // ── LinkedIn ────────────────────────────────────────────────────────────
    case 'linkedin_hook': {
      const idea = trigger.idea || trigger.text || trigger.body || '';
      return `Generate 5 different LinkedIn post hooks for this idea/story. A hook is the first 1-2 lines that make people stop scrolling. Use different frameworks: curiosity, controversy, story, statistic, or counter-intuitive statement. Return JSON: {"hooks": ["...", "...", ...]}. Idea: ${idea}`;
    }
    case 'linkedin_ghostwrite': {
      const hook = findInContext(context, ['hooks', 'hook', 'text']);
      const hookStr = Array.isArray(hook) ? hook[0] : (typeof hook === 'string' ? hook : JSON.stringify(hook));
      const idea = trigger.idea || trigger.text || '';
      return `Write a complete LinkedIn post using this hook. The post should: start with the hook, tell a story or share insight, have short punchy paragraphs (1-2 sentences each), build to a key takeaway, end with a question or call to action. 150-250 words. Hook: "${hookStr}". Core idea: ${idea}. Return just the post text.`;
    }
    case 'linkedin_cta': {
      const post = collectAllText(context);
      return `Add 5-8 relevant hashtags and a compelling call-to-action to this LinkedIn post. The CTA should ask a specific question to drive comments. Return JSON: {"finalPost": "full post + CTA", "hashtags": ["#tag", ...]}. Post: ${post.slice(0, 1500)}`;
    }

    // ── Content & Marketing ─────────────────────────────────────────────────
    case 'content_topics': {
      const trends = collectAllText(context);
      const niche = trigger.niche || trigger.topic || trigger.industry || '';
      return `Generate 30 unique content topic ideas for a ${niche} brand, based on current trends. Mix: educational (40%), entertaining (30%), promotional (20%), engagement (10%). Return JSON: {"topics": [{"day": 1, "topic": "...", "type": "educational|entertaining|promotional|engagement", "hook": "...", "format": "video|carousel|text|image"}]}. Trends: ${trends.slice(0, 1000)}`;
    }
    case 'content_calendar': {
      const topics = findInContext(context, ['topics']);
      return `Turn these content topics into a formatted 30-day social media content calendar. Include posting time recommendations, caption starters, and emoji for each day. Return as a clean table format (Day | Topic | Type | Caption Starter | Best Time). Topics: ${JSON.stringify(topics).slice(0, 2000)}`;
    }
    case 'content_polish': {
      const draft = collectAllText(context);
      return `Final edit this content piece. Fix grammar, improve flow, strengthen the opening sentence, tighten the conclusion, and ensure the tone is professional but conversational. Return just the polished text. Draft: ${draft.slice(0, 3000)}`;
    }

    // ── Product Copy ────────────────────────────────────────────────────────
    case 'product_amazon': {
      const specs = trigger.specs || trigger.description || trigger.text || JSON.stringify(trigger);
      return `Write an Amazon product listing with: Title (under 200 chars, keyword-rich), 5 bullet points (benefits first, specs second), and product description (200 words). Product: ${specs}. Return JSON: {"title": "...", "bullets": ["...", ...], "description": "..."}`;
    }
    case 'product_shopify': {
      const specs = trigger.specs || trigger.description || trigger.text || JSON.stringify(trigger);
      return `Write a Shopify product description that sells the transformation/outcome, not just features. Use storytelling, address objections, and end with urgency. 100-150 words. Product: ${specs}. Return plain text.`;
    }
    case 'product_instagram': {
      const specs = trigger.specs || trigger.description || trigger.text || JSON.stringify(trigger);
      return `Write an Instagram product post caption. Include: attention-grabbing first line, product benefit story, social proof mention, CTA, and hashtags. Keep it conversational. Product: ${specs}. Return JSON: {"caption": "...", "hashtags": ["..."]}`;
    }

    // ── Sales & Outreach ────────────────────────────────────────────────────
    case 'cold_email_opener': {
      const research = collectAllText(context);
      const prospect = trigger.name || trigger.company || trigger.email || '';
      return `Write a hyper-personalized cold email opener for ${prospect}. Use specific details from the research below to show you've done your homework. The opener should: reference something specific about them, connect it to a business pain, and flow naturally into a one-line pitch. Under 60 words. Research: ${research.slice(0, 2000)}. Return JSON: {"opener": "...", "subject": "...", "followUp": "2-sentence follow-up for 3 days later"}`;
    }

    // ── Meeting & Productivity ───────────────────────────────────────────────
    case 'meeting_actions': {
      const notes = trigger.body || trigger.text || trigger.notes || '';
      return `Extract all action items from these meeting notes. For each action item identify: who is responsible, what they need to do, and the deadline if mentioned. Return JSON: {"actionItems": [{"owner": "...", "action": "...", "deadline": "...", "priority": "high|medium|low"}], "decisions": ["..."], "openQuestions": ["..."]}. Notes: ${notes.slice(0, 3000)}`;
    }
    case 'meeting_summary': {
      const actions = findInContext(context, ['actionItems', 'decisions']);
      const notes = trigger.body || trigger.text || '';
      return `Write a clean meeting summary from these notes and extracted action items. Include: attendees (if mentioned), key discussion points, decisions made, action items table, and next steps. Keep it concise and scannable. Notes: ${notes.slice(0, 1500)}. Actions: ${JSON.stringify(actions).slice(0, 1000)}. Return as formatted plain text.`;
    }

    // ── Finance & Analytics ──────────────────────────────────────────────────
    case 'financial_filter': {
      const news = collectAllText(context);
      const watchlist = trigger.watchlist || trigger.companies || trigger.tickers || '';
      return `Review these financial news items and filter for high-signal stories relevant to: ${watchlist || 'general market'}. High signal = earnings surprises, CEO changes, M&A, regulatory actions, or macro shifts. Return JSON: {"highSignal": [{"headline": "...", "signal": "...", "relevance": "high|medium", "implication": "..."}], "hasHighSignal": true|false}. News: ${news.slice(0, 3000)}`;
    }
    case 'financial_brief': {
      const signals = findInContext(context, ['highSignal', 'signals']);
      return `Write a concise daily financial brief based on these market signals. Format: 📊 Today's Brief (date), then 3-5 bullet points with the key market move, what drove it, and the implication for investors/operators. Keep each bullet under 50 words. Signals: ${JSON.stringify(signals).slice(0, 2000)}. Return as plain text.`;
    }
    case 'data_trends': {
      const data = trigger.data || collectAllText(context);
      const prior = findInContext(context, ['memories']);
      const priorNote = prior ? ` Prior period data (for comparison, if relevant): ${JSON.stringify(prior).slice(0, 1500)}.` : '';
      return `Analyze this spreadsheet data and identify the top 3-5 trends. Look for: growth trajectories, seasonal patterns, outliers, correlations between columns.${priorNote} Return JSON: {"trends": [{"name": "...", "description": "...", "evidence": "...", "implication": "..."}], "topMetric": "...", "period": "..."}. Data: ${String(data).slice(0, 3000)}`;
    }
    case 'data_anomalies': {
      const data = trigger.data || collectAllText(context);
      return `Find anomalies and outliers in this data that warrant attention. An anomaly is anything outside the expected range or trend. Return JSON: {"anomalies": [{"metric": "...", "value": "...", "expected": "...", "severity": "high|medium|low", "possibleCause": "..."}], "hasAnomalies": true|false}. Data: ${String(data).slice(0, 3000)}`;
    }
    case 'data_report': {
      const trends = findInContext(context, ['trends', 'topMetric']);
      const anomalies = findInContext(context, ['anomalies', 'hasAnomalies']);
      return `Write an executive data summary report. Include: Key Metrics at a Glance, Top Trends (3 bullets), Anomalies/Alerts (if any), and Recommended Actions (2-3 bullets). Keep it to one page. Trends: ${JSON.stringify(trends).slice(0, 1000)}. Anomalies: ${JSON.stringify(anomalies).slice(0, 1000)}. Return as formatted plain text.`;
    }

    // ── CRM & Contacts ───────────────────────────────────────────────────────
    case 'contact_enrich': {
      const research = collectAllText(context);
      const contact = trigger;
      return `Extract structured information about this business contact from the web research below. Return JSON: {"company": "...", "industry": "...", "companySize": "...", "role": "...", "linkedinUrl": "...", "recentNews": "...", "talkingPoints": ["...", "...", "..."], "suggestedApproach": "..."}. Contact: ${JSON.stringify(contact)}. Research: ${research.slice(0, 2000)}`;
    }

    // ── Brand & Sentiment ────────────────────────────────────────────────────
    case 'brand_sentiment': {
      const mentions = collectAllText(context);
      const pastSentiment = context.__memory?.sentiment || null;
      const brand = trigger.brand || trigger.company || '';
      return `Analyze these web mentions of "${brand}" for sentiment. Compare to historical data if available. Return JSON: {"overallSentiment": "positive|negative|neutral", "sentimentScore": -100 to 100, "mentions": [{"text": "...", "sentiment": "...", "source": "..."}], "change": "improving|declining|stable", "negativeAlert": true|false, "summary": "..."}. Past sentiment: ${JSON.stringify(pastSentiment)}. Current mentions: ${mentions.slice(0, 2000)}`;
    }

    // ── Competitor Intel ─────────────────────────────────────────────────────
    case 'price_extract': {
      const pages = collectAllText(context);
      const past = context.__memory?.prices || {};
      return `Extract all pricing information from these competitor web pages. Return JSON: {"prices": [{"competitor": "...", "plan": "...", "price": "...", "currency": "...", "period": "monthly|annual|one-time"}], "priceChanges": [{"competitor": "...", "old": "...", "new": "...", "change": "increase|decrease"}]}. Past prices: ${JSON.stringify(past)}. Current pages: ${pages.slice(0, 2000)}`;
    }
    case 'price_change_summary': {
      const changes = findInContext(context, ['priceChanges', 'prices']);
      return `Write a brief competitive pricing alert for the team. Highlight: who changed prices, by how much, what this means strategically, and if we need to respond. Keep it under 100 words. Changes: ${JSON.stringify(changes).slice(0, 1500)}. Return as plain text.`;
    }

    // ── Market Intelligence ──────────────────────────────────────────────────
    case 'market_signals': {
      const data = collectAllText(context);
      const history = context.__memory?.signals || [];
      return `Identify the 5 most important market signals from this data. A signal is a trend, event, or pattern that has strategic implications for the business. Compare to historical signals to identify what's new. Return JSON: {"signals": [{"signal": "...", "evidence": "...", "implication": "...", "urgency": "immediate|this week|this month", "isNew": true|false}], "topSignal": "..."}. History: ${JSON.stringify(history).slice(0, 500)}. Current data: ${data.slice(0, 2000)}`;
    }
    case 'market_brief': {
      const signals = findInContext(context, ['signals', 'topSignal']);
      return `Write a weekly executive market intelligence brief. Format: 🌐 Market Brief — Week of ${new Date().toLocaleDateString()}, then: Top Signal of the Week (1 paragraph), 3-4 Key Developments (bullets), Strategic Implications (bullets), Actions to Consider (2-3 bullets). Signals: ${JSON.stringify(signals).slice(0, 2000)}. Return as plain text.`;
    }

    // ── Email Drip ───────────────────────────────────────────────────────────
    case 'drip_welcome': {
      const product = trigger.product || trigger.service || trigger.businessType || '';
      return `Write a warm, high-converting welcome email for someone who just subscribed or signed up for ${product}. Include: personal welcome, what they'll get, quick win they can take today, and a soft CTA. Under 200 words. Return JSON: {"subject": "...", "body": "..."}`;
    }
    case 'drip_educate': {
      const product = trigger.product || trigger.service || '';
      return `Write Email #2 of a drip sequence for ${product}. This email teaches the subscriber one key concept or technique that helps them succeed. Problem-Agitate-Solution structure. Include a practical tip they can use today. Under 250 words. Return JSON: {"subject": "...", "body": "..."}`;
    }
    case 'drip_social_proof': {
      const product = trigger.product || trigger.service || '';
      return `Write Email #3 of a drip sequence for ${product}. Focus on social proof: a case study, testimonial story, or transformation example. Make the result specific and relatable. End with a soft pitch. Under 250 words. Return JSON: {"subject": "...", "body": "..."}`;
    }
    case 'drip_close': {
      const product = trigger.product || trigger.service || '';
      return `Write a closing sales email for ${product}. Address the #1 objection, reinforce the main benefit, add urgency (honest, not fake), and include a clear CTA. Under 200 words. Return JSON: {"subject": "...", "body": "..."}`;
    }

    // ── Slack Digest ─────────────────────────────────────────────────────────
    case 'slack_digest': {
      const messages = context.__memory || {};
      return `Create an end-of-day Slack digest from today's conversations. Extract: key decisions made, action items assigned, important announcements, and open questions. Format as a clean Slack message with emoji section headers. Messages: ${JSON.stringify(messages).slice(0, 2000)}. Return as plain text with Slack markdown.`;
    }

    // ── General Utility ──────────────────────────────────────────────────────
    case 'summarize': {
      const content = trigger.body || trigger.text || collectAllText(context);
      return `Summarize the following content concisely. Return JSON: {"summary": "2-3 sentence overview", "bulletPoints": ["...", "...", "..."], "keyTakeaway": "one sentence"}. Content: ${String(content).slice(0, 3000)}`;
    }
    case 'list_segment': {
      const contacts = trigger.contacts || trigger.list || JSON.stringify(trigger);
      const criteria = node.config?.criteria || trigger.segmentBy || 'engagement, purchase history, location';
      return `Segment this contact list by ${criteria}. Return JSON: {"segments": [{"name": "...", "count": 0, "criteria": "...", "contacts": ["id or email..."], "recommendedAction": "..."}], "topSegment": "...", "insights": ["..."]}. List: ${JSON.stringify(contacts).slice(0, 3000)}`;
    }

    // ── E-Commerce ───────────────────────────────────────────────────────────
    case 'win_back_message': {
      const name = trigger.customerName || trigger.name || 'there';
      const product = trigger.lastProduct || trigger.product || '';
      const days = trigger.daysSinceLastOrder || 90;
      return `Write a win-back message for a customer who hasn't purchased in ${days} days. Customer: ${name}. Last purchase: ${product || 'not specified'}. Feel personal, reference their history, offer a compelling reason to return, and create gentle urgency. Return JSON: {"subject": "...", "sms": "...(under 160 chars)", "emailBody": "...(2-3 warm paragraphs)"}`;
    }
    case 'vip_tag': {
      const orders = trigger.totalOrders || trigger.orderCount || 0;
      const spent = trigger.totalSpent || trigger.ltv || 0;
      return `Analyze this customer's data and classify their VIP tier. Return JSON: {"tier": "VIP"|"Loyal"|"Regular"|"At-Risk"|"New", "score": 0-100, "reason": "...", "recommendedAction": "...", "tags": ["..."]}. Customer: orders=${orders}, total spent=${spent}, ${JSON.stringify(trigger).slice(0, 500)}`;
    }
    case 'flash_sale_message': {
      const product = trigger.product || trigger.category || 'select products';
      const discount = trigger.discount || '20%';
      const hours = trigger.hoursLeft || 24;
      return `Write a flash sale announcement for ${product} at ${discount} off, ending in ${hours} hours. Create real urgency without sounding desperate. Return JSON: {"subject": "...", "sms": "...(under 160 chars, include [LINK])", "emailBody": "...(punchy, 2 paragraphs)", "socialCaption": "...(with hashtags)"}`;
    }
    case 'upsell_recommend': {
      const purchase = trigger.product || trigger.orderItems || JSON.stringify(trigger);
      return `Based on this customer's recent purchase, recommend 2-3 relevant upsell or cross-sell products. Focus on natural complements that add genuine value. Return JSON: {"recommendations": [{"productType": "...", "reason": "...", "pitch": "..."}], "emailLine": "...one-line upsell for the order confirmation"}. Purchase: ${JSON.stringify(purchase).slice(0, 800)}`;
    }
    case 'shipping_update': {
      const name = trigger.customerName || trigger.name || 'Customer';
      const status = trigger.status || trigger.fulfillmentStatus || 'shipped';
      const tracking = trigger.trackingNumber || '[TRACKING]';
      const carrier = trigger.carrier || 'our carrier';
      return `Write a shipping update notification for ${name}. Status: ${status}. Tracking: ${tracking} via ${carrier}. Return JSON: {"sms": "...(under 160 chars)", "emailSubject": "...", "emailBody": "...(warm, brief, includes tracking info)"}`;
    }
    case 'refund_response': {
      const name = trigger.customerName || trigger.name || 'Customer';
      const issue = trigger.reason || trigger.refundReason || trigger.body || '';
      return `Write an empathetic, professional response to this refund/return request. Make the customer feel heard. Include clear next steps. Customer: ${name}. Issue: ${issue}. Return JSON: {"subject": "...", "emailBody": "...(3-4 paragraphs, solution-focused)", "resolution": "refund|exchange|store_credit|escalate"}`;
    }
    case 'bundle_recommend': {
      const cart = trigger.cartItems || trigger.product || JSON.stringify(trigger);
      return `Create a product bundle recommendation based on this cart or purchase. The bundle should save money and make logical sense. Return JSON: {"bundleName": "...", "bundleItems": ["..."], "savings": "...", "pitch": "...(2-3 sentence bundle description)", "smsMessage": "...(under 160 chars)"}. Cart: ${JSON.stringify(cart).slice(0, 800)}`;
    }
    case 'ltv_analysis': {
      const orders = trigger.orders || trigger.orderHistory || JSON.stringify(trigger);
      return `Analyze this customer's purchase history to calculate lifetime value and predict behavior. Return JSON: {"ltv": estimated_dollar_amount, "avgOrderValue": amount, "purchaseFrequency": "weekly|monthly|quarterly|annual", "predictedNextPurchase": "...", "tier": "Champion|Loyal|AtRisk|Lost", "nextBestOffer": "..."}. History: ${JSON.stringify(orders).slice(0, 2000)}`;
    }

    // ── Sales ────────────────────────────────────────────────────────────────
    case 'deal_revive': {
      const deal = trigger.dealName || trigger.company || trigger.name || 'prospect';
      const days = trigger.daysSinceLastTouch || 14;
      const value = trigger.dealValue || trigger.value || '';
      return `Write a deal revival message for a stalled opportunity cold for ${days} days. Deal: ${deal}${value ? `, value ${value}` : ''}. Be specific, reference a fresh angle, and end with a soft re-open. Return JSON: {"subject": "...", "emailBody": "...(2-3 short paragraphs)", "sms": "...(under 160 chars)"}`;
    }
    case 'pipeline_summary': {
      const deals = trigger.deals || trigger.pipeline || collectAllText(context);
      return `Summarize this sales pipeline for a weekly report. Return JSON: {"totalValue": "...", "closingThisWeek": [{"deal": "...", "value": "...", "nextStep": "..."}], "atRisk": [{"deal": "...", "risk": "..."}], "weeklyActions": ["...", "...", "..."], "summary": "2-sentence executive summary"}. Pipeline: ${JSON.stringify(deals).slice(0, 3000)}`;
    }

    // ── HR ────────────────────────────────────────────────────────────────────
    case 'resume_screen': {
      const role = trigger.roleName || trigger.jobTitle || trigger.role || 'the position';
      const resume = trigger.resumeText || trigger.body || trigger.text || '';
      const requirements = trigger.requirements || trigger.jobDescription || '';
      return `Screen this resume for ${role}. Return JSON: {"score": 0-100, "qualified": true|false, "strengths": ["..."], "gaps": ["..."], "yearsExperience": number, "topSkills": ["..."], "recommendation": "advance|reject|maybe", "summary": "2-3 sentence recruiter summary"}. Requirements: ${requirements.slice(0, 500)}. Resume: ${resume.slice(0, 2000)}`;
    }
    case 'offer_letter': {
      const name = trigger.candidateName || trigger.name || 'Candidate';
      const role = trigger.roleName || trigger.role || 'the position';
      const salary = trigger.salary || trigger.compensation || '[SALARY]';
      const start = trigger.startDate || '[START DATE]';
      const company = trigger.companyName || '[COMPANY NAME]';
      return `Draft a professional offer letter for ${name} for the role of ${role} at ${company}. Compensation: ${salary}. Start date: ${start}. Include: enthusiastic opening, role & department, compensation overview, start date, reporting structure, and next steps. Warm but professional. Return plain text formatted as a letter.`;
    }

    // ── Customer Experience ──────────────────────────────────────────────────
    case 'churn_predict': {
      const usage = trigger.usageData || trigger.activity || JSON.stringify(trigger);
      return `Predict churn risk based on this customer's behavior. Return JSON: {"churnRisk": "high|medium|low", "score": 0-100, "signals": ["..."], "daysToChurn": estimated_or_null, "recommendedAction": "...", "interventionMessage": "...(1-2 sentence outreach to retain them)"}. Data: ${JSON.stringify(usage).slice(0, 2000)}`;
    }
    case 'onboarding_message': {
      const step = parseInt(trigger.onboardingStep || trigger.emailNumber || 1);
      const product = trigger.product || trigger.service || 'our product';
      const name = trigger.customerName || trigger.name || 'there';
      const total = trigger.totalSteps || 5;
      const focus = step === 1 ? 'warm welcome + first quick win' : step === 2 ? 'key feature education' : step === 3 ? 'social proof + case study' : step === 4 ? 'advanced tips + community' : 'upgrade path + success milestone';
      return `Write step ${step} of ${total} of an onboarding email sequence for ${product}. Recipient: ${name}. This email focuses on: ${focus}. Under 200 words. Return JSON: {"subject": "...", "body": "..."}`;
    }
    case 'nps_follow_up': {
      const score = trigger.npsScore ?? trigger.score;
      const feedback = trigger.feedback || trigger.comment || '';
      const name = trigger.customerName || trigger.name || 'there';
      const cat = score >= 9 ? 'promoter' : score >= 7 ? 'passive' : 'detractor';
      return `Write a personalized follow-up to a ${cat} NPS response (score: ${score}/10). ${feedback ? `Feedback: "${feedback}"` : ''} Name: ${name}. Promoters → thank + ask for review/referral. Passives → thank + offer to help improve. Detractors → apologize + commit to fix + offer resolution. Return JSON: {"subject": "...", "emailBody": "...(empathetic, brief, action-oriented)"}`;
    }
    case 'noshow_follow_up': {
      const name = trigger.clientName || trigger.customerName || trigger.name || 'there';
      const appt = trigger.appointmentTime || trigger.scheduledAt || 'your appointment';
      const service = trigger.serviceType || trigger.service || 'your session';
      return `Write a tactful no-show follow-up for ${name} who missed ${service} at ${appt}. Be understanding, not passive-aggressive. Offer easy rescheduling. Return JSON: {"sms": "...(under 160 chars)", "emailSubject": "...", "emailBody": "...(2 paragraphs, warm, easy reschedule CTA)"}`;
    }

    // ── Finance ───────────────────────────────────────────────────────────────
    case 'expense_categorize': {
      const expenses = trigger.expenses || trigger.transactions || trigger.body || JSON.stringify(trigger);
      return `Categorize these business expenses. Categories: Travel, Software/SaaS, Marketing, Office/Supplies, Meals/Entertainment, Professional Services, Payroll, Utilities, Other. Return JSON: {"categorized": [{"description": "...", "amount": 0, "category": "...", "taxDeductible": true|false}], "totals": {"Category": amount}, "anomalies": ["..."], "totalSpend": 0}. Expenses: ${JSON.stringify(expenses).slice(0, 3000)}`;
    }
    case 'cash_flow_summary': {
      const data = trigger.financialData || trigger.data || collectAllText(context);
      const period = trigger.period || 'this month';
      return `Analyze cash flow for ${period}. Identify net position, top inflow sources, top expense categories, burn rate, and runway. Flag concerns. Return JSON: {"netCashFlow": amount, "inflows": [{"source": "...", "amount": 0}], "outflows": [{"category": "...", "amount": 0}], "burnRate": amount_or_null, "runway": "...", "alerts": ["..."], "summary": "3-4 sentence executive narrative"}. Data: ${String(data).slice(0, 3000)}`;
    }
    case 'collection_reminder': {
      const name = trigger.clientName || trigger.customerName || trigger.name || 'Client';
      const amount = trigger.amount || trigger.invoiceAmount || '[AMOUNT]';
      const days = trigger.daysOverdue || 0;
      const inv = trigger.invoiceNumber || trigger.invoiceId || '';
      const tone = days > 60 ? 'firm and urgent, referencing possible escalation to collections' : days > 30 ? 'serious and persistent' : days > 7 ? 'politely firm' : 'friendly';
      return `Write a ${tone} payment collection message. Client: ${name}. Amount: ${amount}. Days overdue: ${days}. Invoice: ${inv}. Return JSON: {"emailSubject": "...", "emailBody": "...", "sms": "...(under 160 chars)", "nextEscalation": "what to do if no reply in 7 days"}`;
    }

    // ── Analytics ─────────────────────────────────────────────────────────────
    case 'kpi_brief': {
      const kpis = trigger.kpiData || trigger.metrics || collectAllText(context);
      const period = trigger.period || 'this week';
      return `Write a concise weekly KPI brief for ${period}. Format: 📊 Weekly KPIs — [date], then: top metrics with week-over-week change (↑↓ arrows), 1-2 sentence commentary on results, 3 priorities for next week. Under 250 words, Slack-ready formatting. Data: ${String(kpis).slice(0, 2000)}. Return as plain text.`;
    }
    case 'social_report': {
      const data = trigger.socialData || trigger.analytics || collectAllText(context);
      return `Analyze social media performance and write an insights report. Return JSON: {"topPost": {"platform": "...", "content": "...", "why": "..."}, "trends": ["..."], "metrics": {"engagement": "...", "reach": "...", "growth": "..."}, "recommendations": ["...", "...", "..."], "summary": "2-sentence executive summary"}. Data: ${String(data).slice(0, 2000)}`;
    }

    default:
      return `You are an automation assistant. Execute this task: "${node.label}". Input data: ${JSON.stringify(trigger)}. Context from previous steps: ${JSON.stringify(context)}. Memory: ${JSON.stringify(context.__memory || {})}. Return a JSON object with your output.`;
  }
}

// Helper: find a specific key across all context node outputs
function findInContext(context, keys) {
  for (const key of Object.keys(context)) {
    if (key === 'triggerPayload' || key === '__uid' || key === '__memory') continue;
    const val = context[key];
    if (val && typeof val === 'object') {
      for (const k of keys) {
        if (val[k] !== undefined) return val[k];
      }
    }
  }
  return null;
}

// Helper: collect all text from context (for multi-step AI chains)
function collectAllText(context) {
  const parts = [];
  for (const key of Object.keys(context)) {
    if (key === '__uid' || key === '__memory') continue;
    const val = context[key];
    if (!val || typeof val !== 'object') continue;
    if (val.text) parts.push(String(val.text));
    if (val.content) parts.push(String(val.content));
    if (val.results && Array.isArray(val.results)) {
      parts.push(val.results.map(r => `${r.title || ''}: ${r.snippet || r.description || ''} ${r.url || ''}`).join('\n'));
    }
    if (val.items && Array.isArray(val.items)) {
      parts.push(val.items.map(i => `${i.title || ''}: ${i.description || ''}`).join('\n'));
    }
  }
  return parts.join('\n\n');
}

// Label-keyword inference — used only for imported nodes that predate explicit promptType.
function inferPromptType(label) {
  const l = label.toLowerCase();
  if (l.includes('qualify') || l.includes('qualifier')) return 'qualify_lead';
  if (l.includes('extract invoice') || l.includes('invoice data')) return 'extract_invoice';
  if (l.includes('classify intent') || l.includes('classify')) return 'classify_intent';
  if (l.includes('generate offer') || l.includes('offer')) return 'generate_offer';
  if (l.includes('analyze sentiment') || l.includes('sentiment')) return 'analyze_sentiment';
  if (l.includes('draft response') || l.includes('response')) return 'draft_response';
  if (l.includes('detect changes') || l.includes('changes')) return 'detect_changes';
  if (l.includes('generate content') || l.includes('content')) return 'generate_content';
  if (l.includes('generate insights') || l.includes('insights')) return 'generate_insights';
  if (l.includes('auto-reply') || l.includes('auto reply')) return 'auto_reply';
  if (l.includes('tweet') || l.includes('thread')) return 'tweet_thread';
  if (l.includes('linkedin')) return 'linkedin_post';
  if (l.includes('newsletter')) return 'newsletter';
  if (l.includes('shorts') || l.includes('script')) return 'shorts_script';
  if (l.includes('parse content')) return 'parse_content';
  return 'generic';
}

// ---- SMS (TELNYX platform → Twilio legacy → in-house chat) ----

export async function runSmsNode(node, context, credentials) {
  const trigger = context.triggerPayload || {};
  const to = resolveVars(node.config?.to, context) || trigger.callerNumber || trigger.to || trigger.phone;

  const label = node.label.toLowerCase();
  let body = node.config?.body ? resolveVars(node.config.body, context) : null;
  if (!body) {
    if (label.includes('rescue') || label.includes('missed call')) {
      body = `Hi! We missed your call. We'd love to help — reply to this message and we'll get back to you right away.`;
    } else if (label.includes('reminder') || label.includes('appointment')) {
      body = `Reminder: You have an upcoming appointment. Reply YES to confirm or NO to reschedule.`;
    } else if (label.includes('survey')) {
      body = `How was your recent experience with us? Reply with a score 1-10.`;
    } else {
      body = `You have a message from our team. Please get in touch at your earliest convenience.`;
    }
  }

  // 1. Platform Telnyx credentials (server-side, covers the bill for all users)
  const telnyxKey  = process.env.TELNYX_API_KEY;
  const telnyxFrom = process.env.TELNYX_FROM_NUMBER;
  if (telnyxKey && telnyxFrom) {
    if (!to) throw new Error('No recipient phone number found in trigger payload or node config.');
    const response = await fetch('https://api.telnyx.com/v2/messages', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${telnyxKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: telnyxFrom, to, text: body }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.errors?.[0]?.detail || 'Telnyx SMS failed');
    return { id: data.data?.id, to, body, status: data.data?.to?.[0]?.status };
  }

  // 2. Legacy: user-provided Twilio credentials (backward compat)
  const phoneCreds = credentials.phone;
  if (phoneCreds?.accountSid && phoneCreds?.authToken) {
    if (!to) throw new Error('No recipient phone number found in trigger payload or node config.');
    const client = twilio(phoneCreds.accountSid, phoneCreds.authToken);
    const message = await client.messages.create({ body, from: phoneCreds.fromNumber, to });
    return { sid: message.sid, to, body, status: message.status };
  }

  // 3. Fallback: route to in-house chat system
  const { sendToRoom } = await import('./chat.js');
  const roomId = trigger.chatRoomId || trigger.callerNumber || 'default';
  const msg = sendToRoom(roomId, context.__uid || 'system', body);
  if (!msg) throw new Error(`Chat room "${roomId}" is owned by a different agent — cannot deliver fallback SMS.`);
  return { chatFallback: true, roomId, messageId: msg.id, body };
}

// ---- EMAIL (NODEMAILER) ----

export async function runEmailNode(node, context, credentials) {
  const emailCreds = credentials.email;
  if (!emailCreds?.host || !emailCreds?.user || !emailCreds?.pass) {
    throw new Error('Email credentials not configured. Connect your email account first.');
  }

  const transporter = nodemailer.createTransport({
    host: emailCreds.host || 'smtp.gmail.com',
    port: emailCreds.port || 587,
    secure: emailCreds.port === 465,
    auth: { user: emailCreds.user, pass: emailCreds.pass },
  });

  const trigger = context.triggerPayload || {};
  const to = resolveVars(node.config?.to, context) || trigger.email || trigger.to || emailCreds.user;
  const subject = resolveVars(node.config?.subject, context) || buildEmailSubject(node, context);
  const text = resolveVars(node.config?.body, context) || buildEmailBody(node, context);

  const info = await transporter.sendMail({
    from: `"Noctus Automation" <${emailCreds.user}>`,
    to,
    subject,
    text,
    html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto"><p>${text.replace(/\n/g, '<br>')}</p><hr><p style="color:#999;font-size:12px">Sent by Noctus AI Automation</p></div>`,
  });

  return { messageId: info.messageId, to, subject };
}

function buildEmailSubject(node, context) {
  const label = node.label.toLowerCase();
  if (label.includes('welcome'))                         return 'Welcome to the team!';
  if (label.includes('survey') || label.includes('feedback')) return 'How was your experience?';
  if (label.includes('report'))                          return `Weekly Report — ${new Date().toLocaleDateString()}`;
  if (label.includes('recovery') || label.includes('cart')) return 'You left something behind...';
  if (label.includes('invoice'))                         return 'Your invoice is due';
  if (label.includes('reminder'))                        return 'Appointment Reminder';
  return 'Message from Noctus Automation';
}

function buildEmailBody(node, context) {
  // Look for AI-generated text from a previous node
  for (const key of Object.keys(context)) {
    if (context[key]?.text && typeof context[key].text === 'string') {
      return context[key].text;
    }
  }
  return `This is an automated message from your Noctus agent: ${node.label}.\n\nTrigger data: ${JSON.stringify(context.triggerPayload || {}, null, 2)}`;
}

// ---- GOOGLE SHEETS ----

// Accepts either a bare spreadsheet ID or a full Google Sheets URL (the node
// editor's "Spreadsheet URL" field expects a pasted URL) and returns the ID.
// Exported — also used by the sheets_row_added poller in triggers.js.
export function extractSpreadsheetId(raw) {
  if (!raw) return null;
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : raw.trim();
}

// 1-indexed column number -> A1-style letters (27 -> 'AA', not a raw char-code offset,
// which breaks past column Z / 26 fields).
function columnLetter(n) {
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Exported — also used by the sheets_row_added poller in triggers.js.
export function buildSheetsAuth(creds) {
  if (creds.serviceAccountKey) {
    return new google.auth.GoogleAuth({
      credentials: JSON.parse(creds.serviceAccountKey),
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
  }
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: creds.accessToken, refresh_token: creds.refreshToken });
  return auth;
}

// Reads the real tab names and header row of a spreadsheet the user already
// connected — used to ground AI auto-fill in what's actually there instead of
// guessing column names blind. Returns null if not connected / not reachable.
export async function getSheetStructure(spreadsheetIdOrUrl, credentials) {
  const creds = credentials.sheets || credentials.crm || credentials.data_sources;
  if (!creds?.serviceAccountKey && !creds?.accessToken) return null;
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdOrUrl);
  if (!spreadsheetId) return null;

  try {
    const sheets = google.sheets({ version: 'v4', auth: buildSheetsAuth(creds) });
    const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title' });
    const tabs = (meta.data.sheets || []).map(s => s.properties.title);
    const headerRows = {};
    for (const tab of tabs.slice(0, 5)) {
      try {
        const r = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${tab}!A1:J1` });
        headerRows[tab] = r.data.values?.[0] || [];
      } catch { headerRows[tab] = []; }
    }
    return { tabs, headerRows };
  } catch {
    return null;
  }
}

export async function runSheetsNode(node, context, credentials) {
  const creds = credentials.sheets || credentials.crm || credentials.data_sources;
  if (!creds?.serviceAccountKey && !creds?.accessToken) {
    throw new Error('Google Sheets credentials not configured.');
  }

  const sheets = google.sheets({ version: 'v4', auth: buildSheetsAuth(creds) });
  const spreadsheetId = extractSpreadsheetId(creds.spreadsheetId || node.config?.sheetId || node.config?.spreadsheetId);
  if (!spreadsheetId) throw new Error('No spreadsheetId configured. Add it to your Sheets credentials or node config.');

  const sheetName = node.config?.sheetTab || node.config?.sheetName || 'Sheet1';
  const trigger = context.triggerPayload || {};

  // A user-defined row template (comma-separated {{variable}} placeholders)
  // takes priority; fall back to the generic shape for agents installed
  // before this field existed.
  const row = node.config?.rowData
    ? resolveVars(node.config.rowData, context).split(',').map(s => s.trim())
    : [
        new Date().toISOString(),
        trigger.callerNumber || trigger.email || trigger.name || '',
        trigger.body || trigger.text || '',
        JSON.stringify(trigger),
      ];

  // "Update existing row" looks up the first row whose column A matches the
  // trigger's email/identifier and overwrites it; anything else (or no match
  // found) appends a new row.
  if (node.config?.sheetsAction === 'update') {
    const lookupValue = trigger.email || trigger.callerNumber || trigger.name || '';
    if (lookupValue) {
      const existing = await sheets.spreadsheets.values.get({ spreadsheetId, range: `${sheetName}!A:A` });
      const colA = existing.data.values || [];
      const rowIdx = colA.findIndex(r => r[0] === lookupValue);
      if (rowIdx !== -1) {
        const range = `${sheetName}!A${rowIdx + 1}:${columnLetter(row.length)}${rowIdx + 1}`;
        await sheets.spreadsheets.values.update({
          spreadsheetId, range, valueInputOption: 'USER_ENTERED', requestBody: { values: [row] },
        });
        return { updatedRange: range, rowsUpdated: 1 };
      }
    }
  }

  const response = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${sheetName}!A:D`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [row] },
  });

  return { updatedRange: response.data.updates?.updatedRange, rowsAdded: 1 };
}

// ---- GOOGLE CALENDAR ----

export async function runCalendarNode(node, context, credentials) {
  const creds = credentials.calendar;
  if (!creds?.accessToken && !creds?.serviceAccountKey) {
    throw new Error('Calendar credentials not configured. Connect Google Calendar first.');
  }

  let auth;
  if (creds.serviceAccountKey) {
    auth = new google.auth.GoogleAuth({
      credentials: JSON.parse(creds.serviceAccountKey),
      scopes: ['https://www.googleapis.com/auth/calendar'],
    });
  } else {
    auth = new google.auth.OAuth2();
    auth.setCredentials({ access_token: creds.accessToken, refresh_token: creds.refreshToken });
  }

  const calendar = google.calendar({ version: 'v3', auth });
  const trigger = context.triggerPayload || {};

  // Create a 30-minute booking 2 hours from now as default
  const start = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 30 * 60 * 1000);

  const calendarId = creds.calendarId || 'primary';
  const event = await calendar.events.insert({
    calendarId,
    requestBody: {
      summary: resolveVars(node.config?.summary, context) || `Appointment (auto-booked by Noctus)`,
      description: resolveVars(node.config?.description, context) || `Booked via Noctus automation. Caller: ${trigger.callerNumber || 'unknown'}`,
      start: { dateTime: start.toISOString() },
      end: { dateTime: end.toISOString() },
    },
  });

  return { eventId: event.data.id, eventLink: event.data.htmlLink, start: start.toISOString() };
}

// ---- SLACK ----

export async function runSlackNode(node, context, credentials) {
  const creds = credentials.slack;
  if (!creds?.botToken) {
    throw new Error('Slack credentials not configured. Add your Slack Bot Token first.');
  }

  const slack = new SlackClient(creds.botToken);
  const channel = resolveVars(creds.defaultChannel || node.config?.channel, context) || '#general';
  const trigger = context.triggerPayload || {};

  // Explicit text override in config wins; otherwise scan for AI output
  let text = node.config?.text ? resolveVars(node.config.text, context) : null;
  for (const key of Object.keys(context)) {
    if (text) break;
    if (context[key]?.text && typeof context[key].text === 'string') {
      text = context[key].text;
      break;
    }
    if (context[key]?.changes) {
      text = `*Changes detected:*\n${context[key].changes?.join('\n') || JSON.stringify(context[key])}`;
      break;
    }
  }

  if (!text) {
    const label = node.label.toLowerCase();
    if (label.includes('alert')) {
      text = `*Alert from Noctus:* ${node.label}\n${JSON.stringify(trigger, null, 2)}`;
    } else {
      text = `*Noctus automation ran: ${node.label}*\n${JSON.stringify(trigger, null, 2)}`;
    }
  }

  const result = await slack.chat.postMessage({ channel, text, mrkdwn: true });
  return { ok: result.ok, ts: result.ts, channel: result.channel };
}

// ---- WEB SCRAPER (for Competitor Monitor) ----

export async function runScrapeNode(node, context, credentials) {
  const urls = credentials.competitor_urls?.urls || node.config?.urls || [];
  if (!urls.length) throw new Error('No competitor URLs configured.');

  const results = [];
  for (const url of urls.slice(0, 5)) { // cap at 5 to avoid timeout
try {
      // Shared with mcp.js's built-in tools — validates scheme/host up front
      // and re-validates every redirect hop (blocks SSRF to internal network).
      const resp = await safeGet(url, { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } });
      const $ = cheerio.load(resp.data);
      const title = $('title').text().trim();
      const h1 = $('h1').first().text().trim();
      const metaDesc = $('meta[name="description"]').attr('content') || '';
      results.push({ url, title, h1, metaDesc, fetchedAt: new Date().toISOString() });
    } catch (err) {
      results.push({ url, error: err.message });
    }
  }

  return { results, scrapedAt: new Date().toISOString() };
}

// ---- WAIT/DELAY ----
// For short waits (<=60s) we actually wait. For longer waits we skip and log.

export async function runWaitNode(node) {
  const label = node.label.toLowerCase();
  let seconds = node.config?.seconds || 0;

  if (!seconds) {
    const match = label.match(/(\d+)\s*(second|minute|hour|day)/);
    if (match) {
      const n = parseInt(match[1]);
      const unit = match[2];
      if (unit.startsWith('second')) seconds = n;
      else if (unit.startsWith('minute')) seconds = n * 60;
      else if (unit.startsWith('hour')) seconds = n * 3600;
      else if (unit.startsWith('day')) seconds = n * 86400;
    }
  }

  if (seconds > 0 && seconds <= 30) {
    await new Promise(r => setTimeout(r, seconds * 1000));
    return { waited: true, seconds };
  }

  // For long waits: log and skip (production would use a job queue like BullMQ)
  return { waited: false, skipped: true, reason: `Wait of ${seconds}s skipped — use BullMQ for delays >30s` };
}

// ---- CRM (HubSpot) ----

export async function runCrmNode(node, context, credentials) {
  const creds = credentials.crm;
  if (!creds?.apiKey && !creds?.accessToken) {
    throw new Error('CRM credentials not configured.');
  }

  const trigger = context.triggerPayload || {};
  const token = creds.accessToken || creds.apiKey;

  // Check for previous AI qualification result
  let isQualified = true;
  for (const key of Object.keys(context)) {
    if (context[key]?.qualified !== undefined) {
      isQualified = context[key].qualified;
      break;
    }
  }

  if (!isQualified) {
    return { skipped: true, reason: 'Lead not qualified by AI' };
  }

  // Create a contact in HubSpot
  const resp = await axios.post(
    'https://api.hubapi.com/crm/v3/objects/contacts',
    {
      properties: {
        email: trigger.email || '',
        firstname: trigger.firstName || trigger.name?.split(' ')[0] || '',
        lastname: trigger.lastName || trigger.name?.split(' ').slice(1).join(' ') || '',
        phone: trigger.phone || trigger.callerNumber || '',
        hs_lead_status: 'NEW',
        lifecyclestage: 'lead',
      },
    },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }
  );

  return { contactId: resp.data.id, email: trigger.email };
}

// ---- SHOPIFY ----

// Must always be a subdomain of Shopify's own myshopify.com — this is what
// actually rules out an internal host/IP for the server-side fetch below,
// not just a "well-formed URL" check. Mirrors routes/credentials.js's
// validateCredential, which is the primary gate at save time; this is the
// last line of defense for any credential stored before that check existed.
const SHOPIFY_SHOP_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;

export async function runShopifyNode(node, context, credentials) {
  const creds = credentials.ecommerce_platform || credentials.inventory_system;
  if (!creds?.shopDomain || !creds?.accessToken) {
    throw new Error('Shopify credentials not configured.');
  }
  if (!SHOPIFY_SHOP_RE.test(creds.shopDomain)) {
    throw new Error('Invalid Shopify shop domain on this credential — reconnect Shopify in Settings.');
  }

  const label = node.label.toLowerCase();
  const baseUrl = `https://${creds.shopDomain}/admin/api/2024-01`;
  const headers = { 'X-Shopify-Access-Token': creds.accessToken, 'Content-Type': 'application/json' };

  if (label.includes('inventory') || label.includes('stock')) {
    const resp = await axios.get(`${baseUrl}/products.json?limit=50&fields=id,title,variants`, { headers });
    const lowStock = [];
    for (const product of resp.data.products) {
      for (const variant of product.variants) {
        if (variant.inventory_quantity <= (node.config?.threshold || 5)) {
          lowStock.push({ productId: product.id, title: product.title, sku: variant.sku, quantity: variant.inventory_quantity });
        }
      }
    }
    return { lowStock, checked: resp.data.products.length, lowStockFound: lowStock.length > 0 };
  }

  return { message: `Shopify action "${node.label}" executed`, shop: creds.shopDomain };
}

// ---- CONDITION EVALUATION ----

export async function evaluateCondition(node, context) {
  const conditionType = node.conditionType ?? inferConditionType(node.label);

  // AI-evaluated conditions — genuinely read the free-text description(s)
  // against live context at runtime, rather than requiring an upstream node
  // to happen to output one of the ~20 hardcoded field names below.
  if (conditionType === 'ai_yesno' || conditionType === 'ai_branch') {
    return evaluateAiCondition(node, context, conditionType);
  }

  if (!node.conditionType) {
    console.warn(`[integrations] Condition node "${node.label}" missing conditionType — inferred "${conditionType}".`);
  }

  for (const key of Object.keys(context)) {
    const val = context[key];
    if (typeof val !== 'object' || !val) continue;

    switch (conditionType) {
      case 'qualified':
        if (val.qualified !== undefined) return val.qualified ? 'Yes' : 'No';
        break;
      case 'complex':
        if (val.intent !== undefined) return val.intent === 'complex' ? 'Complex' : 'Simple';
        break;
      case 'change_found':
        if (val.changesFound !== undefined) return val.changesFound ? 'Yes' : 'No';
        break;
      case 'nps_score':
        if (val.score !== undefined) return val.score >= 8 ? '>=8' : val.score < 6 ? '<6' : 'neutral';
        break;
      case 'low_stock':
        if (val.lowStockFound !== undefined) return val.lowStockFound ? 'Yes' : 'No';
        break;
      case 'sentiment':
        if (val.sentiment !== undefined) return val.sentiment;
        break;
      case 'email_type':
        if (val.emailType !== undefined) return val.emailType;
        break;
      case 'knowledge_confident':
        if (val.confident !== undefined) return val.confident ? 'Yes' : 'No';
        break;
      case 'booking_intent':
        if (val.wantsBooking !== undefined) return val.wantsBooking ? 'Yes' : 'No';
        break;
      case 'signal_found':
        if (val.hasHighSignal !== undefined) return val.hasHighSignal ? 'Yes' : 'No';
        if (val.signals?.length > 0) return 'Yes';
        break;
      case 'sentiment_negative':
        if (val.negativeAlert !== undefined) return val.negativeAlert ? 'Yes' : 'No';
        if (val.overallSentiment === 'negative') return 'Yes';
        break;
      case 'score_check': {
        const threshold = node.config?.threshold ?? 70;
        if (val.score !== undefined) return Number(val.score) >= threshold ? 'Yes' : 'No';
        if (val.churnRisk !== undefined) return val.churnRisk === 'low' ? 'Yes' : 'No';
        break;
      }
      case 'churn_risk':
        if (val.churnRisk !== undefined) return val.churnRisk;
        break;
      case 'payment_overdue':
        if (val.daysOverdue !== undefined) return Number(val.daysOverdue) > 0 ? 'Yes' : 'No';
        if (context.triggerPayload?.daysOverdue !== undefined) return Number(context.triggerPayload.daysOverdue) > 0 ? 'Yes' : 'No';
        break;
      case 'screened':
        if (val.recommendation !== undefined) return val.recommendation === 'advance' ? 'Yes' : 'No';
        if (val.qualified !== undefined) return val.qualified ? 'Yes' : 'No';
        break;
      case 'has_anomalies':
        if (val.hasAnomalies !== undefined) return val.hasAnomalies ? 'Yes' : 'No';
        if (Array.isArray(val.anomalies)) return val.anomalies.length > 0 ? 'Yes' : 'No';
        break;
      case 'requires_approval':
        if (val.requiresApproval !== undefined) return val.requiresApproval ? 'Yes' : 'No';
        break;
    }
  }

  // No matching context value found — take the first outgoing edge (happy path).
  return null;
}

// Reads the condition's plain-language description(s) against live context —
// used by 'ai_yesno' (single Yes/No question) and 'ai_branch' (a list of
// named branches, e.g. "Interested" / "Not interested" / "Unsubscribe").
// Falls back to null (first edge / happy path) if no AI provider is
// configured or the model's reply doesn't match any expected label.
async function evaluateAiCondition(node, context, conditionType) {
  const vars = collectVars(context);
  const summary = JSON.stringify(vars, null, 0).slice(0, 3000);

  let prompt, validLabels;
  if (conditionType === 'ai_branch') {
    const branches = (node.config?.branches || []).filter(b => b.label?.trim());
    if (!branches.length) return null;
    validLabels = branches.map(b => b.label.trim());
    const branchList = branches.map(b => `- "${b.label.trim()}": ${b.script?.trim() || '(no description)'}`).join('\n');
    prompt = `You are the decision step in an automated workflow. Given this data:\n${summary}\n\nWhich ONE of these outcomes applies?\n${branchList}\n\nReply with ONLY the exact outcome name from the list above (matching the text in quotes), nothing else.`;
  } else {
    validLabels = ['Yes', 'No'];
    const question = node.config?.script?.trim() || node.label;
    prompt = `You are the decision step in an automated workflow. Given this data:\n${summary}\n\nDoes this hold true?\n"${question}"\n\nReply with ONLY "Yes" or "No", nothing else.`;
  }

  try {
    const { text } = await getAiCompletion(prompt);
    const clean = (text || '').trim().toLowerCase();
    const match = validLabels.find(l => clean.includes(l.toLowerCase()));
    return match || null;
  } catch (err) {
    console.warn(`[integrations] AI condition "${node.label}" failed:`, err.message);
    return null;
  }
}

// ---- MEMORY NODES ----

export async function runMemoryWriteNode(node, context) {
  const instanceId = context.__instanceId;
  if (!instanceId) return { skipped: true, reason: 'No instanceId in context' };

  const key   = node.config?.key || node.label.toLowerCase().replace(/\s+/g, '_') || 'default';
  const vars  = collectVars(context);

  // Determine what value to save
  let value;
  if (node.config?.value) {
    // Template-style value with {{variable}} substitution
    value = node.config.value.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_, path) => {
      const v = path.split('.').reduce((o, k) => (o?.[k] !== undefined ? o[k] : undefined), vars);
      return v !== undefined ? String(v) : `[${path}]`;
    });
  } else {
    // Auto-capture the last significant output from context
    const allOutputs = {};
    for (const [k, v] of Object.entries(context)) {
      if (k !== '__uid' && k !== '__instanceId' && k !== '__memory' && k !== 'triggerPayload') {
        allOutputs[k] = v;
      }
    }
    value = allOutputs;
  }

  const result = await writeMemory(instanceId, key, value);
  return { saved: true, key, updatedAt: result.updatedAt };
}

export async function runMemoryReadNode(node, context) {
  // An app agent's remembered facts travel on the node itself.
  const facts = node.config?.facts;
  if (facts && typeof facts === 'object' && Object.keys(facts).length) {
    return { memories: facts, count: Object.keys(facts).length, content: Object.entries(facts).map(([k, v]) => `${k}: ${v}`).join('\n') };
  }
  const instanceId = context.__instanceId;
  if (!instanceId) return { skipped: true, reason: 'No instanceId in context' };

  const key = node.config?.key;
  if (key) {
    const entry = await readMemory(instanceId, key);
    return { found: !!entry, key, value: entry?.value ?? null, updatedAt: entry?.updatedAt ?? null };
  }

  // No specific key — return all memories as an object
  const all = await listMemory(instanceId);
  const memMap = Object.fromEntries(all.map(m => [m.key, m.value]));
  // `content` is also populated (stringified) so generic text-collecting prompt
  // builders (collectAllText) pick up prior memory automatically, without every
  // promptType case needing to know the memory node's specific output shape.
  return { memories: memMap, count: all.length, content: all.length ? JSON.stringify(memMap).slice(0, 3000) : '' };
}

// ---- WEB SEARCH (via MCP built-in) ----

// Real research for an agent: plan several specific queries, run them, read the best pages.
const PLAN_SEARCH = `You plan web research for an AI agent. Given its job and the request, write 6 specific search queries that together find what it needs: named people with their roles, organisations, recent news, dated facts, sources. Use names, places, years and site: filters where they help (site:linkedin.com/in for people, site:sec.gov for filings, a company's careers page). Never one long sentence. Return ONE JSON object: {"queries": ["…"]}. JSON only.`;

async function deepSearch(node, context, vars) {
  const request = String(vars.request || vars.text || vars.topic || '').slice(0, 1500);
  const job = `${node.config?.agentName || ''}: ${node.config?.agentRole || node.config?.intent || ''}`;
  const data = String(vars.appData || '').slice(0, 1500);
  let queries = [];
  try {
    const { chat } = await import('../lib/llm.js');
    const r = await chat({ system: PLAN_SEARCH, messages: [{ role: 'user', content: `Agent: ${job}\nToday: ${vars.todayIso || ''}\nRequest: ${request}${data ? `\nWhat the app already has (don't search for these again unless asked):\n${data}` : ''}` }], maxTokens: 900, reasoning: 'low', small: true });
    queries = (JSON.parse(String(r.text || '').match(/\{[\s\S]*\}/)?.[0] || '{}').queries || []).map(q => String(q).trim().slice(0, 200)).filter(Boolean).slice(0, 6);
  } catch { queries = []; }
  if (!queries.length) queries = [request.split('\n')[0].slice(0, 200)];
  const site = node.config?.site || '';
  const seen = new Set(), results = [];
  for (let i = 0; i < queries.length; i += 3) {
    const got = await Promise.all(queries.slice(i, i + 3).map(q => callMcpTool(null, 'web_search', { query: `${q}${site && !q.includes('site:') ? site : ''}`, count: 6 }).catch(() => ({ results: [] }))));
    for (const g of got) for (const x of g.results || []) if (x?.url && !seen.has(x.url)) { seen.add(x.url); results.push(x); }
  }
  // The pages most worth reading in full (not search or login pages).
  const best = results.filter(x => !/linkedin\.com\/(login|signup)|google\.com\/search/.test(x.url)).slice(0, 4);
  const pages = (await Promise.all(best.map(x => callMcpTool(null, 'web_fetch', { url: x.url, maxLength: 2500 })
    .then(p => (p?.content ? { url: x.url, title: p.title || x.title, content: p.content } : null)).catch(() => null)))).filter(Boolean);
  const content = [
    `Web research (${queries.length} searches: ${queries.join(' | ')}):`,
    ...results.slice(0, 30).map((x, i) => `${i + 1}. ${x.title} — ${x.url}\n   ${String(x.snippet || '').slice(0, 280)}`),
    ...pages.map(p => `\n=== ${p.title} (${p.url}) ===\n${p.content}`),
    'Cite these URLs for every fact, person and email you use. Anything not found here or in the app is unknown: say so, never invent it.',
  ].join('\n');
  return { query: queries.join(' | '), queries, results: results.slice(0, 30), pages, content };
}

export async function runWebSearchNode(node, context) {
  const vars = collectVars(context);
  if (node.config?.deep) return deepSearch(node, context, vars);
  let query = node.config?.query;
  if (!query) {
    query = vars.topic || vars.query || vars.keyword || vars.text || vars.subject || '';
    if (node.config?.queryTemplate) {
      query = node.config.queryTemplate.replace(/\{\{(\w+(?:\.\w+)*)\}\}/g, (_, path) => {
        const v = path.split('.').reduce((o, k) => (o?.[k] !== undefined ? o[k] : undefined), vars);
        return v !== undefined ? String(v) : path;
      });
    }
  }
  if (!query) throw new Error('web_search node: no query. Set config.query or ensure trigger has topic/query/text field.');
  return callMcpTool(null, 'web_search', { query, count: node.config?.count || 5 });
}

export async function runWebFetchNode(node, context) {
  const vars = collectVars(context);
  let url = node.config?.url;
  if (!url) {
    // Try to pull the first URL from search results in context
    for (const k of Object.keys(context)) {
      const v = context[k];
      if (v?.results?.[0]?.url) { url = v.results[0].url; break; }
      if (v?.url && v.url.startsWith('http')) { url = v.url; break; }
    }
    url = url || vars.url || vars.link || '';
  }
  if (!url) return { skipped: true, reason: 'No URL found in config or context' };
  return callMcpTool(null, 'web_fetch', { url, maxLength: node.config?.maxLength || 4000 });
}

export async function runRssFetchNode(node, context, credentials) {
  const rssCreds = credentials.content_source;
  const url = node.config?.url || rssCreds?.rssUrl || '';
  if (!url) throw new Error('rss_fetch node: no RSS URL configured. Set config.url or connect content_source integration.');
  return callMcpTool(null, 'rss_fetch', { url, limit: node.config?.limit || 10 });
}

// ---- MCP NODE ----

export async function runMcpActionNode(node, context) {
  const { serverUrl, tool } = node.config || {};
  if (!tool) throw new Error('MCP node requires config.tool to specify which tool to call.');
  const { runMcpNode } = await import('./mcp.js');
  return runMcpNode(node, context);
}

// ---- VOICE CALL (Telnyx outbound) ----

export async function runVoiceCallNode(node, context, credentials) {
  const creds = credentials.phone;
  const apiKey = creds?.telnyxApiKey || process.env.TELNYX_API_KEY;
  const fromNumber = creds?.fromNumber || process.env.TELNYX_FROM_NUMBER;
  if (!apiKey) throw new Error('Telnyx API key not configured. Add TELNYX_API_KEY or connect Phone integration.');
  if (!fromNumber) throw new Error('Telnyx from-number not configured. Add TELNYX_FROM_NUMBER or connect Phone integration.');

  const trigger = context.triggerPayload || {};
  const to = resolveVars(node.config?.to, context) || trigger.callerNumber || trigger.phone;
  if (!to) throw new Error('voice_call node: no "to" number found in config or trigger payload.');

  // Build a simple TTS script from context or config
  let script = resolveVars(node.config?.script, context);
  if (!script) {
    for (const key of Object.keys(context)) {
      if (context[key]?.text && typeof context[key].text === 'string') {
        script = context[key].text.slice(0, 500);
        break;
      }
    }
  }
  script = script || `Hello, this is an automated call from Noctus. ${node.label}.`;

  const resp = await axios.post(
    'https://api.telnyx.com/v2/calls',
    {
      connection_id: creds?.connectionId || process.env.TELNYX_CONNECTION_ID || '',
      to,
      from: fromNumber,
      answering_machine_detection: 'detect',
      custom_headers: [],
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
    }
  );

  return {
    callId: resp.data?.data?.call_control_id,
    callLegId: resp.data?.data?.call_leg_id,
    to,
    script,
    status: 'initiated',
  };
}

// ---- HUBSPOT DEAL ----

export async function runHubspotDealNode(node, context, credentials) {
  const creds = credentials.crm;
  if (!creds?.apiKey && !creds?.accessToken) {
    throw new Error('CRM credentials not configured. Connect HubSpot first.');
  }
  const token = creds.accessToken || creds.apiKey;
  const trigger = context.triggerPayload || {};
  const action = node.config?.dealAction || 'create';

  const dealName = resolveVars(node.config?.dealName, context)
    || trigger.dealName || trigger.name || `Deal — ${new Date().toLocaleDateString()}`;
  const amount = node.config?.amount ? Number(node.config.amount) : (trigger.amount || 0);
  const stage = node.config?.stage || 'appointmentscheduled';
  const pipeline = node.config?.pipeline || 'default';

  if (action === 'update' && node.config?.dealId) {
    const resp = await axios.patch(
      `https://api.hubapi.com/crm/v3/objects/deals/${node.config.dealId}`,
      { properties: { dealname: dealName, amount, dealstage: stage } },
      { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
    );
    return { dealId: resp.data.id, action: 'updated', stage };
  }

  const resp = await axios.post(
    'https://api.hubapi.com/crm/v3/objects/deals',
    { properties: { dealname: dealName, amount, dealstage: stage, pipeline } },
    { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  );
  return { dealId: resp.data.id, dealName, amount, stage, action: 'created' };
}

// ---- CREATE INVOICE (QuickBooks) ----

export async function runCreateInvoiceNode(node, context, credentials) {
  const creds = credentials.accounting;
  if (!creds?.accessToken || !creds?.realmId) {
    return {
      executed: false,
      note: 'QuickBooks not connected. Go to Connections → QuickBooks to link your account.',
      nodeLabel: node.label,
    };
  }

  const trigger = context.triggerPayload || {};
  const customerName = resolveVars(node.config?.customerName, context) || trigger.name || trigger.customerName || 'Unknown Customer';
  const amount = node.config?.amount ? Number(node.config.amount) : (trigger.amount || 0);
  const description = resolveVars(node.config?.description, context) || node.label || 'Automated Invoice';
  const dueDate = node.config?.dueDate || new Date(Date.now() + 30 * 86400 * 1000).toISOString().split('T')[0];

  const resp = await axios.post(
    `https://quickbooks.api.intuit.com/v3/company/${creds.realmId}/invoice?minorversion=65`,
    {
      CustomerRef: { name: customerName },
      DueDate: dueDate,
      Line: [{
        DetailType: 'SalesItemLineDetail',
        Amount: amount,
        Description: description,
        SalesItemLineDetail: { UnitPrice: amount, Qty: 1 },
      }],
    },
    {
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    }
  );

  const inv = resp.data?.Invoice;
  return { invoiceId: inv?.Id, docNumber: inv?.DocNumber, total: inv?.TotalAmt, dueDate, customerName };
}

// ---- TAG CONTACT ----

export async function runTagContactNode(node, context, credentials) {
  const trigger = context.triggerPayload || {};
  const uid = context.__uid;
  const tags = node.config?.tags
    ? node.config.tags.split(',').map(t => t.trim()).filter(Boolean)
    : [node.label];

  const email = trigger.email || null;
  const phone = trigger.callerNumber || trigger.phone || null;

  // Update HubSpot contact properties if CRM connected
  const creds = credentials.crm;
  let hubspotUpdated = false;
  if ((creds?.apiKey || creds?.accessToken) && email) {
    const token = creds.accessToken || creds.apiKey;
    try {
      // Search for contact by email
      const search = await axios.post(
        'https://api.hubapi.com/crm/v3/objects/contacts/search',
        { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] }] },
        { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
      );
      const contactId = search.data?.results?.[0]?.id;
      if (contactId) {
        await axios.patch(
          `https://api.hubapi.com/crm/v3/objects/contacts/${contactId}`,
          { properties: { noctus_tags: tags.join(', ') } },
          { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
        );
        hubspotUpdated = true;
      }
    } catch (e) {
      // Non-fatal — contact may not exist in HubSpot yet
    }
  }

  return { tagged: true, tags, email, phone, hubspotUpdated };
}

// ---- SEND REPORT (email with report formatting) ----

export async function runSendReportNode(node, context, credentials) {
  const creds = credentials.email || credentials.smtp;
  if (!creds?.user || !creds?.pass) {
    throw new Error('Email credentials not configured. Connect Gmail/SMTP in Connections first.');
  }

  const trigger = context.triggerPayload || {};
  const to = resolveVars(node.config?.to, context) || trigger.email || creds.user;

  // Gather all node outputs into report sections
  const sections = [];
  for (const [key, val] of Object.entries(context)) {
    if (key === 'triggerPayload' || key.startsWith('__')) continue;
    if (typeof val === 'object' && val) {
      if (val.text) sections.push(`<h3 style="color:#6366f1">Analysis</h3><p>${val.text.replace(/\n/g, '<br>')}</p>`);
      else if (val.results) sections.push(`<h3 style="color:#6366f1">Results</h3><pre style="background:#f5f5f5;padding:12px;border-radius:6px;font-size:12px">${JSON.stringify(val.results, null, 2).slice(0, 2000)}</pre>`);
      else if (val.lowStock) sections.push(`<h3 style="color:#f59e0b">Low Stock Alert</h3><p>${val.lowStock.map(i => `${i.title}: ${i.quantity} left`).join('<br>')}</p>`);
    }
  }

  const reportDate = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const subject = resolveVars(node.config?.subject, context) || `Noctus Report — ${reportDate}`;
  const html = `
    <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;padding:20px">
      <div style="background:#0a0a0a;color:#fff;padding:16px 20px;border-radius:8px 8px 0 0">
        <h1 style="margin:0;font-size:18px;font-weight:600">Noctus Automated Report</h1>
        <p style="margin:4px 0 0;font-size:12px;color:rgba(255,255,255,0.5)">${reportDate}</p>
      </div>
      <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px">
        ${sections.length > 0 ? sections.join('<hr style="border:none;border-top:1px solid #f0f0f0;margin:16px 0">') : '<p>No data collected in this run.</p>'}
      </div>
      <p style="font-size:11px;color:#9ca3af;margin-top:12px;text-align:center">Sent by Noctus AI — ${node.label}</p>
    </div>
  `;

  const transport = nodemailer.createTransport({
    host: creds.host || 'smtp.gmail.com',
    port: creds.port || 587,
    secure: false,
    auth: { user: creds.user, pass: creds.pass },
  });

  await transport.sendMail({
    from: `"Noctus Reports" <${creds.user}>`,
    to,
    subject,
    html,
  });

  return { sent: true, to, subject, sections: sections.length };
}

// ---- LABEL-KEYWORD INFERENCE ----

// Label-keyword inference — used only for imported nodes that predate explicit conditionType.
function inferConditionType(label) {
  const l = label.toLowerCase();
  if (l.includes('qualified') || l.includes('qualify')) return 'qualified';
  if (l.includes('complex') || l.includes('intent')) return 'complex';
  if (l.includes('change')) return 'change_found';
  if (l.includes('nps') || l.includes('score')) return 'nps_score';
  if (l.includes('low stock') || l.includes('stock')) return 'low_stock';
  if (l.includes('sentiment')) return 'sentiment';
  if (l.includes('email type') || l.includes('inbox')) return 'email_type';
  if (l.includes('confident') || l.includes('knowledge')) return 'knowledge_confident';
  if (l.includes('booking intent') || l.includes('wants booking')) return 'booking_intent';
  if (l.includes('signal') || l.includes('financial signal')) return 'signal_found';
  if (l.includes('negative') || l.includes('sentiment')) return 'sentiment_negative';
  if (l.includes('score check') || l.includes('score threshold') || l.includes('meets score')) return 'score_check';
  if (l.includes('churn') || l.includes('at risk') || l.includes('risk level')) return 'churn_risk';
  if (l.includes('overdue') || l.includes('past due') || l.includes('payment due')) return 'payment_overdue';
  if (l.includes('screened') || l.includes('advance candidate') || l.includes('resume qualified')) return 'screened';
  if (l.includes('anomal') || l.includes('outlier') || l.includes('flag')) return 'has_anomalies';
  return 'generic';
}

// ---- HIGGSFIELD MEDIA GENERATION ----
// Bring-your-own-key: the user connects their own Higgsfield API key pair and
// generations are billed against *their* credit balance, not ours. Nothing
// here touches Noctus billing.
//
// Contract (verified against the official SDK, higgsfield-ai/higgsfield-js):
//   POST https://platform.higgsfield.ai/<endpoint>   body = the input object, flat
//   GET  https://platform.higgsfield.ai/requests/<request_id>/status
//   Auth: `Authorization: Key <apiKeyId>:<apiKeySecret>`
//   Response: { status, request_id, status_url, cancel_url, images?: [{url}], video?: {url} }
//   Terminal statuses: completed | failed | nsfw | canceled

const HIGGSFIELD_BASE = 'https://platform.higgsfield.ai';

// Friendly picker values → endpoint slug + the input the endpoint expects.
// `custom` lets a workflow target any model the account has without waiting
// on a code change here, since Higgsfield adds endpoints regularly.
const HIGGSFIELD_MODELS = {
  image:      { endpoint: 'higgsfield-ai/soul/v2/standard', kind: 'image' },
  image_hd:   { endpoint: 'higgsfield-ai/soul/v2/standard', kind: 'image', quality: '1080p' },
  video:      { endpoint: 'higgsfield-ai/dop/v2/lite',      kind: 'video' },
  video_hq:   { endpoint: 'higgsfield-ai/dop/v2/standard',  kind: 'video' },
};

const HIGGSFIELD_TERMINAL = new Set(['completed', 'failed', 'nsfw', 'canceled']);

export async function runGenerateMediaNode(node, context, credentials) {
  const creds = credentials.higgsfield;
  if (!creds?.apiKeyId || !creds?.apiKeySecret) {
    throw new Error('Higgsfield is not connected. Add your Higgsfield API key in Integrations first — generations are billed to your own Higgsfield credits.');
  }

  const cfg = node.config || {};
  const preset = HIGGSFIELD_MODELS[cfg.model] || HIGGSFIELD_MODELS.image;
  const endpoint = (cfg.model === 'custom' ? cfg.endpoint : preset.endpoint) || preset.endpoint;
  const kind = cfg.model === 'custom' ? (cfg.mediaType || 'image') : preset.kind;

  const prompt = resolveVars(cfg.prompt, context)
    || collectVars(context).prompt
    || collectVars(context).text;
  if (!prompt) {
    throw new Error('generate_media node: no prompt. Set config.prompt, or wire an AI node in front of it.');
  }

  // Start from the shape the endpoint documents, then let advanced users
  // override or extend anything via config.params.
  const input = kind === 'video'
    ? { prompt, ...(cfg.inputImageUrl ? { input_images: [{ type: 'image_url', image_url: resolveVars(cfg.inputImageUrl, context) }] } : {}) }
    : {
        prompt,
        width_and_height: cfg.size || '1536x1536',
        quality: cfg.quality || preset.quality || '720p',
        batch_size: Number(cfg.batchSize) || 1,
        ...(cfg.styleId ? { style_id: cfg.styleId } : {}),
      };
  if (cfg.enhancePrompt) input.enhance_prompt = true;
  if (cfg.seed !== undefined && cfg.seed !== '') input.seed = Number(cfg.seed);
  if (cfg.params && typeof cfg.params === 'object') Object.assign(input, cfg.params);

  const headers = {
    Authorization: `Key ${creds.apiKeyId}:${creds.apiKeySecret}`,
    'Content-Type': 'application/json',
  };
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;

  let submitted;
  try {
    const resp = await axios.post(`${HIGGSFIELD_BASE}${path}`, input, { headers, timeout: 30000 });
    submitted = resp.data;
  } catch (err) {
    const status = err.response?.status;
    const detail = err.response?.data?.detail;
    const msg = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map(d => d.msg || d.type).join('; ') : err.message;
    // 402/403 is the one users will actually hit, so name the cause plainly.
    if (status === 401) throw new Error('Higgsfield rejected your API key. Re-connect it in Integrations.');
    if (status === 402 || status === 403) throw new Error(`Higgsfield refused the request — usually an empty credit balance. Top up your Higgsfield account. (${msg})`);
    throw new Error(`Higgsfield request failed${status ? ` (${status})` : ''}: ${msg}`);
  }

  const requestId = submitted?.request_id;
  let state = submitted;

  // Generation is asynchronous and image jobs routinely take 20-60s. The
  // executor's own deadline is the real ceiling, so poll against a budget
  // that stays inside it rather than blocking the whole workflow.
  if (requestId && !HIGGSFIELD_TERMINAL.has(state?.status)) {
    const budgetMs = Math.min(Number(cfg.maxWaitMs) || 75_000, 110_000);
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 2500));
      try {
        const poll = await axios.get(`${HIGGSFIELD_BASE}/requests/${requestId}/status`, { headers, timeout: 15000 });
        state = poll.data;
        if (HIGGSFIELD_TERMINAL.has(state?.status)) break;
      } catch (err) {
        // Transient 5xx during generation is normal; anything else is fatal.
        if (!err.response || err.response.status < 500) {
          throw new Error(`Higgsfield status check failed: ${err.response?.data?.detail || err.message}`);
        }
      }
    }
  }

  const urls = [
    ...(state?.images || []).map(i => i.url),
    ...(state?.video?.url ? [state.video.url] : []),
  ].filter(Boolean);

  if (state?.status === 'failed')  throw new Error('Higgsfield generation failed.');
  // Not an error — the safety filter fired. Downstream steps get told rather
  // than silently receiving no media.
  if (state?.status === 'nsfw')    return { generated: false, status: 'nsfw', reason: 'Blocked by Higgsfield content filter', requestId, prompt };
  if (state?.status === 'canceled') return { generated: false, status: 'canceled', requestId, prompt };

  if (!urls.length) {
    // Still running when the budget ran out. Hand back the request id so the
    // run stays useful and the media can be collected later.
    return {
      generated: false, pending: true, status: state?.status || 'in_progress',
      requestId, statusUrl: state?.status_url, prompt,
      reason: 'Still generating when this step ran out of time — media will finish on Higgsfield.',
    };
  }

  // URL-shaped output on purpose: every downstream action (email, Slack, SMS,
  // Sheets) can already carry a link, and nothing in the engine handles binary
  // payloads. Higgsfield keeps output files for at least seven days.
  return {
    generated: true, status: state.status, mediaType: kind,
    url: urls[0], urls, count: urls.length,
    requestId, prompt, endpoint,
  };
}
