-- Searching must stay quick with 150,000 people and 200,000 films. `catalogue.ts` writes its searches to suit these.

-- Titles and names in small letters, kept ready so that a search doesn't convert each one again. Titles
-- are also without their spaces, so "para site" finds Parasite.
alter table films add column search text not null generated always as (lower(replace(title, ' ', ''))) stored;

alter table people add column search text not null generated always as (lower(name)) stored;

create index films_search_idx on films using gin (search gin_trgm_ops);

create index people_search_idx on people using gin (search gin_trgm_ops);

-- people_search_idx does its work.
drop index people_name_idx;

-- The best-known films. Common searches also go down this list, until enough match.
create index films_fame_idx on films (fame desc, id);

-- A film's cast is matched to the catalogue by TMDB id.
create index people_tmdb_idx on people (tmdb_id);
