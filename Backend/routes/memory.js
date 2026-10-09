/**
 * The user's memory (engine/userMemory.js). Mounted at /api/apps ahead of appRoutes.
 *
 *   GET    /me/memory          { facts, basics }  what Noctus knows, and the basics it asks for
 *   POST   /me/memory          { facts: [{ label, value }] }  add or update
 *   DELETE /me/memory/:id
 *   POST   /me/memory/resume   multipart "file": read a resume or bio into the memory
 */
import { Router } from 'express';
import multer from 'multer';
import { verifyToken } from '../middleware/auth.js';
import { getFacts, mergeFacts, deleteFact, rememberFrom, BASICS } from '../engine/userMemory.js';
import { extractFileText, SUPPORTED_KNOWLEDGE_EXTS } from '../lib/extractFileText.js';

export const memoryRoutes = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const basics = BASICS.map(({ label, ask }) => ({ label, ask }));

memoryRoutes.get('/me/memory', verifyToken, async (req, res) => {
  res.json({ facts: await getFacts(req.user.uid).catch(() => []), basics });
});

memoryRoutes.post('/me/memory', verifyToken, async (req, res) => {
  const facts = (Array.isArray(req.body?.facts) ? req.body.facts : []).filter(f => f && String(f.label || '').trim() && String(f.value || '').trim()).slice(0, 20);
  if (!facts.length) return res.status(400).json({ error: 'Add at least one thing about you.' });
  res.json({ facts: await mergeFacts(req.user.uid, facts, 'you'), basics });
});

memoryRoutes.delete('/me/memory/:id', verifyToken, async (req, res) => {
  res.json({ facts: await deleteFact(req.user.uid, req.params.id), basics });
});

memoryRoutes.post('/me/memory/resume', verifyToken, upload.single('file'), async (req, res) => {
  try {
    const f = req.file;
    const ext = f?.originalname.split('.').pop()?.toLowerCase() || '';
    if (!f || !SUPPORTED_KNOWLEDGE_EXTS.includes(ext)) return res.status(400).json({ error: 'Upload a PDF, Word or text file.' });
    const text = await extractFileText(f.buffer, f.originalname).catch(() => '');
    if (!text.trim()) return res.status(422).json({ error: 'That file has no readable text (a scanned image?). Try a PDF exported from Word or Google Docs.' });
    const n = await rememberFrom(req.user.uid, text, 'resume');
    res.json({ facts: await getFacts(req.user.uid), basics, learned: n });
  } catch (e) {
    console.error('[memory] resume failed:', e);
    res.status(500).json({ error: 'Couldn’t read that file. Try again.' });
  }
});
