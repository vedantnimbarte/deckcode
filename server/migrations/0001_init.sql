-- +goose Up
create extension if not exists citext;
create extension if not exists pgcrypto;

create table users (
  id uuid primary key default gen_random_uuid(),
  email citext unique not null,
  name text not null default '',
  pw_hash text not null,
  plan text not null default 'Free',
  -- The old Account.role was a self-described job title that nothing ever read. Renamed so it
  -- can never be mistaken for an authorization role; team roles arrive in 0003.
  job_title text,
  verified bool not null default false,
  onboarded bool not null default false,
  two_factor bool not null default false,
  totp_secret bytea,
  color text not null default '#cc785c',
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash bytea primary key, -- sha256 of the cookie value; the cookie itself is never stored
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_user_idx on sessions (user_id);

create table otp_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  purpose text not null check (purpose in ('verify', 'reset', 'signin')),
  code_hash bytea not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index otp_user_idx on otp_codes (user_id, purpose);

-- One content table with a jsonb payload rather than five per-kind schemas. The five client
-- stores already serialize whole-record JSON; five SQL schemas would be five hand-maintained
-- mirrors of five TypeScript types, and every Sheets/Docs feature would need a migration.
-- The server never parses a Workbook or a TipTap doc: `title` and `text_body` are projections
-- the client supplies.
create table content (
  id text primary key, -- the client's existing uuid; no id remapping on upload
  kind text not null check (kind in ('deck', 'doc', 'sheet', 'dashboard', 'board')),
  owner_id uuid not null references users on delete cascade,
  team_id uuid, -- FK added in 0003; null = private
  title text not null default '',
  data jsonb not null,
  text_body text not null default '',
  rev bigint not null default 1,
  seq bigserial not null, -- monotonic sync cursor
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);
create index content_owner_idx on content (owner_id, kind);
create unique index content_seq_idx on content (seq);

-- The conflict answer for the sync layer: last writer wins, but the superseded version is kept
-- so nothing is ever actually lost.
-- ponytail: unbounded. Add a retention sweep if it ever grows uncomfortably.
create table content_history (
  content_id text not null references content on delete cascade,
  rev bigint not null,
  data jsonb not null,
  updated_at timestamptz not null,
  updated_by uuid,
  primary key (content_id, rev)
);

-- +goose Down
drop table if exists content_history;
drop table if exists content;
drop table if exists otp_codes;
drop table if exists sessions;
drop table if exists users;
