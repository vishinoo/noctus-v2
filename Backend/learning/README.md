# The learning loop

Noctus learns which generated dashboards and agents work, per kind of app, and builds more of what works.

```
 people use their apps ──► events ──► nightly learner ──► verdicts + proposed rules
        ▲                                                   │
        └──── next generated app ◄── builder brief ◄────────┘ (+ rules you approve at /learning)
```

## 1. What gets recorded (`tap.js`, `events.js`, `Frontend/src/v2/lib/track.js`)
- **The tap.** `learningTap` is mounted in front of `/api/apps` in `server.js`. For every request that can change an app, it reads the app before and after and records the difference: widgets added, removed or resized, agents edited, switched off or removed, rows logged, files re-sorted. Every edit is tagged `manual`, `indy` or `command`. New routes under `/api/apps` are covered without changes.
- **Server events.** App built (with the features it was generated with), opened, deleted, commands run, agents run, outputs acted on.
- **Browser events.** Which widgets people actually use (`widget.used`), sent in batches.
- **No personal data.** Only types, ids and counts. The one exception is the text people add when they rewrite an agent's instructions. That is app configuration, and it's kept so the rule drafter can see what the generator should have written.
- **Kinds.** Each app gets a kind from a fixed list (`kinds.js`: fitness, health, study, finance…), so evidence pools across similar apps.

## 2. What counts as success (`learn.js` → `scoreApp`)
Each app gets one score between 0 and 1 once it's `minAppAgeDays` old, blended from:
- **retention:** came back in the week after day 7, 14 and 30
- **consistency:** active days in its last two weeks
- **engagement:** meaningful actions per active day

An app deleted within a week scores near 0.

## 3. How features are judged (`features.js`, `learn.js`)
- **Features.** An app is broken into coarse features: `widget:heatmap`, `widget:ring@1`, `chart:area`, `agent:schedule:weekly`, `agent:format:quiz`…
- **Shared score.** Each feature an app was generated with shares that app's score.
- **Direct evidence** adds to that:
  - removed or switched off → a failure
  - added by the user, or used on several days → a success
  - resized → that size was wrong, and the new size was right
- **Small samples.** They're pulled toward the average (`priorStrength`), so a handful of apps can't decide anything.
- **Lift.** The feature's score minus its kind's average app score.
- **Personal verdicts.** The same calculation per person (`u:<uid>`). Once someone has `minAppsPersonal` apps, their own habits override the global verdict for them.

## 4. How it's applied (`brief.js`)
Automatic, safe settings:
- **The builder's brief.** `briefFor()` adds a few lines to the app builder's prompt: approved rules, the strongest winners and losers for this kind, and the sizes that fit best.
- **Dropped losers.** `losersAt()` leaves clear losers out of a generated dashboard. `dashboard.js → learned()` does this only while a dashboard is being generated, never to one a person edits.
- **Learned sizes.** `sizeFor()` sets widget widths from what people resize them to.
- **Exploration.** `exploreRate` of builds skip the avoid list, so losers get a second chance and evidence keeps coming in.

For review, at **`/learning`** (admins):
- **Proposed rules.** Strong patterns become proposed generator rules (prefer, avoid, or friction). Approve them as they are, edit the wording, or press **Draft with AI** to turn a friction pattern into a concrete instruction. Approved rules go into every matching build.
- **Friction list.** Shows what people keep changing: the places the UI or the generator needs work.

## Tuning
Every number is in **`config.js`**, with a note on what it does. Change one, press **Run now** on `/learning` (or `POST /api/learning/run`), and the page shows the effect. Everything is recomputed from the event log on each run, so changes are always consistent.

## Setup
1. Run `db/migrations/2026-09-25_learning.sql` once in the Supabase SQL editor.
2. Set `LEARNING_ADMINS` to a comma-separated list of the Supabase user ids that may open `/learning`. In development the dev user always can.
3. The learner runs nightly at `nightlyHour`. With several servers, set `LEARNING_SCHEDULER=off` on all but one.

Without Supabase (or for the dev-bypass user) everything goes to `data/learning-dev.json`. With Supabase configured, only Supabase events are learned from, so local testing never shapes production.
