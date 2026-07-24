-- +goose Up
-- Comment BODIES live here, never in the document. The doc JSON holds only a mark carrying a
-- thread id, which means: comments survive Yjs merges (a mark is CRDT-merged like any other
-- formatting), deleting the marked text orphans a thread rather than corrupting it, and a
-- comment write never touches the Yjs document at all.
create table comments (
  id uuid primary key default gen_random_uuid(),
  content_id text not null references content on delete cascade,
  thread_id uuid not null,
  author_id uuid not null references users,
  body text not null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index comments_content_idx on comments (content_id, thread_id);

-- Backlinks. The client already walks the document for its search text, so it sends the links
-- with the same sync op; the server just replaces the rows. No Go-side TipTap parser, ever.
create table doc_links (
  from_id text not null references content on delete cascade,
  to_id text not null,
  primary key (from_id, to_id)
);
create index doc_links_to_idx on doc_links (to_id);

create table mentions (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid references comments on delete cascade,
  content_id text not null references content on delete cascade,
  user_id uuid not null references users on delete cascade,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index mentions_user_idx on mentions (user_id, seen_at);

-- +goose Down
drop table if exists mentions;
drop table if exists doc_links;
drop table if exists comments;
