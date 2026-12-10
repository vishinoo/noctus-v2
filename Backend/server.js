import http from 'http';
import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import cors from 'cors';
//import dotenv from 'dotenv';
import 'dotenv/config';
import cron from 'node-cron';
import { helmetMiddleware, authLimiter, apiLimiter, webhookLimiter, requestId, allowedOrigins } from './middleware/security.js';
import { agentRoutes } from './routes/agents.js';
import { authRoutes } from './routes/auth.js';
import { billingRoutes } from './routes/billing.js';
import { onboardingRoutes } from './routes/onboarding.js';
import { workflowRoutes } from './routes/workflow.js';
import { approvalRoutes } from './routes/approvals.js';
import { credentialRoutes } from './routes/credentials.js';
import { documentRoutes } from './routes/documents.js';
import { chatRoutes } from './routes/chat.js';
import { contactRoutes } from './routes/contacts.js';
import { stripeWebhook } from './routes/stripe.js';
import { companyRoutes } from './routes/company.js';
import { goalsRoutes } from './routes/goals.js';
import { indyRoutes } from './routes/indy.js';
import { workerRoutes } from './routes/workers.js';
import { quickCreateRoutes } from './routes/quickCreate.js';
import { promoRoutes } from './routes/promo.js';
import { waitlistRoutes } from './routes/waitlist.js';
import { appRoutes } from './routes/apps.js';
import { pageRoutes } from './routes/pages.js';
import { startAppScheduler } from './engine/appScheduler.js';
import { loopTap, loopRoutes, startLoops } from './routes/loop.js';
import { financeRoutes } from './routes/finance.js';
import { recordRoutes } from './routes/records.js';
import { memoryRoutes } from './routes/memory.js';
import { lifeRoutes } from './routes/life.js';
import { learningTap, startLearning } from './learning/index.js';
import { learningRoutes } from './routes/learning.js';
import { peopleRoutes } from './routes/people.js';
import { creditRoutes } from './routes/credits.js';
import { creditGate } from './billing/gate.js';
import { undoTap, undoRoutes } from './routes/undo.js';
import { autofillTap, autofillRoutes, captureRoutes } from './routes/autofill.js';
import { triggerRoutes, startCronTriggers } from './engine/triggers.js';
import { oauthApiRoutes, oauthCallbackRoutes } from './routes/oauth.js';
import Stripe from 'stripe';
import { supabase, isConfigured } from './lib/supabase.js';
import { getUnbilledRows, markBilled } from './data/usage.js';
import { attachChatServer } from './engine/chat.js';
import { attachCallsServer } from './engine/calls.js';

//dotenv.config();

// ── Startup safety checks ──────────────────────────────────────────────────────
// Any non-development environment (production, staging, or NODE_ENV simply
// left unset on a real deployment) needs these — an exact 'production' match
// let anything else skip the check and fail later, confusingly, deep inside
// a request handler instead of at boot. Matches the same boundary
// data/credentials.js uses for its insecure-dev-key fallback.
if (process.env.NODE_ENV !== 'development') {
  const required = ['CREDENTIAL_ENCRYPTION_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'FRONTEND_URL', 'BACKEND_URL'];
  const missing = required.filter(k => !process.env[k]);
  if (missing.length) {
    console.error('[startup] FATAL: Missing required env vars:', missing.join(', '));
    process.exit(1);
  }
}

const app = express();
const PORT = process.env.PORT || 4000;

// ── Request tracing ────────────────────────────────────────────────────────────
app.use(requestId);

// ── Security headers (helmet must come first) ──────────────────────────────────
app.use(helmetMiddleware);

// ── Published pages (routes/pages.js) — before CORS: a sandboxed page's origin is "null"
app.use('/p', pageRoutes);

// ── CORS — lock down to known origins ─────────────────────────────────────────
app.use(cors({
  origin: (origin, cb) => {
    // Allow server-to-server requests (no Origin header) and known origins
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

// Raw body for Stripe webhooks AND Shopify webhooks (must be before json parser)
app.use('/webhooks/stripe', express.raw({ type: 'application/json' }), stripeWebhook);
app.use('/triggers/shopify', express.raw({ type: 'application/json' }), (req, _res, next) => {
  req.rawBody = req.body;
  next();
});

// ── Body size limits (prevent large-payload attacks) ──────────────────────────
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ── Rate limiters ──────────────────────────────────────────────────────────────
app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter);
app.use('/triggers', webhookLimiter);

// Health — minimal response, no infra details exposed publicly
app.get('/health', (_, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/agents', agentRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/onboarding', onboardingRoutes);
app.use('/api/workflow', workflowRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/credentials', credentialRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/company', companyRoutes);
app.use('/api/goals', goalsRoutes);
app.use('/api/indy', indyRoutes);
app.use('/api/workers', workerRoutes);
app.use('/api/agents/quick-create', quickCreateRoutes);
app.use('/api/promo', promoRoutes);
// Landing-page waitlist — public, unauthenticated (rate-limited by apiLimiter above)
app.use('/api/waitlist', waitlistRoutes);
// Noctus 2 — apps (the core product)
// The learning tap records what each /api/apps request changed (Backend/learning/README.md).
app.use('/api/apps', learningTap);
// Credits: every /api/apps request is metered; AI actions need credits, and plan limits apply (Backend/billing).
app.use('/api/apps', creditGate);
// Undo for changes Indy and the ask box make to an app (routes/undo.js).
app.use('/api/apps', undoTap);
app.use('/api/apps', undoRoutes);
// Auto-fill: rows are completed from what can be looked up or worked out (Backend/autofill).
app.use('/api/apps', autofillTap);
app.use('/api/apps', autofillRoutes);
app.use('/api/capture', captureRoutes);
// The goal loop, background workers and Indy's live runs (routes/loop.js).
app.use('/api/apps', loopTap);
app.use('/api/apps', loopRoutes);
// Live quotes and price history for the finance widgets (routes/finance.js).
app.use('/api/apps', financeRoutes);
// Paste a link and it becomes a row (routes/records.js).
app.use('/api/apps', recordRoutes);
// What Noctus knows about the person, across apps (routes/memory.js).
app.use('/api/apps', memoryRoutes);
app.use('/api/apps', appRoutes);
app.use('/api/learning', learningRoutes);
app.use('/api/people', peopleRoutes);
app.use('/api/life', lifeRoutes);
app.use('/api/credits', creditRoutes);

// OAuth routes — browser-facing callbacks (no /api prefix, no auth header)
app.use('/oauth', oauthCallbackRoutes);

// OAuth URL generation (authenticated, under /api)
app.use('/api/oauth', oauthApiRoutes);

// Trigger webhooks (called by external services like Twilio)
app.use('/triggers', triggerRoutes);

// ── Static assets (logo, Indy avatar, tool icons) — always on ─────────────────
// The landing page (site v0/landing_site.html) references /Indy.png, /gmail.svg,
// etc. as absolute paths. It lives outside the Vite project, so those only
// resolve once Frontend/public is actually served — this used to happen only
// as a side effect of the production-only express.static(distPath) below,
// which meant every icon 404'd (blank images) in any non-production run.
// Serve the public folder directly, unconditionally, so it works everywhere.
{
  const __dir = dirname(fileURLToPath(import.meta.url));
  app.use(express.static(join(__dir, '../Frontend/public')));

  // ── Legal pages ────────────────────────────────────────────────────────────
  // Static, always on, and deliberately registered BEFORE the production
  // catch-all below — otherwise app.get('*') would hand /privacy to the React
  // app, which has no such route and would render a blank shell. External
  // reviewers (Shopify, Google OAuth, Stripe) need these to resolve publicly.
  const siteDir = join(__dir, '../site v0');
  app.get('/legal.css', (req, res) => res.sendFile(join(siteDir, 'legal.css')));
  app.get('/privacy',   (req, res) => res.sendFile(join(siteDir, 'privacy.html')));
  app.get('/terms',     (req, res) => res.sendFile(join(siteDir, 'terms.html')));

  // Grove's consumer page, linked from the landing page's Grove section. Its
  // images live in Frontend/public/grove-media (served by the static line above)
  // — deliberately not /grove/, which would shadow this route with a directory.
  app.get('/grove',     (req, res) => res.sendFile(join(siteDir, 'grove.html')));
}

// ── Serve frontend in production ──────────────────────────────────────────────
// In prod, the Vite build output (Frontend/dist) is served directly from Express.
// This means the frontend and backend share one URL — no CORS, no separate hosting.
if (process.env.NODE_ENV === 'production') {
  const __dir = dirname(fileURLToPath(import.meta.url));
  const distPath = join(__dir, '../Frontend/dist');
  const landingPath = join(__dir, '../site v0/landing_site.html');
  // Serve the landing page at root — but pass OAuth/magic-link callbacks to React
  app.get('/', (req, res) => {
    if (req.query.code || req.query.token_hash) return res.sendFile(join(distPath, 'index.html'));
    res.sendFile(landingPath);
  });
  app.use(express.static(distPath));
  app.get('*', (req, res) => res.sendFile(join(distPath, 'index.html')));
} else {
  // Dev mode still needs the landing page reachable for local testing.
  const __dir = dirname(fileURLToPath(import.meta.url));
  const landingPath = join(__dir, '../site v0/landing_site.html');
  app.get('/', (req, res) => {
    if (req.query.code || req.query.token_hash) return res.redirect('http://localhost:5173/');
    res.sendFile(landingPath);
  });

  // Dev-only preview of the in-progress redesign draft — not linked from
  // anywhere, not part of the real routing, just so it can be opened
  // same-origin (its /Noctus_logo.png etc. references only resolve that way).
  // Remove this route once a decision is made on the redesign.
  app.get('/preview-redesign', (req, res) => {
    res.sendFile(join(__dir, '../site v0/noctus_landing_up.html'));
  });
}

// Global error handler — never expose stack traces to the client
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  console.error(`[ERROR] [${req.id}] ${err.message}`);
  const message = status < 500 ? (err.message || 'Bad request') : 'Internal server error';
  res.status(status).json({ error: message });
});

// Wrap Express in an HTTP server so WebSocket servers can share the same port
const server = http.createServer(app);

attachChatServer(server);   // WebSocket at /ws/chat
attachCallsServer(server);  // WebSocket at /ws/calls

server.listen(PORT, () => {
  console.log(`Noctus backend running on http://localhost:${PORT}`);
  console.log(`  WebSocket chat:  ws://localhost:${PORT}/ws/chat`);
  console.log(`  WebSocket calls: ws://localhost:${PORT}/ws/calls`);
  console.log(`  Supabase: ${(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) ? 'connected' : 'in-memory fallback (add SUPABASE_SERVICE_KEY)'}`);
  const aiLabel = process.env.GROQ_API_KEY      ? 'Groq (free — GPT-OSS 120B)'
               : process.env.CEREBRAS_API_KEY  ? 'Cerebras (free — Llama 3.3 70B)'
               : process.env.TOGETHER_API_KEY  ? 'Together AI (paid)'
               : process.env.ANTHROPIC_API_KEY ? 'Anthropic Claude'
               : process.env.OPENAI_API_KEY    ? 'OpenAI'
               : 'none — add GROQ_API_KEY to .env (free at console.groq.com)';
  console.log(`  AI: ${aiLabel}`);
  console.log(`  Twilio: ${process.env.TWILIO_AUTH_TOKEN ? 'configured (PSTN calls)' : 'not configured — using WebRTC for calls'}`);

  startCronTriggers();
  startAppScheduler();
  startLoops();
  startLearning();
  startWeeklyBillingCron();
});

// ── Weekly billing cron — Sunday 00:00 UTC ───────────────────────────────────
// Set DISABLE_BILLING_CRON=true on every replica except one in multi-instance deploys
// to prevent duplicate invoicing.

function startWeeklyBillingCron() {
  if (!process.env.STRIPE_SECRET_KEY || !isConfigured()) return;
  if (process.env.DISABLE_BILLING_CRON === 'true') {
    console.log('[billing-cron] Disabled on this instance (DISABLE_BILLING_CRON=true)');
    return;
  }

  console.warn('[billing-cron] Running invoice cron on this instance - set DISABLE_BILLING_CRON=true on all but ONE instance in multi-instance deploys to prevent duplicate invoices.');

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

  // node-cron: every Sunday at 00:00 UTC
  cron.schedule('0 0 * * 0', async () => {
    console.log('[billing-cron] Running weekly invoice generation…');
    try {
      const { data: subs } = await supabase()
        .from('subscriptions')
        .select('uid, stripe_customer_id')
        .not('stripe_customer_id', 'is', null);

      for (const sub of subs || []) {
        try {
          const unbilledRows = await getUnbilledRows(sub.uid);
          const totalCents   = unbilledRows.reduce((s, r) => s + (r.costCents || 0), 0);
          if (totalCents < 1) continue;

          const inv = await stripe.invoices.create({
            customer:           sub.stripe_customer_id,
            auto_advance:       false,
            collection_method:  'charge_automatically',
            description:        `Noctus agent executions — ${unbilledRows.length} runs`,
          });
          await stripe.invoiceItems.create({
            customer:    sub.stripe_customer_id,
            invoice:     inv.id,
            amount:      totalCents,
            currency:    'usd',
            description: `${unbilledRows.length} agent execution${unbilledRows.length !== 1 ? 's' : ''}`,
          });
          const finalised = await stripe.invoices.finalizeInvoice(inv.id, { auto_advance: true });
          await markBilled(unbilledRows.map(r => r.id), finalised.id);
          console.log(`[billing-cron] Invoiced ${sub.uid}: $${(totalCents / 100).toFixed(2)} (${unbilledRows.length} runs)`);
        } catch (e) {
          console.error(`[billing-cron] Failed for ${sub.uid}:`, e.message);
        }
      }
    } catch (e) {
      console.error('[billing-cron] Error:', e.message);
    }
  }, { timezone: 'UTC' });

  console.log('[billing-cron] Scheduled: Sunday 00:00 UTC');
}
