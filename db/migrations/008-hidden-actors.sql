-- Someone deleted this actor from their own list. The actor is built in or in the catalogue, so the row stays to hide them.
alter table actors add column hidden boolean not null default false;
