import { z } from "zod";
import type { FilmCredit } from "@/lib/catalogue";

/**
 * Posters and character names from TMDB. Optional: without a key, or when TMDB fails, pages show
 * less. Nothing is stored; Next keeps each answer for 30 days, inside TMDB's six-month limit.
 */

const MONTH = 60 * 60 * 24 * 30;

const creditsSchema = z.object({
  cast: z.array(
    z.object({
      id: z.number(),
      media_type: z.string(),
      poster_path: z.string().nullish(),
      character: z.string().nullish(),
    }),
  ),
});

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
    const known = new Map(cast.map((c) => [`${c.media_type === "tv" ? "tv" : "film"}${c.id}`, c]));
    return films.map((film) => {
      const found = film.tmdbId ? known.get(`${film.kind}${film.tmdbId}`) : undefined;
      return found ? { ...film, role: found.character || film.role, posterPath: found.poster_path ?? null } : film;
    });
  } catch (error) {
    console.error("TMDB details are missing:", error instanceof Error ? error.message : "unknown error");
    return films;
  }
}

const videosSchema = z.object({
  results: z.array(z.object({ key: z.string(), site: z.string(), type: z.string(), official: z.boolean() })),
});

/** The YouTube ids of a film's official clips. */
export async function findOfficialClips(filmTmdbId: number, key: string): Promise<string[]> {
  const { results } = await ask(`/movie/${filmTmdbId}/videos`, videosSchema, key, {
    include_video_language: "en,hi,ta,te,ml,ko,ja,null",
  });
  return results.flatMap((v) => (v.site === "YouTube" && v.type === "Clip" && v.official ? [v.key] : []));
}
