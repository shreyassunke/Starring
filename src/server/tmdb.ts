import { z } from "zod";
import { type Film, type FilmCredit, type PersonSummary, type Picture, plain } from "@/lib/catalogue";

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

/** The same films, with whatever TMDB adds to them. Never throws. */
export async function withTmdb(films: FilmCredit[], personTmdbId: number | null): Promise<FilmCredit[]> {
  const key = process.env.TMDB_API_KEY;
  if (!key || !personTmdbId) return films;
  try {
    const { cast } = await ask(`/person/${personTmdbId}/combined_credits`, creditsSchema, key);
    const kindOf = (c: (typeof cast)[number]) => (c.media_type === "tv" ? "tv" : "film");
    const known = new Map(cast.map((c) => [`${kindOf(c)}${c.id}`, c]));
    const byTitle = (film: FilmCredit) =>
      cast.find((c) => {
        const year = Number((c.release_date || c.first_air_date || "").slice(0, 4));
        return kindOf(c) === film.kind && !!year && !!film.year && Math.abs(year - film.year) <= 1 && plain(c.title ?? c.name ?? "") === plain(film.title);
      });
    const joined = films.map((film) => {
      const found = film.tmdbId ? known.get(`${film.kind}${film.tmdbId}`) : byTitle(film);
      return found ? { ...film, role: found.character || film.role, posterPath: found.poster_path ?? null } : film;
    });
    const unlisted = joined.filter((f) => f.tmdbId && !known.has(`${f.kind}${f.tmdbId}`)).slice(0, MOST_ASKED);
    const posters = new Map(
      await Promise.all(
        unlisted.map(async (f) => {
          const found = await ask(`/${f.kind === "tv" ? "tv" : "movie"}/${f.tmdbId}`, posterSchema, key).catch(() => null);
          return [f.id, found?.poster_path ?? null] as const;
        }),
      ),
    );
    return joined.map((f) => (posters.has(f.id) ? { ...f, posterPath: posters.get(f.id) ?? null } : f));
  } catch (error) {
    console.error("TMDB details are missing:", error instanceof Error ? error.message : "unknown error");
    return films;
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
