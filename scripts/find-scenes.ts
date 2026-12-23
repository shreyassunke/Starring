import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { TRUSTED_HANDLES } from "@/lib/clip-search";
import type { Person } from "@/lib/catalogue";
import { findPerson, searchPeople } from "@/server/catalogue";
import { type Upload, type WantedFilm, listUploads, loadVideos, matchUploads, rankCandidates } from "@/server/clip-finder";
import { getDb } from "@/server/db";
import { loadQueues, loadShared, loadSkipped, saveQueue, uploadsFile } from "@/server/review";
import { findOfficialClips } from "@/server/tmdb";

/**
 * Finds likely clips of an actor's best-known films and series, for a person to judge at /review.
 *
 *   npm run scenes:find -- --actor mohanlal
 *   npm run scenes:find -- --actor mohanlal --films 40
 *   npm run scenes:find -- --new 10                      the best-known actors with no scenes or clips waiting
 *
 * The first run lists every trusted channel's uploads, which takes a minute or two and at most
 * 2,800 of YouTube's 10,000 daily units. Later runs reuse that list for a week.
 */

const WEEK = 7 * 24 * 60 * 60 * 1000;
/** The newest 5,000 uploads of each channel. */
const PAGES_PER_CHANNEL = 100;

const uploadsSchema = z.object({
  listedAt: z.number(),
  uploads: z.array(z.object({ youtubeId: z.string(), title: z.string() })),
});

try {
  process.loadEnvFile(".env.local");
} catch {}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}
const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

const slug = option("--actor");
const newCount = Number(option("--new") ?? 0);
const filmCount = Number(option("--films") ?? 25);
if (!slug && !newCount) stop("Say whose scenes to find, such as --actor mohanlal, or --new 10.");
if (!Number.isInteger(newCount) || newCount < 0) stop("--new must be a whole number.");
if (!Number.isInteger(filmCount) || filmCount < 1) stop("--films must be a whole number.");
const youtubeKey = process.env.YOUTUBE_API_KEY;
if (!youtubeKey) stop("Set YOUTUBE_API_KEY in .env.local first (see .env.example).");
const tmdbKey = process.env.TMDB_API_KEY;
if (!tmdbKey) console.log("TMDB_API_KEY isn't set, so only YouTube channels are searched.");

// Also deletes anything found more than 30 days ago.
const queues = await loadQueues();
const [files, skipped] = [await loadShared(), await loadSkipped()];

const db = await getDb();
const people = slug ? await loadOne(slug) : await loadNew(newCount);
await db.destroy();

async function loadOne(wanted: string): Promise<Person[]> {
  const person = await findPerson(db, wanted);
  return person ? [person] : stop(`${wanted} isn't in the catalogue. Import them first with npm run catalogue:import.`);
}

/** The search leaves out the collection's actors already. */
async function loadNew(count: number): Promise<Person[]> {
  const waiting = new Set(queues.map((q) => q.slug));
  const chosen: Person[] = [];
  let after: string | undefined;
  do {
    const page = await searchPeople(db, { query: "", after });
    for (const { slug: next } of page.people) {
      const person = chosen.length < count && !waiting.has(next) ? await findPerson(db, next) : null;
      if (person) chosen.push(person);
    }
    after = page.after ?? undefined;
  } while (after && chosen.length < count);
  return chosen.length ? chosen : stop("Every actor in the catalogue has scenes, or clips waiting. Import more first.");
}

const uploads = await allUploads(youtubeKey);
for (const person of people) await findFor(person, youtubeKey);
console.log("\nRun npm run dev and open http://localhost:3000/review to judge them.");

async function findFor(person: Person, key: string): Promise<void> {
  // Films with a scene that still has no clip come first, however little known they are.
  const clipless = new Set(files.scenes.filter((s) => s.actorId === person.slug && !s.youtubeId).map((s) => files["scene-films"][s.id]));
  const chosen = person.films
    .toSorted((a, b) => Number(clipless.has(b.id)) - Number(clipless.has(a.id)))
    .slice(0, Math.max(filmCount, clipless.size));
  const dated = (list: typeof chosen) => list.flatMap((f): WantedFilm[] => (f.year ? [{ filmId: f.id, film: f.title, year: f.year }] : []));
  const wanted = dated(chosen);
  const others = dated(person.films.filter((f) => !chosen.includes(f)));

  const fromTmdb = await Promise.all(
    chosen.map(async (film) => {
      if (!tmdbKey || !film.tmdbId || !film.year) return [];
      const { id: filmId, title, year } = film;
      try {
        const ids = await findOfficialClips({ kind: film.kind, tmdbId: film.tmdbId }, tmdbKey);
        return ids.map((youtubeId) => ({ youtubeId, filmId, film: title, year, foundBy: "TMDB" as const }));
      } catch (error) {
        console.log(`TMDB has nothing for ${title}: ${error instanceof Error ? error.message : "failed"}`);
        return [];
      }
    }),
  );
  const fromChannels = matchUploads(uploads, wanted, person.name, others).map((m) => ({ ...m, foundBy: "YouTube" as const }));

  const done = new Set([...skipped, ...files.scenes.map((s) => s.youtubeId)]);
  const rankOf = new Map(chosen.map((f, i) => [f.id, i]));
  const found = [...fromTmdb.flat(), ...fromChannels]
    .filter((c) => !done.has(c.youtubeId))
    .sort((a, b) => (rankOf.get(a.filmId) ?? 0) - (rankOf.get(b.filmId) ?? 0));
  const videos = await loadVideos([...new Set(found.map((c) => c.youtubeId))], key);
  const candidates = rankCandidates(found, videos, person.name);
  await saveQueue({ slug: person.slug, name: person.name, foundAt: Date.now(), candidates });

  const films = new Set(candidates.map((c) => c.film));
  console.log(`\n${person.name}: ${candidates.length} likely clips from ${films.size} films.`);
  for (const c of candidates.slice(0, people.length > 1 ? 3 : 15)) {
    console.log(`  ${c.film} (${c.year}): ${c.videoTitle}${c.onlyIn ? ` [only ${c.onlyIn.length} countries]` : ""}`);
  }
}

async function allUploads(key: string): Promise<Upload[]> {
  const kept = await readFile(uploadsFile(), "utf8").then((text) => uploadsSchema.parse(JSON.parse(text)), () => null);
  if (kept && Date.now() - kept.listedAt < WEEK) return kept.uploads;
  const handles = [...TRUSTED_HANDLES];
  const uploads: Upload[] = [];
  const failed: string[] = [];
  console.log(`Listing ${handles.length} trusted channels…`);
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let handle = handles.shift(); handle; handle = handles.shift()) {
        try {
          const listed = await listUploads(handle, key, PAGES_PER_CHANNEL);
          uploads.push(...listed);
          console.log(`  ${handle}: ${listed.length}`);
        } catch (error) {
          failed.push(`${handle} (${error instanceof Error ? error.message : "failed"})`);
        }
      }
    }),
  );
  // A list with gaps isn't kept, so the next run tries again.
  if (failed.length) console.log(`Couldn't list ${failed.join(", ")}.`);
  else {
    await mkdir(path.dirname(uploadsFile()), { recursive: true });
    await writeFile(uploadsFile(), JSON.stringify({ listedAt: Date.now(), uploads }));
  }
  return uploads;
}
