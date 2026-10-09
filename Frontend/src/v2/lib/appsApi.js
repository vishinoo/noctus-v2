/**
 * Thin client for /api/apps. Every call returns the response body and throws
 * an Error whose message is the server's own explanation, so screens can show
 * it as-is.
 */
import api from '../../lib/api.js';

const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } };

async function call(p) {
  try { return (await p).data; }
  catch (err) {
    const e = new Error(err.response?.data?.error || err.message || 'Something went wrong.');
    e.status = err.response?.status;
    e.requiresPayment = !!err.response?.data?.requiresPayment;
    e.notConnected = !!err.response?.data?.notConnected;
    e.requiresCredits = !!err.response?.data?.requiresCredits;
    e.planLimit = !!err.response?.data?.planLimit;
    // An agent that writes as the user needs to know who they are: the shell opens the form (components/AboutYou.jsx).
    if (err.response?.data?.needsProfile) {
      e.needsProfile = err.response.data.needsProfile;
      window.dispatchEvent(new CustomEvent('v2:needs-profile', { detail: { missing: e.needsProfile } }));
    }
    throw e;
  }
}

export const appsApi = {
  catalog:      ()          => call(api.get('/apps/catalog')),
  listing:      (appId)     => call(api.get(`/apps/catalog/${appId}`)),
  like:         (appId)     => call(api.post(`/apps/catalog/${appId}/like`)),
  add:          (appId)     => call(api.post(`/apps/catalog/${appId}/add`, { timezone: tz() })),
  templates:    ()          => call(api.get('/apps/templates')),
  unpublish:    (appId)     => call(api.delete(`/apps/published/${appId}`)),
  build:        (prompt)    => call(api.post('/apps/build', { prompt, timezone: tz() })),

  mine:         ()          => call(api.get('/apps')),
  get:          (id)        => call(api.get(`/apps/${id}`)),
  update:       (id, patch) => call(api.patch(`/apps/${id}`, patch)),
  remove:       (id)        => call(api.delete(`/apps/${id}`)),
  command:      (id, text, source, scope) => call(api.post(`/apps/${id}/commands`, { text, source, ...(scope ? { scope } : {}) })),
  setCategories: (id, body) => call(api.put(`/apps/${id}/categories`, body)),
  ask:          (id, text)    => call(api.post(`/apps/${id}/ask`, { text })),
  setGoal:      (id, body)    => call(api.put(`/apps/${id}/goal`, body)),
  // The goal loop and background workers (Backend/routes/loop.js).
  loop:         (id)          => call(api.get(`/apps/${id}/loop`)),
  reviewLoop:   (id)          => call(api.post(`/apps/${id}/loop/review`)),
  decideChange: (id, cid, keep) => call(api.post(`/apps/${id}/loop/changes/${cid}`, { keep })),
  answerAsk:    (id, aid, body) => call(api.post(`/apps/${id}/loop/asks/${aid}`, body)),
  setLoop:      (id, patch)   => call(api.patch(`/apps/${id}/loop`, patch)),
  startJob:     (id, body)    => call(api.post(`/apps/${id}/jobs`, body)),
  cancelJob:    (id, jid)     => call(api.post(`/apps/${id}/jobs/${jid}/cancel`)),
  fromLink:     (id, collection, url) => call(api.post(`/apps/${id}/from-link`, { collection, url })),
  // Live market data for the finance widgets (Backend/routes/finance.js).
  quotes:       (symbols)     => call(api.get('/apps/market/quotes', { params: { symbols: symbols.join(',') } })),
  history:      (symbol, range) => call(api.get('/apps/market/history', { params: { symbol, range } })),
  histories:    (symbols, range) => call(api.get('/apps/market/histories', { params: { symbols: symbols.join(','), range } })),
  linkSheet:    (id, collection, url) => call(api.put(`/apps/${id}/sheets/${collection}`, { url })),
  syncSheets:   (id, staleOnly = false) => call(api.post(`/apps/${id}/sheets/sync`, { staleOnly })),
  clearSample:  (id)        => call(api.post(`/apps/${id}/clear-sample`)),
  setRows:      (id, collection, rows) => call(api.put(`/apps/${id}/data/${collection}`, { rows })),
  saveDashboard: (id, widgets) => call(api.put(`/apps/${id}/dashboard`, { widgets })),
  editDashboard: (id, request) => call(api.post(`/apps/${id}/dashboard/edit`, { request })),
  setIntegrations: (id, keys) => call(api.put(`/apps/${id}/integrations`, { keys })),
  setUploads:   (id, uploads) => call(api.put(`/apps/${id}/uploads`, { uploads })),
  moveFile:     (id, fileId, uploadKey) => call(api.patch(`/apps/${id}/files/${fileId}`, { uploadKey })),
  patchFile:    (id, fileId, patch) => call(api.patch(`/apps/${id}/files/${fileId}`, patch)),
  practice:     (id, question, good, answer) => call(api.post(`/apps/${id}/practice`, { question, good, answer })),
  marketSearch: (q)          => call(api.get('/apps/market/search', { params: { q } })),
  marketRefresh: (id)        => call(api.post(`/apps/${id}/market/refresh`)),
  revise:       (id, oid, message) => call(api.post(`/apps/${id}/outputs/${oid}/revise`, { message })),
  act:          (id, oid, kind, index, payload, manual = false) => call(api.post(`/apps/${id}/outputs/${oid}/act`, { kind, index, payload, ...(manual ? { manual: true } : {}) })),
  actAll:       (id, oid, edits) => call(api.post(`/apps/${id}/outputs/${oid}/act-all`, { edits })),
  addToCalendar: (id, oid, events, timezone) => call(api.post(`/apps/${id}/outputs/${oid}/calendar`, { events, timezone })),
  addAgent:     (id, body)   => call(api.post(`/apps/${id}/agents`, body)),
  deleteAgent:  (id, key)    => call(api.delete(`/apps/${id}/agents/${key}`)),

  updateAgent:  (id, key, patch)    => call(api.patch(`/apps/${id}/agents/${key}`, patch)),
  compileBrief: (id, key, body)     => call(api.post(`/apps/${id}/agents/${key}/brief`, body)),
  saveWorkflow: (id, key, workflow) => call(api.put(`/apps/${id}/agents/${key}/workflow`, { workflow })),
  runAgent:     (id, key, request)  => call(api.post(`/apps/${id}/agents/${key}/run`, { request })),

  upload: (id, file, uploadKey, extra = {}) => {
    const form = new FormData();
    form.append('file', file);
    if (uploadKey) form.append('uploadKey', uploadKey);
    for (const [k, v] of Object.entries(extra)) if (v) form.append(k, v);
    return call(api.post(`/apps/${id}/files`, form, { headers: { 'Content-Type': 'multipart/form-data' } }));
  },
  deleteFile:   (id, fileId) => call(api.delete(`/apps/${id}/files/${fileId}`)),

  outputs:      (id)         => call(api.get(`/apps/${id}/outputs`)),
  output:       (id, oid)    => call(api.get(`/apps/${id}/outputs/${oid}`)),
  deleteOutput: (id, oid)    => call(api.delete(`/apps/${id}/outputs/${oid}`)),
  emailOutput:  (id, oid, to) => call(api.post(`/apps/${id}/outputs/${oid}/email`, to ? { to } : {})),

  publish:      (id, body)   => call(api.post(`/apps/${id}/publish`, body)),
  profile:      ()           => call(api.get('/apps/me/profile')),
  saveProfile:  (patch)      => call(api.patch('/apps/me/profile', patch)),
  usage:        ()           => call(api.get('/apps/me/usage')),
  indy:         (message, instanceId, history, context) => call(api.post('/apps/indy', { message, instanceId, history, context })),
};

export const fmtCount = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n || 0);

export function timeAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return new Date(iso).toLocaleDateString(undefined, { weekday: 'short' });
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
