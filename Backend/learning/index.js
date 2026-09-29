/**
 * Starts the learning loop: loads what was learned into memory at boot, and
 * runs the learner once a night (LEARNING.nightlyHour, server time). Set
 * LEARNING_SCHEDULER=off on all but one server if you run several.
 */
import { LEARNING as L } from './config.js';
import { learn } from './learn.js';
import { refreshCache } from './brief.js';
import { flush } from './store.js';

export { learningTap } from './tap.js';

let lastRunDay = null;

export function startLearning() {
  refreshCache().catch(e => console.warn('[learning] loading verdicts:', e.message));
  if (process.env.LEARNING_SCHEDULER === 'off') return;
  const tick = async () => {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    if (now.getHours() !== L.nightlyHour || lastRunDay === day) return;
    lastRunDay = day;
    try {
      const r = await learn();
      console.log(`[learning] nightly run: ${r.scoredApps} apps scored, ${r.features} features, ${r.newRules} new rules to review`);
    } catch (e) {
      console.warn('[learning] nightly run failed:', e.message);
    }
  };
  setInterval(tick, 10 * 60 * 1000).unref?.();
  // Don't lose queued events on a normal shutdown.
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { flush().finally(() => process.exit(0)); });
}
