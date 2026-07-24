-- +goose Up
-- A generated column, not a trigger and not a separate index build: text_body is already
-- maintained by the sync layer (the client extracts it at flush time), so indexing is a
-- byproduct of a save that was happening anyway. There is no reindex job and no staleness.
alter table content add column search tsvector
  generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(text_body, '')), 'B')
  ) stored;

create index content_search_idx on content using gin (search);

-- +goose Down
drop index if exists content_search_idx;
alter table content drop column if exists search;
