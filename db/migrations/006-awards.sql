-- Awards won by people in the catalogue. `id` is Wikidata's id for the statement.
create table awards (
  person_id text not null references people (id) on delete cascade,
  id text not null,
  name text not null,
  year integer,
  film_id text references films (id) on delete set null,
  primary key (person_id, id)
);

create index awards_film_idx on awards (film_id);
