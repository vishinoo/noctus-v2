# Noctus V2: describe a goal, get an AI app that works on it

> **Archived.** This is the second version of [Noctus](https://noctusai.org). It ran from September to December 2026, after [Noctus V1](https://github.com/vishinoo/noctus-v1), and is being replaced by Noctus V3. The `production` branch is what was live on noctusai.org.

V1 sold ready-made agents. V2 started from the person instead: **"What are you trying to accomplish?"** You describe it ("track my tech swing trades", "get my fertilizer rates within 5% of target") and Noctus designs a whole **AI app** for it. The app has its own lists of data, upload slots, a team of agents, slash commands and a dashboard. It keeps working after you close the tab: agents run on schedules, read what you upload, and push you toward the goal with a daily mission.

| Home | Explore |
|---|---|
| ![Home: describe a goal, continue your apps, start from a template](docs/screenshots/home.jpg) | ![Explore: apps people built and published, ready to add](docs/screenshots/explore.jpg) |
| **An app: Tech Swing Desk** | **An app: Precision Agronomy Hub** |
| ![Tech Swing Desk: goal steps, today's mission, risk tickets, activity](docs/screenshots/app-tech-swing-desk.jpg) | ![Precision Agronomy Hub: a goal with a question for you, schedules, uploads](docs/screenshots/app-precision-agronomy.jpg) |

## How it works

1. **Build.** One model call designs the app from your description: the collections it tracks and their fields, the upload categories, the agents and which lists each one fills, the commands, a dashboard of widgets, and an icon and colour. Everything is checked against everything else before it's saved: a widget can only show a list that exists, and a command can only name a real agent.
2. **Run.** Commands (`/scan`, `/risk`, `/quiz FIN 312`) and schedules ("Mondays 7:00 am", in your own timezone) run agents in the background. Their results become outputs, and the rows they find are filed into the app's lists.
3. **Goal loop.** Noctus reads the goal, the latest data and results, scores what matters, names the bottleneck and sets **today's mission**. When it needs a number only you have, it asks. It replans as you log progress, and every plan change can be kept or undone.
4. **Share.** Publish an app to Explore. Others **add** it and it becomes their own copy to change.
5. **Indy.** An assistant on every page that can carry out multi-step jobs through your apps: their commands, agents, lists and goals.

**Also inside:** credits metered from the real tokens each AI call uses (a ledger with monthly plan credits and top-ups, sold through Stripe Checkout), a learning loop that records which app designs worked and briefs the builder before the next one, file ingestion (CSV, XLSX, PDF, DOCX), Google Sheets sync, OAuth connections, and undo.

## Stack

React (Vite, Zustand) frontend and an Express backend. Supabase (Postgres, auth, row-level security) in production, with a JSON file store for local development. The AI provider chain runs through Groq, Cerebras, Together, Anthropic, OpenAI, Gemini and Ollama. Stripe for billing, deployed on Railway.

## Layout

```
Backend/
  engine/     appBuilder (design an app), appRunner (commands, agents, outputs),
              goalLoop, appScheduler, worker (Indy's multi-step jobs), ingest
  billing/    credit pricing, ledger, meter, plan gate, Stripe payments
  learning/   what worked, briefs for the builder
  routes/     /api/apps, /api/credits, /api/learning, /api/oauth, …
  db/migrations/
Frontend/src/
  v2/pages/   Home, Build, Explore, Listing, MyApps, AppPage, Publish, Settings
  v2/layouts/ the dashboard widget system
docs/         setup guide and design specs
```

## Running it locally

Copy `Backend/.env.example` and `Frontend/.env.example` to `.env`. Leave the Supabase values empty to use the local file store, and add at least one AI provider key. Then:

```
cd Backend && npm install && npm run dev     # API on :4000
cd Frontend && npm install && npm run dev    # app on :5173
```

`docs/SETUP.md` has the full setup, including the Supabase schema.

## Branches

- `main`: the finished V2 code.
- `production`: what was deployed on noctusai.org. It includes the Grove product page.
- `life-companion`: a "Today" page with a daily briefing, follow-through, and answers sourced from Grove's ledger. It carried over into V3.
