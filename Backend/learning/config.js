/**
 * Every knob the learning loop has, in one place. Change a number here, run
 * the learner again (POST /api/learning/run, or wait for the nightly run)
 * and the insights page shows the effect. Nothing else needs to change.
 */
export const LEARNING = {
  // ── What makes an app "successful" (each part is 0..1, then blended) ──────
  weights: {
    retention: 0.45,    // still being used 7 / 14 / 30 days after it was built
    consistency: 0.35,  // active days per week over the last two weeks
    engagement: 0.20,   // meaningful actions (logs, runs, uploads) per active day
  },
  // Active days in a fortnight that count as fully consistent (8 → about 4 days a week).
  // Lower it and more apps look equally good; raise it and only daily habits score high.
  consistentDays: 8,
  // Meaningful actions per active day that count as fully engaged.
  engagedActionsPerDay: 3,
  // Retention checkpoints, in days after the app was built.
  retentionDays: [7, 14, 30],
  // An app younger than this has no score yet (too early to judge).
  minAppAgeDays: 7,
  // Events older than this are ignored when learning.
  windowDays: 180,

  // ── How features are judged ─────────────────────────────────────────────────
  // Every feature an app was generated with shares its app's score. On top of
  // that, direct signals on the feature itself count as extra evidence:
  direct: {
    removed: 1.0,       // the user removed this widget / deleted this agent → a failure
    disabled: 0.8,      // switched an agent off
    added: 0.8,         // the user added this widget / agent themselves → a success
    usedOften: 0.5,     // the widget was interacted with on several days
    usedDays: 3,        //   …"several" means this many distinct days
  },
  // Small samples lean on the kind-wide (then all-apps) average by this many
  // pseudo-apps, so three apps can't swing a verdict.
  priorStrength: 6,
  // A feature needs at least this many apps before it's called a winner/loser.
  minApps: 8,
  // …and must beat (or trail) its kind's average app score by this much.
  minLift: 0.08,
  // One person's own habits override the global verdict for them after this many of their apps.
  minAppsPersonal: 3,

  // ── How it's applied ────────────────────────────────────────────────────────
  // Share of builds that ignore the "avoid" list, so losers still get the odd
  // second chance and new evidence keeps coming in.
  exploreRate: 0.15,
  // How many winners / losers go into the brief the app builder reads.
  briefTop: 5,
  // At build time, widgets that are clear losers for this kind are dropped from
  // a generated dashboard (never from one the user edits), unless exploring.
  dropLosersAtBuild: true,

  // ── The review queue ────────────────────────────────────────────────────────
  // A pattern this strong becomes a proposed generator rule for review.
  rule: { minApps: 15, minLift: 0.12 },
  // A feature edited (resized, rewritten) in at least this share of apps that
  // have it is flagged as friction: make it easier, or generate it better.
  friction: { minApps: 8, minRate: 0.35 },

  // ── Housekeeping ────────────────────────────────────────────────────────────
  // Hour of day (server time) the nightly learning run happens.
  nightlyHour: 3,
  // Who may open the insights page and approve rules (comma-separated uids in
  // LEARNING_ADMINS). In development the dev user always can.
  admins: () => String(process.env.LEARNING_ADMINS || '').split(',').map(s => s.trim()).filter(Boolean),
};
