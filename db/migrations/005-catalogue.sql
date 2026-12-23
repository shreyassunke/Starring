-- Facts about people and films, imported from Wikidata by scripts/import-people.ts. Shared by
-- everyone and holding nothing about users. A person's own additions are in `actors`.
create extension if not exists pg_trgm;

create table people (
  id text primary key,            -- Wikidata id, such as Q873
  slug text not null unique,      -- never changes once given
  name text not null,
  regions text[] not null check (cardinality(regions) > 0),
  born date,
  died date,
  tmdb_id integer,
  imdb_id text,
  fame integer not null,          -- number of Wikipedia languages, which orders lists
  photo jsonb,                    -- file, author, license and links, read and written whole
  imported_at timestamptz not null
);

create table films (
  id text primary key,
  title text not null,
  year integer,                   -- null when Wikidata has no date
  fame integer not null,
  kind text not null check (kind in ('film', 'tv')),
  tmdb_id integer
);

create table credits (
  person_id text not null references people (id) on delete cascade,
  film_id text not null references films (id) on delete cascade,
  role text,
  primary key (person_id, film_id)
);

create index credits_film_idx on credits (film_id);

create index people_fame_idx on people (fame, id);

create index people_name_idx on people using gin (name gin_trgm_ops);

create index films_title_idx on films using gin (title gin_trgm_ops);
