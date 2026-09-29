-- Noctus 2 — apps.
--
-- Run once in the Supabase SQL editor before deploying the noctus2 branch.
-- Safe to run twice (IF NOT EXISTS everywhere).
--
-- Rows keep the whole object in `data` (JSONB) plus the columns we filter on;
-- see Backend/data/appStore.js for why. The backend uses the service key, so
-- row-level security is enabled with no policies: nothing but the server can
-- read or write these tables.
--
-- Uploaded file text is NOT stored here: it goes into the existing
-- agent_memory table under instance_id 'app:<instance_id>'.

create table if not exists app_catalog (
  app_id      text primary key,
  owner_uid   text not null,
  visibility  text not null default 'public',
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists app_catalog_owner_idx on app_catalog (owner_uid);

create table if not exists app_instances (
  instance_id text primary key,
  uid         text not null,
  app_id      text,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists app_instances_uid_idx on app_instances (uid);

create table if not exists app_outputs (
  output_id   text primary key,
  instance_id text not null,
  uid         text not null,
  data        jsonb not null,
  created_at  timestamptz not null default now()
);
create index if not exists app_outputs_instance_idx on app_outputs (instance_id, created_at desc);
create index if not exists app_outputs_uid_idx      on app_outputs (uid, created_at desc);

create table if not exists app_stats (
  app_id  text primary key,
  adds    integer not null default 0,
  likes   integer not null default 0,
  runs    integer not null default 0
);

create table if not exists app_likes (
  uid     text not null,
  app_id  text not null,
  created_at timestamptz not null default now(),
  primary key (uid, app_id)
);

alter table app_catalog   enable row level security;
alter table app_instances enable row level security;
alter table app_outputs   enable row level security;
alter table app_stats     enable row level security;
alter table app_likes     enable row level security;
