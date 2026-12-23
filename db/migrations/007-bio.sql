-- Birth, death, birthplace, summary, height, weight and measurements, each with its source.
-- Read and written whole, like `photo`. The `born` and `died` columns are no longer used: they
-- couldn't say where a date came from, or that only its year is known.
alter table people add column bio jsonb not null default '{}';
