-- Noctus 2 — the learning loop.
--
-- Run once in the Supabase SQL editor. Safe to run twice (IF NOT EXISTS
-- everywhere). Same rule as the apps tables: the backend uses the service
-- key, so row-level security is on with no policies and only the server can
-- read or write.
--
-- What each table holds (see Backend/learning/README.md):
--   learning_events      what happened in an app: opened, row logged, widget
--                        removed, agent rewritten… Types, ids and counts only,
--                        never the user's rows or file text.
--   learning_app_scores  each app's latest success score (retention,
--                        consistency, engagement) and its parts.
--   learning_scores      per kind of app ("fitness") and per feature
--                        ("widget:heatmap"), how apps with that feature fare.
--                        scope 'global', or 'u:<uid>' for one person's habits.
--   learning_rules       patterns strong enough to become generator rules,
--                        waiting for review (proposed → approved / rejected).

create table if not exists learning_events (
  id          bigserial primary key,
  created_at  timestamptz not null default now(),
  uid         text not null,
  instance_id text,
  kind        text,
  type        text not null,
  target      text,
  data        jsonb not null default '{}'::jsonb
);
create index if not exists learning_events_instance_idx on learning_events (instance_id, created_at);
create index if not exists learning_events_created_idx  on learning_events (created_at);
create index if not exists learning_events_type_idx     on learning_events (kind, type);

create table if not exists learning_app_scores (
  instance_id text primary key,
  uid         text not null,
  kind        text,
  score       double precision not null,
  parts       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
create index if not exists learning_app_scores_kind_idx on learning_app_scores (kind);

create table if not exists learning_scores (
  scope       text not null,
  kind        text not null,
  feature     text not null,
  alpha       double precision not null default 0,
  beta        double precision not null default 0,
  n           integer not null default 0,
  mean        double precision,
  lift        double precision,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (scope, kind, feature)
);

create table if not exists learning_rules (
  id          text primary key,
  kind        text not null,
  feature     text not null,
  polarity    text not null,           -- 'prefer' | 'avoid' | 'friction' | 'note'
  text        text not null,
  evidence    jsonb not null default '{}'::jsonb,
  status      text not null default 'proposed',  -- proposed | approved | rejected
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  text
);
create index if not exists learning_rules_status_idx on learning_rules (status, kind);

alter table learning_events     enable row level security;
alter table learning_app_scores enable row level security;
alter table learning_scores     enable row level security;
alter table learning_rules      enable row level security;
