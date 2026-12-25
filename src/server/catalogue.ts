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
import seedPeople from "../../data/seed-people.json";
import { isBlocked } from "./clip-finder";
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

async function newSlug(db: Db, { id, name }: ImportedPerson): Promise<string> {
  const seedSlug = seedSlugs.get(id);
  if (seedSlug) return seedSlug;
  const base = slugBase(name);
  const rows = await db.selectFrom("people").select("slug").where("slug", "like", `${base}%`).execute();
  const taken = new Set([...rows.map((r) => r.slug), ...seedSlugs.values()]);
  // Addresses ending in "-x" belong to actors people add themselves.
  const free = (slug: string) => !taken.has(slug) && !slug.endsWith("-x");
  let slug = base;
  for (let n = 2; !free(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** Postgres allows a limited number of values in one statement. */
function chunks<T>(rows: T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / 1000) }, (_, i) => rows.slice(i * 1000, (i + 1) * 1000));
}

/**
 * Adds or refreshes one person, all or nothing. Refuses when they would lose more than half their
 * credits, because that is far likelier to be a bad edit or a cut-off reply than the truth.
 */
export async function savePerson(db: Db, person: ImportedPerson): Promise<{ saved: true } | { saved: false; reason: string }> {
  if (!person.films.length) return { saved: false, reason: "no films found" };
  return db.transaction().execute(async (tx) => {
    const existing = await tx.selectFrom("people").select("slug").where("id", "=", person.id).executeTakeFirst();
    const before = await tx.selectFrom("credits").select("film_id").where("person_id", "=", person.id).execute();
    const now = new Set(person.films.map((f) => f.id));
    const lost = before.filter((c) => !now.has(c.film_id)).length;
    if (lost > before.length / 2) return { saved: false, reason: `would lose ${lost} of ${before.length} credits` };

    const facts = {
      name: person.name,
      regions: person.regions,
      tmdb_id: person.tmdbId,
      imdb_id: person.imdbId,
      fame: person.fame,
      photo: person.photo,
      bio: person.bio,
      imported_at: new Date(),
    };
    const slug = existing?.slug ?? (await newSlug(tx, person));
    await tx
      .insertInto("people")
      .values({ id: person.id, slug, ...facts })
      .onConflict((oc) => oc.column("id").doUpdateSet(facts))
      .execute();

    // Always in the same order. Two imports saving a shared film would otherwise wait on each other for ever.
    const films = person.films
      .map(({ id, title, year, fame, kind, tmdbId }) => ({ id, title, year, fame, kind, tmdb_id: tmdbId }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const rows of chunks(films)) {
      await tx
        .insertInto("films")
        .values(rows)
        .onConflict((oc) =>
          oc.column("id").doUpdateSet((eb) => ({
            title: eb.ref("excluded.title"),
            year: eb.ref("excluded.year"),
            fame: eb.ref("excluded.fame"),
            kind: eb.ref("excluded.kind"),
            tmdb_id: eb.ref("excluded.tmdb_id"),
          })),
        )
        .execute();
    }
    await tx.deleteFrom("credits").where("person_id", "=", person.id).execute();
    for (const rows of chunks(person.films)) {
      await tx.insertInto("credits").values(rows.map((f) => ({ person_id: person.id, film_id: f.id, role: f.role }))).execute();
    }
    await tx.deleteFrom("awards").where("person_id", "=", person.id).execute();
    for (const rows of chunks(person.awards)) {
      await tx
        .insertInto("awards")
        .values(rows.map((a) => ({ person_id: person.id, id: a.id, name: a.name, year: a.year, film_id: a.filmId })))
        .execute();
    }
    return { saved: true };
  });
}

/** Which of these people were imported since `since`, so that a stopped import can carry on. */
export async function importedSince(db: Db, ids: string[], since: Date): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.selectFrom("people").select("id").where("id", "in", ids).where("imported_at", ">=", since).execute();
  return new Set(rows.map((r) => r.id));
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

/** Everyone in the catalogue, best known first. */
export async function allSlugs(db: Db): Promise<string[]> {
  const rows = await db.selectFrom("people").select("slug").orderBy("fame", "desc").orderBy("id").execute();
  return rows.map((r) => r.slug);
}

/** When someone last looked for clips of this person, or null. */
export async function clipsCheckedAt(db: Db, slug: string): Promise<Date | null> {
  const row = await db.selectFrom("people").select("clips_at").where("slug", "=", slug).executeTakeFirst();
  return row?.clips_at ?? null;
}

export async function saveClips(db: Db, slug: string, clips: FoundClip[]): Promise<void> {
  await db
    .updateTable("people")
    // The driver would send an array as a Postgres array, and this column is JSON.
    .set({ clips: sql`${JSON.stringify(clips)}::jsonb`, clips_at: new Date() })
    .where("slug", "=", slug)
    .execute();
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
 * People outside the seed, best known first, 48 at a time. A search puts names that contain the
 * text first, then names spelled like it, then people in films of that title.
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
    let people = from.selectFrom("people").where("people.slug", "not in", [...seedSlugs.values()]).where(matches);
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
