/**
 * Undo for AI changes to the open app (Backend/routes/undo.js).
 *
 *   ⌘Z / Ctrl+Z   undoes the latest change Indy or the ask box made, unless
 *                 you're typing in a field (then it's the field's own undo).
 *   After Indy changes the app, a toast says what changed, with Undo.
 *
 * The page is refreshed the same way Indy updates it (sendToApp view).
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../../lib/api.js';
import { sendToApp, APP_EVENT } from '../lib/v2store.js';

const appIdOf = (pathname) => pathname.match(/^\/apps\/([^/?#]+)/)?.[1] || null;
const typing = (el) => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

async function undo(id, changeId) {
  try {
    const { data } = await api.post(`/apps/${id}/undo`, changeId ? { changeId } : {});
    const view = (await api.get(`/apps/${id}`)).data;
    sendToApp({ type: 'view', view, keepMode: true });
    toast.success(`Undid ${data.undone}${data.kept.length ? `. Kept your later edits to ${data.kept.join(', ')}.` : ''}`, { id: 'undo' });
  } catch (e) {
    toast.error(e.response?.data?.error || 'Nothing to undo.', { id: 'undo' });
  }
}

export default function UndoKeys() {
  const { pathname } = useLocation();
  const id = appIdOf(pathname);
  const lastOffered = useRef(null);

  // ⌘Z / Ctrl+Z on an app page.
  useEffect(() => {
    if (!id) return;
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
      if (typing(document.activeElement)) return;
      e.preventDefault();
      undo(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id]);

  // When Indy updates the app, offer Undo for what it just did.
  useEffect(() => {
    if (!id) return;
    const onApp = async (e) => {
      if (e.detail?.type !== 'view' || e.detail?.keepMode) return; // our own refresh passes keepMode
      await new Promise(r => setTimeout(r, 400)); // the snapshot is taken right after the response
      try {
        const { change } = (await api.get(`/apps/${id}/undo`)).data;
        if (!change || change.id === lastOffered.current || Date.now() - Date.parse(change.at) > 15000) return;
        lastOffered.current = change.id;
        toast((t) => (
          <span className="undo-toast">
            <span>Changed {change.parts.join(', ')}</span>
            <button className="btn g sm" onClick={() => { toast.dismiss(t.id); undo(id, change.id); }}>Undo <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+'}Z</kbd></button>
          </span>
        ), { id: `undo-offer-${change.id}`, duration: 8000 });
      } catch { /* nothing to offer */ }
    };
    window.addEventListener(APP_EVENT, onApp);
    return () => window.removeEventListener(APP_EVENT, onApp);
  }, [id]);

  return null;
}
