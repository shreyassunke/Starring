-- Scenes can hold a link to another site or an uploaded file, and are tagged vertical or horizontal.
-- `media` is null for YouTube clips, which keep using youtube_id. A hidden row hides a seed scene.
alter table scenes add column format text not null default 'horizontal' check (format in ('vertical', 'horizontal'));

alter table scenes add column media jsonb;

alter table scenes add column hidden boolean not null default false;

-- Uploaded videos and pictures, in parts because web hosts limit the size of one request.
-- `type` is null until every part has arrived.
create table files (
  user_id text not null references "user" (id) on delete cascade,
  id text not null,
  type text,
  size integer not null check (size > 0),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table file_parts (
  user_id text not null,
  file_id text not null,
  part integer not null,
  bytes bytea not null,
  primary key (user_id, file_id, part),
  foreign key (user_id, file_id) references files (user_id, id) on delete cascade
);

-- Videos don't compress, and uncompressed values can be read a slice at a time.
alter table file_parts alter column bytes set storage external;
