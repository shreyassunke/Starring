-- What each person adds and logs. The seed collection stays in data/*.json, so actor and
-- scene ids here can point at either a seed item or a row of the same user.
create table actors (
  user_id text not null references "user" (id) on delete cascade,
  id text not null,
  seq bigint generated always as identity,
  name text not null,
  regions text[] not null check (cardinality(regions) > 0),
  hue integer not null,
  tagline text not null,
  tmdb_id integer,
  portrait_path text,
  primary key (user_id, id)
);

create table scenes (
  user_id text not null references "user" (id) on delete cascade,
  id text not null,
  seq bigint generated always as identity,
  actor_id text not null,
  film text not null,
  year integer not null,
  title text not null,
  why text not null,
  youtube_id text,
  start_seconds integer,
  primary key (user_id, id)
);

create table logs (
  user_id text not null references "user" (id) on delete cascade,
  scene_id text not null,
  seen_at timestamptz not null,
  rating integer check (rating between 1 and 5),
  note text,
  primary key (user_id, scene_id)
);

create table photos (
  user_id text not null references "user" (id) on delete cascade,
  actor_id text not null,
  type text not null,
  bytes bytea not null,
  version text not null,
  primary key (user_id, actor_id)
);
