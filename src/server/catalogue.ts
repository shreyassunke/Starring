import { type RawBuilder, sql } from "kysely";
import {
  type ActorsPage,
  type Award,
  type Bio,
  type Film,
  type FilmChoices,
  type FilmPerson,
  type FoundFilm,
  NO_BIO,
  type Person,
  type PersonSummary,
  type Photo,
  handFactsSchema,
  nameGap,
  sharesCinema,
  withoutMinorsBody,
} from "@/lib/catalogue";
import { slugBase } from "@/lib/collection";
import type { FoundClip, Region } from "@/lib/schema";
import handFactsJson from "../../data/bio-facts.json";
import leftOutFilms from "../../data/left-out-films.json";
import seedPeople from "../../data/seed-people.json";
import { type ClipTarget, isBlocked } from "./clip-finder";
import type { Db } from "./db";

/** Every query for the catalogue: people, films, credits and awards. It never touches a user's data. */

export type ImportedPerson = {
  id: string;
  name: string;
  regions: Region[];
  tmdbId: number | null;
  imdbId: string | null;
  fame: number;
  photo: Photo | null;
  bio: Bio;
  films: (Film & { fame: number; role: string | null })[];
  /** `filmId` must be one of `films`. */
  awards: { id: string; name: string; year: number | null; filmId: string | null }[];
};

const handFacts = handFactsSchema.parse(handFactsJson);

/** Actors in the seed keep the address they have always had. */
const seedSlugs = new Map<string, string>(Object.entries(seedPeople).map(([slug, id]) => [id, slug]));

/** What `saveCatalogue` saves, the best known first. A credit or award may only name a film that is here or already saved. */
export type Catalogue = {
  films: Omit<ImportedPerson["films"][number], "role">[];
  people: (Omit<ImportedPerson, "films"> & { credits: { filmId: string; role: string | null }[] })[];
};

/**
 * The only tables this file writes to. `facts` are the columns that make a row differ from the one we have. `also` are
 * written with them, and `once` only when the row is new.
 */
const TABLES = {
  films: { key: { id: "text" }, facts: { title: "text", year: "integer", fame: "integer", kind: "text", tmdb_id: "integer" }, also: {}, once: {} },
  people: {
    key: { id: "text" },
    facts: { name: "text", regions: "text[]", tmdb_id: "integer", imdb_id: "text", fame: "integer", photo: "jsonb", bio: "jsonb" },
    also: { imported_at: "timestamptz" },
    once: { slug: "text" },
  },
  credits: { key: { person_id: "text", film_id: "text" }, facts: { role: "text" }, also: {}, once: {} },
  awards: { key: { person_id: "text", id: "text" }, facts: { name: "text", year: "integer", film_id: "text" }, also: {}, once: {} },
} as const;
type TableName = keyof typeof TABLES;

const columns = (names: string[], from?: string) => sql.join(names.map((name) => sql.ref(from ? `${from}.${name}` : name)));

/** Rows as a table called `n`. They travel as one value, because Postgres limits how many a statement can have. */
const given = (rows: object[], types: Record<string, string>) =>
  sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as n(${sql.raw(Object.entries(types).map(([name, type]) => `${name} ${type}`).join(", "))})`;

/** The rows that are new or not as we have them. */
async function differences<T extends object>(db: Db, table: TableName, rows: T[]): Promise<{ row: T; added: boolean }[]> {
  if (!rows.length) return [];
  const { key, facts } = TABLES[table];
  const [keys, compared] = [Object.keys(key), Object.keys(facts)];
  const found = await sql<{ at: number; added: boolean }>`
    select n.at, t.${sql.ref(keys[0]!)} is null as added
    from ${given(rows.map((row, at) => ({ ...row, at })), { at: "integer", ...key, ...facts })}
    left join ${sql.table(table)} t on row(${columns(keys, "t")}) = row(${columns(keys, "n")})
    where t.${sql.ref(keys[0]!)} is null or row(${columns(compared, "t")}) is distinct from row(${columns(compared, "n")})`.execute(db);
  return found.rows.map(({ at, added }) => ({ row: rows[at]!, added }));
}

/** Always in the same order. Two imports saving a shared film would otherwise wait on each other for ever. */
async function write(db: Db, table: TableName, rows: object[]): Promise<void> {
  if (!rows.length) return;
  const { key, facts, also, once } = TABLES[table];
  const all = { ...key, ...facts, ...also, ...once };
  const updates = Object.keys({ ...facts, ...also }).map((name) => sql`${sql.ref(name)} = ${sql.ref(`excluded.${name}`)}`);
  await sql`
    insert into ${sql.table(table)} (${columns(Object.keys(all))})
    select ${columns(Object.keys(all), "n")} from ${given(rows, all)} order by ${columns(Object.keys(key), "n")}
    on conflict (${columns(Object.keys(key))}) do update set ${sql.join(updates)}`.execute(db);
}

/** Someone's credits or awards that we have and `rows` hasn't. */
async function gone<K extends "film_id" | "id">(db: Db, table: "credits" | "awards", column: K, ids: string[], rows: object[]) {
  const names = columns(["person_id", column]);
  const found = await sql<{ person_id: string } & Record<K, string>>`
    select ${names} from ${sql.table(table)} where person_id = any(${ids}::text[])
    and (${names}) not in (select ${names} from ${given(rows, { person_id: "text", [column]: "text" })})`.execute(db);
  return found.rows;
}
async function remove(db: Db, table: "credits" | "awards", column: "film_id" | "id", rows: object[]): Promise<void> {
  if (!rows.length) return;
  const names = columns(["person_id", column]);
  await sql`delete from ${sql.table(table)} where (${names}) in (select ${names} from ${given(rows, { person_id: "text", [column]: "text" })})`.execute(db);
}

/** Everyone's address: the one they have, or a new one. Of new people with one name, the first gets the plain one. */
async function slugsFor(db: Db, people: { id: string; name: string }[]): Promise<Map<string, string>> {
  if (!people.length) return new Map();
  const known = await db.selectFrom("people").select(["id", "slug"]).where(sql<boolean>`id = any(${people.map((p) => p.id)}::text[])`).execute();
  const slugs = new Map(known.map((p) => [p.id, p.slug]));
  const fresh = people.filter((p) => !slugs.has(p.id));
  if (!fresh.length) return slugs;
  const bases = [...new Set(fresh.map((p) => slugBase(p.name)))];
  const alike = await db
    .selectFrom("people")
    .select("slug")
    .where(sql<boolean>`slug = any(${bases}::text[]) or regexp_replace(slug, '-[0-9]+$', '') = any(${bases}::text[])`)
    .execute();
  const taken = new Set([...alike.map((r) => r.slug), ...seedSlugs.values()]);
  // Addresses ending in "-x" belong to actors people add themselves.
  const free = (slug: string) => !taken.has(slug) && !slug.endsWith("-x");
  for (const { id, name } of fresh) {
    const base = slugBase(name);
    let slug = seedSlugs.get(id) ?? base;
    for (let n = 2; !seedSlugs.has(id) && !free(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    slugs.set(id, slug);
  }
  return slugs;
}

/** How many rows of each table a load adds, changes and removes. Someone whose credits or awards change counts as changed. */
export type Changes = Record<TableName, { added: number; changed: number; removed: number }>;
type Saved = { changes: Changes; /** People left as they were, and why. */ setAside: { id: string; name: string; reason: string }[] };

async function savePart(tx: Db, part: Catalogue, { checkedAt, dryRun }: { checkedAt: Date; dryRun: boolean }): Promise<Saved> {
  const ids = part.people.map((p) => p.id);
  const allCredits = part.people.flatMap((p) => p.credits.map((c) => ({ person_id: p.id, film_id: c.filmId, role: c.role })));
  const allLost = ids.length ? await gone(tx, "credits", "film_id", ids, allCredits) : [];
  const lost = Map.groupBy(allLost, (c) => c.person_id);
  const before = new Map<string, number>();
  if (lost.size) {
    const counts = await sql<{ id: string; count: number }>`
      select person_id as id, count(*)::int as count from credits where person_id = any(${[...lost.keys()]}::text[]) group by person_id`.execute(tx);
    for (const { id, count } of counts.rows) before.set(id, count);
  }
  const setAside = part.people.flatMap(({ id, name, credits }) => {
    if (!credits.length) return [{ id, name, reason: "no films found" }];
    const [had, losing] = [before.get(id) ?? 0, lost.get(id)?.length ?? 0];
    // Far likelier to be a bad edit or a cut-off reply than the truth.
    return losing > had / 2 ? [{ id, name, reason: `would lose ${losing} of ${had} credits` }] : [];
  });
  const refused = new Set(setAside.map((p) => p.id));
  const people = part.people.filter((p) => !refused.has(p.id));
  // Nobody is left who needs these films.
  const films = part.people.length && !people.length ? [] : part.films.map(({ id, title, year, fame, kind, tmdbId }) => ({ id, title, year, fame, kind, tmdb_id: tmdbId }));
  const awards = people.flatMap((p) => p.awards.map((a) => ({ person_id: p.id, id: a.id, name: a.name, year: a.year, film_id: a.filmId })));
  const facts = people.map((p) => ({ id: p.id, name: p.name, regions: p.regions, tmdb_id: p.tmdbId, imdb_id: p.imdbId, fame: p.fame, photo: p.photo, bio: p.bio }));

  const newFilms = await differences(tx, "films", films);
  const newPeople = await differences(tx, "people", facts);
  const newCredits = await differences(tx, "credits", allCredits.filter((c) => !refused.has(c.person_id)));
  const newAwards = await differences(tx, "awards", awards);
  const oldCredits = allLost.filter((c) => !refused.has(c.person_id));
  const oldAwards = people.length ? await gone(tx, "awards", "id", people.map((p) => p.id), awards) : [];
  const added = new Set(newPeople.filter((p) => p.added).map((p) => p.row.id));
  const touched = new Set([
    ...newPeople.map((p) => p.row.id),
    ...[...newCredits, ...newAwards].map((c) => c.row.person_id),
    ...[...oldCredits, ...oldAwards].map((c) => c.person_id),
  ]);

  if (!dryRun) {
    await write(tx, "films", newFilms.map((f) => f.row));
    const writing = facts.filter((p) => touched.has(p.id));
    const slugs = await slugsFor(tx, writing);
    await write(tx, "people", writing.map((p) => ({ ...p, slug: slugs.get(p.id), imported_at: checkedAt })));
    await remove(tx, "credits", "film_id", oldCredits);
    await write(tx, "credits", newCredits.map((c) => c.row));
    await remove(tx, "awards", "id", oldAwards);
    await write(tx, "awards", newAwards.map((a) => a.row));
  }
  const tally = (rows: { added: boolean }[], removed: number) => {
    const fresh = rows.filter((r) => r.added).length;
    return { added: fresh, changed: rows.length - fresh, removed };
  };
  return {
    changes: {
      films: tally(newFilms, 0),
      people: { added: added.size, changed: touched.size - added.size, removed: 0 },
      credits: tally(newCredits, oldCredits.length),
      awards: tally(newAwards, oldAwards.length),
    },
    setAside,
  };
}

/** Rows saved together. Fewer than this are saved all or nothing. */
const PART = 20_000;

/** Films first, because credits and awards need theirs. Nobody is split between parts. */
function partsOf({ films, people }: Catalogue, size: number): Catalogue[] {
  const parts: Catalogue[] = [{ films: [], people: [] }];
  let rows = 0;
  const partFor = (more: number) => {
    if (rows && rows + more > size) {
      parts.push({ films: [], people: [] });
      rows = 0;
    }
    rows += more;
    return parts.at(-1)!;
  };
  for (const film of films) partFor(1).films.push(film);
  for (const person of people) partFor(1 + person.credits.length + person.awards.length).people.push(person);
  return parts;
}

type SaveOptions = {
  /** The day the facts are from, shown on profiles. */
  checkedAt?: Date;
  /** Works out what would change, and changes nothing. */
  dryRun?: boolean;
  partSize?: number;
  /** How many failures in a row to accept, and how long to wait after the first. */
  attempts?: number;
  retryDelay?: number;
  onPart?: (done: number, of: number) => void;
};

/**
 * The one way people, films, credits and awards are saved, for one person or a hundred thousand. Only what differs is
 * written, a part at a time, and a part is saved whole or not at all. So it can stop anywhere, and running it again
 * finishes the job. Nobody is deleted, and it never touches clips or anything a user saved.
 */
export async function saveCatalogue(
  db: Db,
  catalogue: Catalogue,
  { checkedAt = new Date(), dryRun = false, partSize = PART, attempts = 1, retryDelay = 1000, onPart }: SaveOptions = {},
): Promise<Saved> {
  const none = () => ({ added: 0, changed: 0, removed: 0 });
  const total: Saved = { changes: { people: none(), films: none(), credits: none(), awards: none() }, setAside: [] };
  const save = async (part: Catalogue) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await db.transaction().execute(async (tx) => {
          if (dryRun) await sql`set transaction read only`.execute(tx);
          return savePart(tx, part, { checkedAt, dryRun });
        });
      } catch (error) {
        if (attempt >= attempts) throw error;
        await new Promise((r) => setTimeout(r, retryDelay * attempt));
      }
    }
  };
  const parts = partsOf(catalogue, partSize);
  for (const [i, part] of parts.entries()) {
    const { changes, setAside } = await save(part);
    for (const table of Object.keys(changes) as TableName[]) {
      for (const how of ["added", "changed", "removed"] as const) total.changes[table][how] += changes[table][how];
    }
    total.setAside.push(...setAside);
    onPart?.(i + 1, parts.length);
  }
  return total;
}

/** Adds or refreshes one person, all or nothing. */
export async function savePerson(db: Db, { films, ...person }: ImportedPerson): Promise<{ saved: true } | { saved: false; reason: string }> {
  const credits = films.map((f) => ({ filmId: f.id, role: f.role }));
  const { setAside } = await saveCatalogue(db, { films, people: [{ ...person, credits }] });
  const [refused] = setAside;
  return refused ? { saved: false, reason: refused.reason } : { saved: true };
}

/** Tells Postgres how much there is now, which its searches need to be quick, and frees the room of rows replaced. */
export async function tidyCatalogue(db: Db): Promise<void> {
  await sql`vacuum (analyze) ${sql.join((Object.keys(TABLES) as TableName[]).map((name) => sql.table(name)))}`.execute(db);
}

/** Everything in the database, in bytes: people's accounts and uploads too. */
export async function databaseSize(db: Db): Promise<number> {
  const { rows } = await sql<{ size: string }>`select pg_database_size(current_database())::text as size`.execute(db);
  return Number(rows[0]!.size);
}

const filmColumns = ["films.id", "films.title", "films.year", "films.kind", "films.tmdb_id as tmdbId"] as const;

/** Someone with their whole filmography, or null. The best-known films come first. */
export async function findPerson(db: Db, slug: string): Promise<Person | null> {
  const found = await db
    .selectFrom("people")
    .select(["id", "slug", "name", "regions", "tmdb_id as tmdbId", "photo", "bio", "clips", "imported_at"])
    .where("slug", "=", slug)
    .executeTakeFirst();
  if (!found) return null;
  const { imported_at, ...person } = found;
  const films = await db
    .selectFrom("credits")
    .innerJoin("films", "films.id", "credits.film_id")
    .select([...filmColumns, "credits.role"])
    .where("credits.person_id", "=", person.id)
    .orderBy("films.fame", "desc")
    .orderBy("films.id")
    .execute();
  const awards = await db
    .selectFrom("awards")
    .select(["id", "name", "year", "film_id"])
    .where("person_id", "=", person.id)
    .orderBy("year", (o) => o.desc().nullsLast())
    .orderBy("name")
    .orderBy("id")
    .execute();
  const titles = new Map(films.map((f) => [f.id, f.title]));
  return {
    ...person,
    clips: person.clips.filter((c) => !isBlocked(c.youtubeId)),
    portraitPath: person.photo && `/commons/${person.photo.file}`,
    bio: withoutMinorsBody({ ...NO_BIO, ...person.bio, ...handFacts[slug] }, new Date().toISOString().slice(0, 10)),
    checkedOn: imported_at.toISOString().slice(0, 10),
    films: films.map((f) => ({ ...f, posterPath: null })),
    pictures: [],
    awards: awards.map(({ film_id, ...award }): Award => {
      const title = film_id && titles.get(film_id);
      return { ...award, film: film_id && title ? { id: film_id, title } : null };
    }),
  };
}

/** The slug of whoever has this name, near enough, and works in one of these cinemas. The closest name wins, then the best known. */
export async function findByName(db: Db, { name, regions }: { name: string; regions: Region[] }): Promise<string | null> {
  const likely = await db
    .selectFrom("people")
    .select(["slug", "name", "regions", "fame"])
    // At least 0.3 alike, which is Postgres's own limit for "%". Unlike similarity(), it can use an index.
    .where(sql<boolean>`people.search % ${name}`)
    .orderBy(sql`similarity(${name}, name)`, "desc")
    .limit(20)
    .execute();
  const [best] = likely
    .flatMap((person) => {
      const gap = sharesCinema(person, { regions }) ? nameGap(name, person.name) : null;
      return gap === null ? [] : [{ ...person, gap }];
    })
    .sort((a, b) => a.gap - b.gap || b.fame - a.fame);
  return best?.slug ?? null;
}

/** When someone last looked for clips of this person, or null. */
export async function clipsCheckedAt(db: Db, slug: string): Promise<Date | null> {
  const row = await db.selectFrom("people").select("clips_at").where("slug", "=", slug).executeTakeFirst();
  return row?.clips_at ?? null;
}

/**
 * The one way clips are saved, for one person or thousands. With `before`, someone whose clips have changed since those
 * were read is left alone. Returns how many people were saved.
 */
export async function saveClips(db: Db, people: { slug: string; clips: FoundClip[]; before?: FoundClip[] }[]): Promise<number> {
  if (!people.length) return 0;
  const { numAffectedRows } = await sql`
    update people set clips = n.clips, clips_at = ${new Date()}
    from ${given(people, { slug: "text", clips: "jsonb", before: "jsonb" })}
    where people.slug = n.slug and (n.before is null or people.clips = n.before)`.execute(db);
  return Number(numAffectedRows ?? 0);
}

/** Everyone, with what is needed to look for their clips. Read a few thousand at a time. */
export async function* clipTargets(db: Db, atOnce = 5000): AsyncGenerator<ClipTarget & { id: string }> {
  for (let after = ""; ; ) {
    const people = await db.selectFrom("people").select(["id", "slug", "name", "clips"]).where("id", ">", after).orderBy("id").limit(atOnce).execute();
    if (!people.length) return;
    after = people.at(-1)!.id;
    const credits = await db
      .selectFrom("credits")
      .innerJoin("films", "films.id", "credits.film_id")
      .select(["credits.person_id", "credits.role", "films.id", "films.title", "films.year", "films.kind", "films.tmdb_id as tmdbId"])
      .where(sql<boolean>`credits.person_id = any(${people.map((p) => p.id)}::text[])`)
      .orderBy("films.fame", "desc")
      .orderBy("films.id")
      .execute();
    const filmsOf = Map.groupBy(credits, (c) => c.person_id);
    for (const person of people) yield { ...person, films: filmsOf.get(person.id) ?? [] };
  }
}

export async function findFilmChoices(db: Db, slug: string): Promise<FilmChoices["films"]> {
  return db
    .selectFrom("credits")
    .innerJoin("films", "films.id", "credits.film_id")
    .innerJoin("people", "people.id", "credits.person_id")
    .select(["films.title", "films.year"])
    .where("people.slug", "=", slug)
    .orderBy("films.fame", "desc")
    .orderBy("films.id")
    .execute();
}

export type CatalogueFilm = Film & {
  cast: FilmPerson[];
  awards: { id: string; name: string; year: number | null; winner: string }[];
};

/** A film with the people in our catalogue who are in it, which is rarely its whole cast. */
export async function findFilm(db: Db, id: string): Promise<CatalogueFilm | null> {
  const film = await db.selectFrom("films").select(filmColumns).where("id", "=", id).executeTakeFirst();
  if (!film) return null;
  const cast = await db
    .selectFrom("credits")
    .innerJoin("people", "people.id", "credits.person_id")
    .select([...summaryColumns, "people.clips", "credits.role"])
    .where("credits.film_id", "=", id)
    .orderBy("people.fame", "desc")
    .orderBy("people.id")
    .execute();
  const awards = await db
    .selectFrom("awards")
    .innerJoin("people", "people.id", "awards.person_id")
    .select(["awards.id", "awards.name", "awards.year", "people.name as winner"])
    .where("awards.film_id", "=", id)
    .orderBy("awards.year")
    .orderBy("awards.name")
    .orderBy("awards.id")
    .execute();
  return { ...film, cast: cast.map((p) => ({ ...p, clips: p.clips.filter((c) => !isBlocked(c.youtubeId)) })), awards };
}

/** The clips found for each of these people whom the catalogue has. */
export async function findClipsOf(db: Db, slugs: string[]): Promise<(PersonSummary & { clips: FoundClip[] })[]> {
  if (!slugs.length) return [];
  const people = await db.selectFrom("people").select([...summaryColumns, "people.clips"]).where("slug", "in", slugs).execute();
  return people.map((p) => ({ ...p, clips: p.clips.filter((c) => !isBlocked(c.youtubeId)) }));
}

/** Whoever the catalogue has among these people. */
export async function findByTmdbIds(db: Db, tmdbIds: number[]): Promise<PersonSummary[]> {
  if (!tmdbIds.length) return [];
  return db.selectFrom("people").select(summaryColumns).where("tmdb_id", "in", tmdbIds).execute();
}

/** Someone with only the films that are in the catalogue already. */
export async function withFilmsHere(db: Db, person: ImportedPerson): Promise<ImportedPerson> {
  if (!person.films.length) return person;
  const rows = await db.selectFrom("films").select("id").where("id", "in", person.films.map((f) => f.id)).execute();
  const here = new Set(rows.map((f) => f.id));
  return {
    ...person,
    films: person.films.filter((f) => here.has(f.id)),
    awards: person.awards.map((a) => (a.filmId && !here.has(a.filmId) ? { ...a, filmId: null } : a)),
  };
}

/** The catalogue's films among these. TMDB uses the same numbers for films and series, so both can come back. Those that may never be linked to anyone don't. */
export async function findFilmsByTmdbIds(db: Db, tmdbIds: number[]): Promise<Film[]> {
  if (!tmdbIds.length) return [];
  return db.selectFrom("films").select(filmColumns).where("tmdb_id", "in", tmdbIds).where("id", "not in", Object.keys(leftOutFilms)).orderBy("fame", "desc").orderBy("id").execute();
}

const summaryColumns = [
  "people.slug",
  "people.name",
  "people.regions",
  "people.tmdb_id as tmdbId",
  sql<string | null>`'/commons/' || (people.photo->>'file')`.as("portraitPath"),
] as const;

const PAGE_SIZE = 48;
const cursorPattern = /^([0-2])\.(\d{1,6})\.(Q\d{1,12})$/;
export const isCursor = (text: string) => cursorPattern.test(text);

/** Stops Postgres reading symbols in a search as wildcards. */
const asText = (search: string) => search.replace(/[\\%_]/g, "\\$&");

/**
 * Runs a query that uses `<%`, which finds text spelled like a search and, unlike word_similarity(), can use an index.
 * Half is loose enough for "mamooty" to find Mammootty. Postgres's own limit of 0.6 isn't. Postgres also expects far too
 * many matches, and would read everyone in order of fame instead of using the index. Connections are shared, so both
 * settings are changed for one transaction only.
 */
async function spelledLike<T>(db: Db, q: string, find: (tx: Db) => Promise<T[]>): Promise<T[]> {
  // Nothing is spelled like a symbol.
  if (!/[\p{L}\p{M}\p{N}]/u.test(q)) return [];
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('pg_trgm.word_similarity_threshold', '0.5', true), set_config('enable_indexscan', 'off', true)`.execute(tx);
    return find(tx);
  });
}

/** How many films a search shows. */
const MOST_FILMS = 24;

/**
 * Films and series by title: the very title first, then those that start with the text, then those that contain it, spaces
 * aside. Only when there are none come titles spelled like it. The best known come first in each, and are all there is
 * without a search.
 */
export async function searchFilms(db: Db, query: string): Promise<FoundFilm[]> {
  const q = query.trim();
  const bestKnown = (from: Db, matches: RawBuilder<boolean>) =>
    from.selectFrom("films").select(filmColumns).where(matches).orderBy("films.fame", "desc").orderBy("films.id").limit(MOST_FILMS);
  const found = async () => {
    if (!q) return bestKnown(db, sql`true`).execute();
    const packed = asText(q.replaceAll(" ", ""));
    // The first half of each is for the index, and the second for the spaces.
    const isTitle = sql<boolean>`films.search like lower(${packed}) and films.title ilike ${asText(q)}`;
    const starts = sql<boolean>`films.search like lower(${`${packed}%`}) and films.title ilike ${`${asText(q)}%`}`;
    const contains = sql<boolean>`films.search like lower(${`%${packed}%`})`;
    // One group at a time, so that each can stop at the best known.
    const films = [];
    for (const group of [isTitle, sql<boolean>`${starts} and not (${isTitle})`, sql<boolean>`${contains} and not (${starts})`]) {
      films.push(...(await bestKnown(db, group).execute()));
      if (films.length >= MOST_FILMS) return films.slice(0, MOST_FILMS);
    }
    if (films.length) return films;
    return spelledLike(db, q, (tx) => bestKnown(tx, sql`${q} <% films.title and word_similarity(${q}, films.title) > 0.5`).execute());
  };
  return (await found()).map((film) => ({ ...film, posterPath: null }));
}

/**
 * People, best known first, 48 at a time. A search puts names that contain the text first, then names spelled like it,
 * then people in films of that title. Without one the seed is left out, because the page starts with it.
 */
export async function searchPeople(
  db: Db,
  { query, region, after }: { query: string; region?: Region; after?: string },
): Promise<ActorsPage> {
  const q = query.trim();
  const contains = `%${asText(q)}%`;
  const named = sql<boolean>`people.search like lower(${contains})`;
  const [, lastRank, lastFame, lastId] = after?.match(cursorPattern) ?? [];

  /** The next best-known people in one group. */
  const next = (from: Db, rank: number, matches: RawBuilder<boolean>, limit: number) => {
    let people = from.selectFrom("people").where(matches);
    if (!q) people = people.where("people.slug", "not in", [...seedSlugs.values()]);
    if (region) people = people.where(sql<boolean>`${region} = any(people.regions)`);
    if (Number(lastRank) === rank) people = people.where(sql<boolean>`(people.fame, people.id) < (${Number(lastFame)}::int, ${lastId}::text)`);
    return people
      .select([...summaryColumns, "people.id", "people.fame", sql<number>`${rank}::int`.as("rank")])
      .orderBy("people.fame", "desc")
      .orderBy("people.id", "desc")
      .limit(limit)
      .execute();
  };
  const inFilm = sql<boolean>`people.id in (
    select credits.person_id from credits join films on films.id = credits.film_id where films.title ilike ${contains})`;
  // Best first. Each is asked only when those before it didn't fill the page.
  const groups = q
    ? [
        { rank: 2, find: (limit: number) => next(db, 2, named, limit) },
        { rank: 1, find: (limit: number) => spelledLike(db, q, (tx) => next(tx, 1, sql`${q} <% people.search and not ${named}`, limit)) },
        // One or two letters are in nearly every title.
        ...(q.length > 2
          ? [{ rank: 0, find: (limit: number) => next(db, 0, sql`${inFilm} and not ${named} and word_similarity(${q}, people.search) < 0.5`, limit) }]
          : []),
      ]
    : [{ rank: 0, find: (limit: number) => next(db, 0, sql`true`, limit) }];
  const rows = [];
  for (const { rank, find } of groups) {
    if (lastRank !== undefined && rank > Number(lastRank)) continue;
    rows.push(...(await find(PAGE_SIZE + 1 - rows.length)));
    if (rows.length > PAGE_SIZE) break;
  }
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    people: page.map(({ slug, name, regions, tmdbId, portraitPath }) => ({ slug, name, regions, tmdbId, portraitPath })),
    after: rows.length > PAGE_SIZE && last ? `${last.rank}.${last.fame}.${last.id}` : null,
  };
}
