-- +goose Up
create table teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references users,
  created_at timestamptz not null default now()
);

-- Two SMALL role vocabularies rather than one generic RBAC. Team roles govern membership and
-- team content; item roles govern one-off shares — and they are exactly the three labels the
-- "Shared with me" page already renders, so the UI copy was written before the feature was.
create table team_members (
  team_id uuid not null references teams on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index team_members_user_idx on team_members (user_id);

-- One invite row serves both deliveries. email = null is a link invite anyone may accept;
-- email set means the same token is mailed AND acceptance requires a matching address.
create table invites (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams on delete cascade,
  email citext,
  role text not null check (role in ('admin', 'member', 'viewer')),
  token_hash bytea unique not null,
  created_by uuid not null references users,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users,
  created_at timestamptz not null default now()
);

create table content_acl (
  content_id text not null references content on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('editor', 'commenter', 'viewer')),
  primary key (content_id, user_id)
);

alter table content add constraint content_team_fk
  foreign key (team_id) references teams on delete set null;
create index content_team_idx on content (team_id);

-- Permission resolution lives in ONE function so the single-item check and the list filter use
-- identical logic and cannot drift. Levels: 0 none, 1 view, 2 comment, 3 edit, 4 manage.
-- +goose StatementBegin
create or replace function content_level(p_user uuid, p_content text) returns int as $$
  select coalesce(max(level), 0) from (
    -- the owner can do anything
    select 4 as level from content where id = p_content and owner_id = p_user
    union all
    -- team content: owners/admins manage, members edit, viewers view
    select case tm.role when 'owner' then 4 when 'admin' then 4 when 'member' then 3 else 1 end
    from content c join team_members tm on tm.team_id = c.team_id
    where c.id = p_content and tm.user_id = p_user
    union all
    -- one-off shares
    select case a.role when 'editor' then 3 when 'commenter' then 2 else 1 end
    from content_acl a where a.content_id = p_content and a.user_id = p_user
  ) levels;
$$ language sql stable;
-- +goose StatementEnd

-- +goose Down
drop function if exists content_level(uuid, text);
alter table content drop constraint if exists content_team_fk;
drop table if exists content_acl;
drop table if exists invites;
drop table if exists team_members;
drop table if exists teams;
