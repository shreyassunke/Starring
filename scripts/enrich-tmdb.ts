/**
 * Fills in `tmdbId` and `portraitPath` in data/actors.json from TMDB.
 * Run `npm run enrich:tmdb` with TMDB_API_KEY in .env.local. Actors that already have an id are skipped.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { actorSchema, sceneSchema } from "../src/lib/schema";
import { pickPerson } from "./pick-person";

const ACTORS = "data/actors.json";

const searchSchema = z.object({
  results: z.array(z.object({ id: z.number(), profile_path: z.string().nullable() })),
});
const creditsSchema = z.object({
  cast: z.array(z.object({ title: z.string().optional(), original_title: z.string().optional() })),
});

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const key = process.env.TMDB_API_KEY;
if (!key) {
  console.error("Set TMDB_API_KEY in .env.local first (see .env.example).");
  process.exit(1);
}

async function tmdb<T>(path: string, params: Record<string, string>, schema: z.ZodType<T>): Promise<T> {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // v4 tokens are JWTs and go in a header; v3 keys go in the query string.
  const isToken = key!.startsWith("ey");
  if (!isToken) url.searchParams.set("api_key", key!);
  const res = await fetch(url, isToken ? { headers: { Authorization: `Bearer ${key}` } } : undefined);
  if (!res.ok) throw new Error(`TMDB answered ${res.status} for ${path}`);
  return schema.parse(await res.json());
}

const actors = z.array(actorSchema).parse(JSON.parse(readFileSync(ACTORS, "utf8")));
const scenes = z.array(sceneSchema).parse(JSON.parse(readFileSync("data/scenes.json", "utf8")));
const unmatched: string[] = [];

for (const actor of actors) {
  if (actor.tmdbId !== null) continue;
  const { results } = await tmdb("/search/person", { query: actor.name }, searchSchema);
  const candidates = await Promise.all(
    results.slice(0, 5).map(async (p) => {
      const { cast } = await tmdb(`/person/${p.id}/movie_credits`, {}, creditsSchema);
      return {
        tmdbId: p.id,
        portraitPath: p.profile_path,
        credits: cast.flatMap((c) => [c.title ?? "", c.original_title ?? ""]),
      };
    }),
  );
  const films = scenes.filter((s) => s.actorId === actor.id).map((s) => s.film);
  const match = pickPerson(candidates, films);
  if (!match) {
    unmatched.push(actor.name);
    continue;
  }
  actor.tmdbId = match.tmdbId;
  // Photos chosen by hand stay.
  actor.portraitPath ??= match.portraitPath;
  console.log(`${actor.name}: ${match.tmdbId}${match.portraitPath ? "" : " (no portrait on TMDB)"}`);
}

writeFileSync(ACTORS, `${JSON.stringify(actors, null, 2)}\n`);
if (unmatched.length) console.log(`No confident match, fill in by hand: ${unmatched.join(", ")}`);
