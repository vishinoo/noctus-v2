-- Noctus 2 — public profiles and follows.
--
-- Run once in the Supabase SQL editor. Safe to run twice. Row-level security
-- is on with no policies: only the server (service key) reads or writes.
--
--   profiles  one public profile per user: a unique handle, display name,
--             a bio of up to 100 characters, a picture (a small data URL,
--             resized in the browser before upload) and an accent colour.
--   follows   who follows whom. The follower count is stored here for later
--             but is not shown anywhere yet. `followee` is a user id, or
--             'handle:<handle>' for built-in creators who have no account.

create table if not exists profiles (
  uid         text primary key,
  handle      text not null,
  name        text not null default '',
  bio         text not null default '',
  avatar      text,
  accent      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists profiles_handle_idx on profiles (lower(handle));

create table if not exists follows (
  follower_uid text not null,
  followee     text not null,
  created_at   timestamptz not null default now(),
  primary key (follower_uid, followee)
);
create index if not exists follows_followee_idx on follows (followee);

alter table profiles enable row level security;
alter table follows  enable row level security;
