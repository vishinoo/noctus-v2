/**
 * Replies to what Noctus sent. Every email sent through Gmail keeps its
 * thread (routes/apps.js /act and /act-all record threadId); every ten
 * minutes the threads from the last three weeks are checked. When someone
 * answers:
 *   - their row moves to the list's "replied" status (Replied, Responded…),
 *     so follow-ups stop (a batch's "unless" skips it) and the pipeline is right;
 *   - the reply shows up in the app as a result ("Reply from Maya Chen");
 *   - the email's record keeps the reply, so it's only handled once.
 * Without Google connected, or for emails sent by SMTP or from the user's own
 * mail app, there's no thread to watch and nothing happens.
 */
import { v4 as uuidv4 } from 'uuid';
import { listAllAppInstances, listAppOutputs, putAppOutput } from '../data/appStore.js';
import { actionBlocks, applyUpdates } from './appRunner.js';
import { threadReplies } from './appActions.js';

const WINDOW = 21 * 86400e3;
const PER_TICK = 200;   // threads looked at per run, across all apps

/** The row an email was about: its first update's target, or the row with its address. */
function rowFor(inst, out, index, to) {
  const u = (actionBlocks(out.body, 'email')[index]?.updates || []).find(x => x?.collection && x.match && inst.collections?.[x.collection]);
  if (u) return { collection: u.collection, match: u.match };
  const addr = String(to || '').split(',')[0].trim().toLowerCase();
  for (const [k, c] of Object.entries(inst.collections || {})) {
    const ef = c.fields.find(f => /e-?mail/i.test(f));
    if (ef && (inst.data?.[k] || []).some(r => String(r[ef] || '').trim().toLowerCase() === addr)) return { collection: k, match: { [ef]: addr } };
  }
  return null;
}

export async function checkReplies() {
  let budget = PER_TICK;
  const instances = await listAllAppInstances().catch(() => []);
  for (const inst of instances) {
    if (budget <= 0) break;
    const outs = await listAppOutputs(inst, 60).catch(() => []);
    for (const out of outs) {
      const acted = out.acted || {};
      const open = Object.entries(acted).filter(([k, a]) => k.startsWith('email:') && a?.threadId && !a.reply && Date.now() - Date.parse(a.at) < WINDOW);
      if (!open.length) continue;
      let changed = false;
      for (const [key, a] of open) {
        if (budget-- <= 0) break;
        const replies = await threadReplies(inst.uid, a.threadId, Date.parse(a.at));
        if (!replies?.length) continue;
        const first = replies[0];
        a.reply = first; changed = true;
        // Their row moves to the list's replied status, so nobody chases them again.
        const target = rowFor(inst, out, Number(key.split(':')[1]) || 0, a.to);
        const col = target && inst.collections[target.collection];
        const sf = col?.fields.find(f => /status|stage/.test(f));
        const replied = sf && ((col.options?.[sf] || []).find(o => /repl|respond|answer/i.test(o)) || (col.options?.[sf]?.length ? null : 'Replied'));
        const moved = replied ? await applyUpdates(inst.instanceId, [{ ...target, set: { [sf]: replied } }]).catch(() => []) : [];
        const who = first.from.replace(/<[^>]+>/, '').replace(/"/g, '').trim() || a.to;
        const now = new Date().toISOString();
        await putAppOutput({
          outputId: uuidv4(), instanceId: inst.instanceId, uid: inst.uid, agentKey: null, type: 'Reply',
          title: `Reply from ${who}`.slice(0, 120), summary: first.snippet.slice(0, 140),
          body: `# Reply from ${who}\n\n${who} answered “${a.subject}”.\n\n> ${first.snippet.replace(/\n+/g, ' ')}\n\n${moved.length ? `${moved.join(' · ')}\n\n` : ''}Open Gmail to read the whole reply and answer.`,
          status: 'done', source: 'reply', createdAt: now, finishedAt: now,
        }).catch(() => {});
      }
      if (changed) await putAppOutput({ ...out, acted }).catch(() => {});
    }
  }
}
