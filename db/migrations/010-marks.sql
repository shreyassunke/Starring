-- The scenes someone likes and the actors they follow. Private to them, like their logbook. `target_id` is a
-- scene's id for a like and an actor's for a follow, and may belong to the seed, the catalogue or the person.
create table marks (
  user_id text not null references "user" (id) on delete cascade,
  kind text not null check (kind in ('like', 'follow')),
  target_id text not null,
  at timestamptz not null,
  primary key (user_id, kind, target_id)
);
