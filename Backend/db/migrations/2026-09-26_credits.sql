-- Noctus 2 — credits and plans (spec: docs/superpowers/specs/2026-09-26-credits-pricing-design.md).
--
-- Run once in the Supabase SQL editor. Safe to run twice. RLS on, no policies:
-- only the server (service key) reads or writes.
--
--   credit_accounts  each user's plan and Stripe ids.
--   credit_ledger    every credit movement, in millicredits (1 credit = 1000).
--                    The balance is the sum. `bucket` is 'plan' (renews monthly)
--                    or 'topup' (bought, never expires). `ref` makes grants and
--                    purchases idempotent (one row per invoice, per month…).

create table if not exists credit_accounts (
  uid                    text primary key,
  plan                   text not null default 'free',
  status                 text not null default 'active',
  stripe_customer_id     text,
  stripe_subscription_id text,
  period_end             timestamptz,
  updated_at             timestamptz not null default now()
);
create index if not exists credit_accounts_customer_idx on credit_accounts (stripe_customer_id);

create table if not exists credit_ledger (
  id          bigserial primary key,
  uid         text not null,
  bucket      text not null,             -- 'plan' | 'topup'
  delta_mc    bigint not null,           -- + grant/purchase, − spend/expiry
  kind        text not null,             -- grant | spend | topup | expire | adjust
  ref         text,
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create unique index if not exists credit_ledger_ref_idx on credit_ledger (ref) where ref is not null;
create index if not exists credit_ledger_uid_idx on credit_ledger (uid, created_at);

alter table credit_accounts enable row level security;
alter table credit_ledger   enable row level security;
