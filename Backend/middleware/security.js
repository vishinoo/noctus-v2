import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'crypto';

// ── Helmet ────────────────────────────────────────────────────────────────────
// CSP is always enabled (fail-closed) regardless of NODE_ENV. It can only be
// disabled behind an explicit, loudly-logged opt-out: DISABLE_CSP='true'.
const cspDisabled = process.env.DISABLE_CSP === 'true';

export const helmetMiddleware = helmet({
  contentSecurityPolicy: cspDisabled ? false : {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'", "'unsafe-inline'"],
      styleSrc:    ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      imgSrc:      ["'self'", 'data:', 'blob:', 'https:'], // blob: previews a picked picture before upload
      connectSrc:  ["'self'", 'https://*.supabase.co', 'wss://*.supabase.co'],
      fontSrc:     ["'self'", 'https://fonts.gstatic.com'],
      objectSrc:   ["'none'"],
      mediaSrc:    ["'none'"],
      frameSrc:    ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
});

if (cspDisabled) {
  console.warn('[security] WARNING: Content-Security-Policy is DISABLED (DISABLE_CSP=true). This weakens production security and should only be used for local development/troubleshooting.');
}

// ── Rate limiters ──────────────────────────────────────────────────────────────

// Auth: conservative — 20 req / 15 min per IP
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// General API: 120 req / min per IP
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Webhook endpoints (Twilio, Telnyx, Shopify, generic):
// More permissive because external services can send bursts, but still capped.
export const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook requests.' },
});

// ── Request ID ─────────────────────────────────────────────────────────────────
// Stamps every request with a unique ID so logs are traceable.
export function requestId(req, _res, next) {
  req.id = crypto.randomUUID();
  next();
}

// ── CORS allowed origins ───────────────────────────────────────────────────────
export const allowedOrigins =
  process.env.NODE_ENV === 'production'
    ? [process.env.FRONTEND_URL].filter(Boolean)
    // DEV_ORIGINS adds more (comma-separated), e.g. a second checkout's dev UI.
    : ['http://localhost:5173', 'http://localhost:4000', ...(process.env.DEV_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)];
