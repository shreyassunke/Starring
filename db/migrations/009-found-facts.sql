-- Who in the catalogue an actor someone added is. Their biography, films and awards are read from there.
alter table actors add column person_slug text;

-- Clips of a person from trusted YouTube channels, found by the app and not yet judged by anyone.
-- Read and written whole. `clips_at` is null until someone has looked.
alter table people add column clips jsonb not null default '[]';
alter table people add column clips_at timestamptz;

-- Every time the app asked Wikidata or YouTube about an actor someone added, and why it failed if it did.
-- It holds the name that was asked about, and nothing about who asked.
create table lookups (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null check (source in ('Wikidata', 'YouTube')),
  name text not null,
  outcome text not null check (outcome in ('found', 'none', 'failed')),
  detail text
);

create index lookups_at_idx on lookups (at);
