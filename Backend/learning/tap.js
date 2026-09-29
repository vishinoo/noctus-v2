/**
 * The learning tap: Express middleware mounted in front of /api/apps that
 * records what each request changed, without the app routes knowing.
 *
 * For a request that can change an app, it reads the app before the route
 * runs and again after the response has gone out, and records the
 * difference (widgets removed, agents rewritten, rows logged, files
 * re-sorted…). Any new route under /api/apps is covered automatically.
 * All of this happens after the response is sent: a failure here is logged
 * and never reaches the user.
 */
import { getAppInstance } from '../data/appStore.js';
import { record, recordBuilt, recordOpened, recordChanges } from './events.js';
import { classifyKind } from './kinds.js';
import { putAppInstance } from '../data/appStore.js';

// Top-level paths under /api/apps that are not an app id.
const NOT_AN_ID = new Set(['catalog', 'build', 'me', 'indy', 'market', 'mine']);

function parse(req) {
  const parts = req.path.split('/').filter(Boolean);
  const id = parts[0] && !NOT_AN_ID.has(parts[0]) ? parts[0] : null;
  return { parts, id, rest: parts.slice(1) };
}

// Where an edit came from, from the route that made it.
function sourceOf(req, rest) {
  if (req.path === '/indy' || rest.join('/') === 'dashboard/edit' || rest[0] === 'agents' && rest[2] === 'edit') return 'indy';
  if (rest[0] === 'commands') return req.body?.source === 'indy' ? 'indy' : 'command';
  return 'manual';
}

/** Give a newly built app its kind (asking the model only if keywords can't tell) and keep it. */
async function labelKind(instanceId) {
  const inst = await getAppInstance(instanceId);
  if (!inst || inst.appKind) return inst;
  inst.appKind = await classifyKind(inst);
  // Re-read before writing: the user may already have changed the app.
  const latest = await getAppInstance(instanceId);
  if (!latest) return null;
  latest.appKind = inst.appKind;
  return putAppInstance(latest);
}

export function learningTap(req, res, next) {
  const { parts, id, rest } = parse(req);
  const mutating = req.method !== 'GET';
  const instanceId = id || (req.path === '/indy' ? req.body?.instanceId : null);
  // Reading the app first costs one lookup; only mutating requests on an app need it.
  // A copy: the dev file store hands out the live object, which the route then changes in place.
  const before = mutating && instanceId
    ? getAppInstance(instanceId).then(i => (i ? structuredClone(i) : null)).catch(() => null) : Promise.resolve(null);

  let body = null;
  const json = res.json.bind(res);
  res.json = (b) => { body = b; return json(b); };

  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.user?.uid) return;
    const uid = req.user.uid;
    setImmediate(async () => {
      try {
        // A new app: built from a description, or added from the catalog.
        if (req.method === 'POST' && (req.path === '/build' || (parts[0] === 'catalog' && rest[1] === 'add'))) {
          const newId = body?.instance?.instanceId;
          if (!newId) return;
          const inst = (await labelKind(newId)) || body.instance;
          recordBuilt(inst, uid, req.path === '/build' ? 'build' : 'catalog');
          return;
        }
        if (!instanceId) return;
        if (req.method === 'GET' && rest.length === 0) {
          const inst = body?.instance;
          if (inst?.uid === uid) recordOpened(inst, uid);
          return;
        }
        if (!mutating) return;
        const was = await before;
        if (!was || was.uid !== uid) return;
        if (req.method === 'DELETE' && rest.length === 0) { record(was, uid, [{ type: 'app.deleted', target: 'app' }]); return; }

        const now = await getAppInstance(instanceId).catch(() => null);
        const semantic = [];
        if (rest[0] === 'commands') {
          const cmd = String(req.body?.text || req.body?.command || '').trim().split(/\s+/)[0].toLowerCase();
          const def = (was.commands || []).find(c => c.name.toLowerCase() === cmd);
          semantic.push({ type: 'command.run', target: `command:${def?.agent ? 'agent' : 'data'}`, data: { command: cmd || null, data: !!def?.effect } });
        }
        if (rest[0] === 'agents' && rest[2] === 'run') semantic.push({ type: 'agent.ran', target: 'agent', data: { agentKey: rest[1] } });
        if (rest[0] === 'outputs' && rest[2] === 'act') semantic.push({ type: 'output.acted', target: 'output', data: { action: req.body?.action || null } });
        if (rest[0] === 'practice') semantic.push({ type: 'practice.run', target: 'practice' });
        if (rest[0] === 'market' && rest[1] === 'refresh') semantic.push({ type: 'data.refreshed', target: 'market' });
        if (semantic.length) record(now || was, uid, semantic);
        if (now) recordChanges(was, now, uid, sourceOf(req, rest));
      } catch (e) {
        console.warn('[learning] tap:', e.message);
      }
    });
  });
  next();
}
