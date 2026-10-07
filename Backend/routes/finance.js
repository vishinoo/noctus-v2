/**
 * Live market data for the finance widgets (watchlist, positions, price
 * chart): quotes and price history from Yahoo Finance via lib/market.js.
 * Mounted at /api/apps ahead of appRoutes (server.js).
 *
 *   GET /market/quotes?symbols=AAPL,MSFT     { quotes: { AAPL: {...} } }
 *   GET /market/history?symbol=AAPL&range=6mo { history: { points: [{ t, c }], ... } }
 *   GET /market/histories?symbols=…&range=1mo  sparklines for several at once
 */
import { Router } from 'express';
import { verifyToken } from '../middleware/auth.js';
import { quotes, history } from '../lib/market.js';

export const financeRoutes = Router();
const list = (v) => String(v || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 40);

financeRoutes.get('/market/quotes', verifyToken, async (req, res) => {
  res.json({ quotes: await quotes(list(req.query.symbols)).catch(() => ({})) });
});

financeRoutes.get('/market/history', verifyToken, async (req, res) => {
  res.json({ history: await history(req.query.symbol, String(req.query.range || '1mo')).catch(() => null) });
});

financeRoutes.get('/market/histories', verifyToken, async (req, res) => {
  const syms = list(req.query.symbols).slice(0, 20);
  const out = {};
  for (let i = 0; i < syms.length; i += 5) {
    const got = await Promise.all(syms.slice(i, i + 5).map(s => history(s, String(req.query.range || '1mo')).catch(() => null)));
    got.forEach((h, j) => { if (h) out[syms[i + j].toUpperCase()] = { points: h.points.map(p => p.c), changePct: h.changePct }; });
  }
  res.json({ histories: out });
});
