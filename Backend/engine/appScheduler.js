/**
 * Runs app agents on their schedules.
 *
 * Once a minute, every instance's agents with a schedule that is switched on
 * are checked against the current minute *in the instance's own timezone*
 * (captured from the browser when the app was created), so "Mondays 7:00 am"
 * means 7 am where the user is, not on the server.
 *
 * A minute-granularity guard keeps a slow tick from firing the same agent
 * twice. Like the legacy cron triggers, this assumes one server process; with
 * several, set APP_SCHEDULER=off on all but one.
 */
import cron from 'node-cron';
import { listAllInstanceFields, getAppInstance } from '../data/appStore.js';
import { runAgent, automationsOf, eachRows } from './appRunner.js';
import { checkReplies } from './replies.js';
import { syncSheets } from './sheets.js';
import { withMeter } from '../billing/meter.js';
import { creditAllowance } from '../billing/gate.js';

// Out-of-credit skips are logged once a day per user, not once a minute.
const outNoted = new Map();
function noteOutOfCredits(uid) {
  const day = new Date().toISOString().slice(0, 10);
  if (outNoted.get(uid) === day) return;
  outNoted.set(uid, day);
  console.log(`[appScheduler] ${uid} is out of credits; scheduled runs paused until they top up or renew.`);
}

const fired = new Map(); // `${instanceId}:${agentKey}` → minute key last fired

/** Does a 5-field cron expression match this date's fields? */
export function cronMatches(expr, parts) {
  const fields = String(expr || '').trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [min, hour, dom, mon, dow] = fields;
  const domMatch = fieldMatches(dom, parts.day, 1, 31);
  const dowMatch = fieldMatches(dow, parts.weekday, 0, 7, true);
  // Deliberately stricter than classic cron: when both day fields are set,
  // BOTH must match. That makes "0 9 1-7 * 1" mean "the first Monday", which is
  // what an app schedule means by it (classic cron would fire on the 1st-7th
  // *and* every Monday).
  const dayOk = domMatch && dowMatch;
  return fieldMatches(min, parts.minute, 0, 59)
    && fieldMatches(hour, parts.hour, 0, 23)
    && fieldMatches(mon, parts.month, 1, 12)
    && dayOk;
}

function fieldMatches(field, value, lo, hi, isDow = false) {
  return field.split(',').some(part => {
    const [range, stepStr] = part.split('/');
    const step = stepStr ? parseInt(stepStr, 10) : 1;
    let a = lo, b = hi;
    if (range !== '*') {
      const [x, y] = range.split('-').map(n => parseInt(n, 10));
      a = x; b = Number.isNaN(y) || y === undefined ? (stepStr ? hi : x) : y;
    }
    for (let v = a; v <= b; v += step) {
      if (v === value || (isDow && v === 7 && value === 0)) return true;
    }
    return false;
  });
}

/** The wall-clock fields of `date` in an IANA timezone. */
export function zonedParts(date, timeZone = 'UTC') {
  let tz = timeZone;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = 'UTC'; }
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false, weekday: 'short',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { minute: +p.minute, hour: +p.hour % 24, day: +p.day, month: +p.month, weekday, key: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` };
}

export async function tick(now = new Date()) {
  // Only what's needed to decide (agents, time zone, sheets): the full app is loaded
  // once something is actually due, not every app's rows every minute.
  const index = await listAllInstanceFields(['agents', 'timezone', 'sheets']).catch(err => {
    console.warn('[appScheduler] could not list instances:', err.message);
    return [];
  });
  for (const lite of index) {
    // Linked Google Sheets refresh every 15 minutes (stale ones only).
    if (lite.sheets && Object.keys(lite.sheets).length) {
      getAppInstance(lite.instanceId).then(full => full && syncSheets(full, { staleOnly: true })).catch(err => console.warn('[appScheduler] sheet sync:', err.message));
    }
    const parts = zonedParts(now, lite.timezone || process.env.APP_SCHEDULE_TZ || 'UTC');
    const due = [];
    for (const agent of lite.agents || []) {
      if (agent.enabled === false) continue;
      for (const s of automationsOf(agent).filter(x => x.type === 'schedule' && x.on)) {
        if (!cronMatches(s.cron, parts)) continue;
        const key = `${lite.instanceId}:${agent.key}:${s.id}`;
        if (fired.get(key) === parts.key) continue;
        fired.set(key, parts.key);
        due.push({ agentKey: agent.key, s });
      }
    }
    if (!due.length) continue;
    const inst = await getAppInstance(lite.instanceId).catch(() => null);
    if (!inst) continue;
    for (const { agentKey, s } of due) {
      const agent = (inst.agents || []).find(a => a.key === agentKey);
      if (!agent || agent.enabled === false) continue;
      // An agent that owns a batch command that waits on time (a daily follow-up)
      // works through the rows that are due; with none due today, there's nothing
      // to run. A launch ("/reach <campaign>") is never run by the clock.
      const batch = (inst.commands || []).find(c => c.agent === agent.key && c.each?.due);
      const each = batch ? eachRows(inst, batch.each, '') : null;
      if (each && !each.rows.length) continue;
      // Charged to the app's owner; skipped (not failed) when they're out of credits.
      withMeter({ uid: inst.uid, action: 'automation', app: inst.instanceId }, async () => {
        const allowed = await creditAllowance(inst.uid);
        if (!allowed.ok) return noteOutOfCredits(inst.uid);
        return runAgent(inst, agent.key, { request: s.task || `Run ${agent.name}`, source: 'schedule', outputType: agent.outputType || 'Scheduled run', each });
      }).catch(err => console.warn(`[appScheduler] ${inst.name} · ${agent.name} skipped:`, err.message));
    }
  }
}

export function startAppScheduler() {
  if (process.env.APP_SCHEDULER === 'off') {
    console.log('[appScheduler] off (APP_SCHEDULER=off)');
    return;
  }
  cron.schedule('* * * * *', () => { tick().catch(err => console.error('[appScheduler] tick failed:', err)); });
  // Replies to emails Noctus sent: the person's row moves to Replied and follow-ups stop (engine/replies.js).
  cron.schedule('*/10 * * * *', () => { checkReplies().catch(err => console.error('[appScheduler] reply check failed:', err)); });
  console.log('[appScheduler] running app schedules every minute');
}
