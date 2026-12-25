import { z } from "zod";
import { type Film, type FilmCredit, type FilmDetails, type FoundFilm, type PersonSummary, type Picture, plain } from "@/lib/catalogue";

/**
 * Posters, character names, pictures, clips and missing headshots from TMDB. Optional: without a key, or when
 * TMDB fails, pages show less. Nothing is stored; Next keeps each answer for 30 days, inside TMDB's six-month limit.
 */

const MONTH = 60 * 60 * 24 * 30;

const creditsSchema = z.object({
  cast: z.array(
    z.object({
      id: z.number(),
      media_type: z.string(),
      title: z.string().nullish(),
      name: z.string().nullish(),
      release_date: z.string().nullish(),
      first_air_date: z.string().nullish(),
      poster_path: z.string().nullish(),
      character: z.string().nullish(),
    }),
  ),
});

type Listed = z.infer<typeof creditsSchema>["cast"][number];
const kindOf = (c: Listed) => (c.media_type === "tv" ? "tv" : "film");
const keyOf = (kind: Film["kind"], tmdbId: number) => `${kind}${tmdbId}`;
const sameYear = (c: Listed, film: Film) => {
  const year = Number((c.release_date || c.first_air_date || "").slice(0, 4));
  return !!year && !!film.year && Math.abs(year - film.year) <= 1;
};
/** A film among someone's, by its title and year. */
const byTitle = (cast: Listed[], film: Film) =>
  cast.find((c) => kindOf(c) === film.kind && sameYear(c, film) && plain(c.title ?? c.name ?? "") === plain(film.title));
/** Whether they act in it. Guests on a series are often listed without a role. */
const isPart = (c: Listed) =>
  !/\b(self|himself|herself|themselves|uncredited|archive)\b/i.test(c.character ?? "") && (kindOf(c) === "film" || !!c.character);

const couldNotAdd = (error: unknown): Film[] => {
  console.error("Films only TMDB lists are missing:", error instanceof Error ? error.message : "unknown error");
  return [];
};

const posterSchema = z.object({ poster_path: z.string().nullish() });
/** Films to ask about one by one, when TMDB doesn't list the actor in them. */
const MOST_ASKED = 20;

/** Its errors never hold the address, which can contain the key. */
async function ask<T>(path: string, schema: z.ZodType<T>, key: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  // v4 tokens are JWTs and go in a header; v3 keys only work in the address.
  const isToken = key.startsWith("ey");
  if (!isToken) url.searchParams.set("api_key", key);
  const res = await fetch(url, {
    headers: isToken ? { Authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(5000),
    next: { revalidate: MONTH },
  });
  if (!res.ok) throw new Error(`TMDB answered ${res.status}`);
  return schema.parse(await res.json());
}

/**
 * The same films, with whatever TMDB adds to them. Never throws.
 *
 * Wikidata's cast lists are thin outside Hollywood. With `inCatalogue`, which finds the catalogue's films by TMDB's ids,
 * those TMDB says this person is in are added, unless it agrees on none of the films we know them for: then it may mean
 * someone else.
 */
export async function withTmdb(
  films: FilmCredit[],
  personTmdbId: number | null,
  inCatalogue: (tmdbIds: number[]) => Promise<Film[]> = async () => [],
): Promise<FilmCredit[]> {
  const key = process.env.TMDB_API_KEY;
  if (!key || !personTmdbId) return films;
  try {
    const { cast } = await ask(`/person/${personTmdbId}/combined_credits`, creditsSchema, key);
    const known = new Map(cast.map((c) => [keyOf(kindOf(c), c.id), c]));
    const matched = new Set<Listed>();
    const joined = films.map((film) => {
      const found = film.tmdbId ? known.get(keyOf(film.kind, film.tmdbId)) : byTitle(cast, film);
      if (found) matched.add(found);
      return found ? { ...film, role: found.character || film.role, posterPath: found.poster_path ?? null } : film;
    });
    const unlisted = joined.filter((f) => f.tmdbId && !known.has(keyOf(f.kind, f.tmdbId))).slice(0, MOST_ASKED);
    const posters = new Map(
      await Promise.all(
        unlisted.map(async (f) => {
          const found = await ask(`/${f.kind === "tv" ? "tv" : "movie"}/${f.tmdbId}`, posterSchema, key).catch(() => null);
          return [f.id, found?.poster_path ?? null] as const;
        }),
      ),
    );
    const missing = new Map(matched.size ? [...known].filter(([, c]) => !matched.has(c) && isPart(c)) : []);
    const more = missing.size ? await inCatalogue([...new Set([...missing.values()].map((c) => c.id))]).catch(couldNotAdd) : [];
    const added = more.flatMap((film): FilmCredit[] => {
      const key = film.tmdbId && keyOf(film.kind, film.tmdbId);
      const listed = key && missing.get(key);
      if (!listed || !sameYear(listed, film) || films.some((f) => f.id === film.id)) return [];
      // The catalogue can have two films with one TMDB id.
      missing.delete(key);
      return [{ ...film, role: listed.character || null, posterPath: listed.poster_path ?? null }];
    });
    return [...joined.map((f) => (posters.has(f.id) ? { ...f, posterPath: posters.get(f.id) ?? null } : f)), ...added];
  } catch (error) {
    console.error("TMDB details are missing:", error instanceof Error ? error.message : "unknown error");
    return films;
  }
}

/** The same films, with their posters. Never throws. */
export async function withPosters(films: FoundFilm[]): Promise<FoundFilm[]> {
  const key = process.env.TMDB_API_KEY;
  if (!key) return films;
  return Promise.all(
    films.map(async (film) => {
      if (!film.tmdbId) return film;
      const found = await ask(`/${film.kind === "tv" ? "tv" : "movie"}/${film.tmdbId}`, posterSchema, key).catch(() => null);
      return { ...film, posterPath: found?.poster_path ?? null };
    }),
  );
}

const text = z.string().nullish();
const named = z.array(z.object({ name: z.string() })).default([]);
const crewSchema = z.array(z.object({ name: z.string(), job: text })).default([]);
const performer = z.object({ id: z.number(), name: z.string(), profile_path: text, order: z.number().default(9999) });
/** Films and series share most fields. Only what is on a film's page is read. */
const detailsSchema = z.object({
  id: z.number(),
  title: text,
  name: text,
  original_title: text,
  original_name: text,
  overview: text,
  tagline: text,
  release_date: text,
  first_air_date: text,
  runtime: z.number().nullish(),
  number_of_seasons: z.number().nullish(),
  number_of_episodes: z.number().nullish(),
  genres: named,
  production_countries: named,
  original_language: text,
  poster_path: text,
  backdrop_path: text,
  created_by: named,
  credits: z.object({ cast: z.array(performer.extend({ character: text })), crew: crewSchema }).optional(),
  aggregate_credits: z.object({ cast: z.array(performer.extend({ roles: z.array(z.object({ character: text })) })) }).optional(),
});

/** Long-running series list hundreds. */
const MOST_CAST = 60;
const languages = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
const namesOf = (list: { name: string }[], most: number) => [...new Set(list.map((n) => n.name))].slice(0, most);

/**
 * What TMDB knows about a film: who made it, who is in it, its story and pictures. One without a TMDB id is looked for
 * among the films of `personTmdbId`, who is in it. Never throws.
 */
export async function findFilmDetails(film: Film, personTmdbId: number | null): Promise<FilmDetails | null> {
  const key = process.env.TMDB_API_KEY;
  if (!key) return null;
  try {
    const tmdbId =
      film.tmdbId ?? (personTmdbId && byTitle((await ask(`/person/${personTmdbId}/combined_credits`, creditsSchema, key)).cast, film)?.id);
    if (!tmdbId) return null;
    const isSeries = film.kind === "tv";
    const path = `/${isSeries ? "tv" : "movie"}/${tmdbId}`;
    const found = await ask(path, detailsSchema, key, { append_to_response: isSeries ? "aggregate_credits" : "credits" });
    const crew = found.credits?.crew ?? [];
    const cast = [
      ...(found.credits?.cast ?? []).map((c) => ({ ...c, role: c.character })),
      ...(found.aggregate_credits?.cast ?? []).map((c) => ({ ...c, role: c.roles.flatMap((r) => r.character || []).slice(0, 2).join(", ") })),
    ];
    const originalTitle = found.original_title || found.original_name || null;
    return {
      overview: found.overview || null,
      tagline: found.tagline || null,
      originalTitle: originalTitle && plain(originalTitle) !== plain(film.title) ? originalTitle : null,
      madeBy: namesOf(isSeries ? found.created_by : crew.filter((c) => c.job === "Director"), 3),
      writers: namesOf(crew.filter((c) => ["Writer", "Screenplay", "Story"].includes(c.job ?? "")), 4),
      released: found.release_date || found.first_air_date || null,
      minutes: found.runtime || null,
      seasons: found.number_of_seasons || null,
      episodes: found.number_of_episodes || null,
      genres: namesOf(found.genres, 4),
      countries: namesOf(found.production_countries, 4),
      language: (found.original_language && languages.of(found.original_language)) || null,
      posterPath: found.poster_path ?? null,
      backdropPath: found.backdrop_path ?? null,
      cast: cast
        .sort((a, b) => a.order - b.order)
        .slice(0, MOST_CAST)
        .map((c) => ({ tmdbId: c.id, name: c.name, role: c.role || null, portraitPath: c.profile_path ?? null })),
      source: `https://www.themoviedb.org${path}`,
    };
  } catch (error) {
    console.error("TMDB's film details are missing:", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}

const personSchema = z.object({ profile_path: z.string().nullish() });

/** The same people, with TMDB's headshot for anyone who has no photo we can credit. Never throws. */
export async function withPortraits<T extends Pick<PersonSummary, "tmdbId" | "portraitPath">>(people: T[]): Promise<T[]> {
  const key = process.env.TMDB_API_KEY;
  if (!key) return people;
  return Promise.all(
    people.map(async (person) => {
      if (person.portraitPath || !person.tmdbId) return person;
      try {
        const { profile_path } = await ask(`/person/${person.tmdbId}`, personSchema, key);
        return { ...person, portraitPath: profile_path ?? null };
      } catch (error) {
        console.error("A TMDB headshot is missing:", error instanceof Error ? error.message : "unknown error");
        return person;
      }
    }),
  );
}

const imageSchema = z.object({ file_path: z.string(), width: z.number(), height: z.number() });
const portraitsSchema = z.object({ profiles: z.array(imageSchema) });
const taggedSchema = z.object({ results: z.array(imageSchema.extend({ image_type: z.string() })) });

/** Portraits and film stills of someone. Never throws. */
export async function findPictures(personTmdbId: number | null): Promise<Picture[]> {
  const key = process.env.TMDB_API_KEY;
  if (!key || !personTmdbId) return [];
  const orNone = (error: unknown) => {
    console.error("TMDB pictures are missing:", error instanceof Error ? error.message : "unknown error");
    return [];
  };
  const [portraits, stills] = await Promise.all([
    ask(`/person/${personTmdbId}/images`, portraitsSchema, key).then((r) => r.profiles, orNone),
    // Posters are in the filmography already.
    ask(`/person/${personTmdbId}/tagged_images`, taggedSchema, key).then((r) => r.results.filter((i) => i.image_type !== "poster"), orNone),
  ]);
  const once = new Map([...portraits, ...stills].map((i) => [i.file_path, i]));
  return [...once.values()].map(({ file_path, width, height }) => ({
    src: `https://image.tmdb.org/t/p/w500${file_path}`,
    large: `https://image.tmdb.org/t/p/w1280${file_path}`,
    width,
    height,
    source: `https://www.themoviedb.org/person/${personTmdbId}`,
    credit: null,
  }));
}

const videosSchema = z.object({
  results: z.array(z.object({ key: z.string(), site: z.string(), type: z.string(), official: z.boolean() })),
});

/** The YouTube ids of a film's or series' official clips. */
export async function findOfficialClips({ kind, tmdbId }: Pick<Film, "kind"> & { tmdbId: number }, key: string): Promise<string[]> {
  const { results } = await ask(`/${kind === "tv" ? "tv" : "movie"}/${tmdbId}/videos`, videosSchema, key, {
    include_video_language: "en,hi,ta,te,ml,ko,ja,null",
  });
  return results.flatMap((v) => (v.site === "YouTube" && v.type === "Clip" && v.official ? [v.key] : []));
}
