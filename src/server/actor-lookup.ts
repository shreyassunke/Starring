import { type Person, sharesCinema } from "@/lib/catalogue";
import type { Found } from "@/lib/found";
import type { Region } from "@/lib/schema";
import { clipsCheckedAt, findByName, findPerson, saveClips, savePerson, withFilmsHere } from "./catalogue";
import { type Upload, clipsToTrust, findCandidates, searchTrusted } from "./clip-finder";
import type { Database, Db } from "./db";
import { type Wikidata, createWikidata } from "./wikidata";

/**
 * Finds out who an actor someone added is, and clips of them. The answers go into the shared catalogue, so nobody
 * is looked up twice. Every question to another site is written to `lookups`, which is also the log of failures.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const KEEP_LOG_FOR = 90 * DAY;
/** Someone may add actors faster than Wikimedia wants to hear from a site that gives no contact details. */
const WIKIDATA_A_DAY = process.env.WIKIMEDIA_CONTACT ? 300 : 30;
/** YouTube allows 100 searches a day, and scenes without a clip need some of them. */
const YOUTUBE_A_DAY = 40;
/** YouTube's rules allow keeping what it says for 30 days. Finding nothing is worth another try sooner. */
const keepClipsFor = (count: number) => (count ? 30 : 7) * DAY;

/** Why a lookup failed, in words for the person. */
export class LookupFailed extends Error {}

type Source = Database["lookups"]["source"];

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

async function note(db: Db, source: Source, name: string, outcome: Database["lookups"]["outcome"], detail: string | null = null) {
  await db.deleteFrom("lookups").where("at", "<", new Date(Date.now() - KEEP_LOG_FOR)).execute();
  await db.insertInto("lookups").values({ source, name, outcome, detail }).execute();
}

async function askedSince(db: Db, source: Source, since: Date): Promise<number> {
  const { count } = await db
    .selectFrom("lookups")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("source", "=", source)
    .where("at", ">=", since)
    .executeTakeFirstOrThrow();
  return Number(count);
}

type Wanted = { name: string; regions: Region[] };
type Options = {
  now?: Date;
  wikidata?: Pick<Wikidata, "findByName" | "fetchPeople">;
  /** Channel uploads to choose clips from. Without them, YouTube is searched. */
  uploads?: Upload[];
};

/** Asks Wikidata who this is and adds them to the catalogue. Null when it knows nobody by that name. */
async function importByName(db: Db, { name, regions }: Wanted, { now = new Date(), wikidata }: Options): Promise<string | null> {
  // They may be in the catalogue under a name quite unlike this one.
  const before = await db
    .selectFrom("lookups")
    .innerJoin("people", "people.id", "lookups.detail")
    .select(["people.slug", "people.regions"])
    .where("lookups.source", "=", "Wikidata")
    .where("lookups.name", "=", name)
    .where("lookups.outcome", "=", "found")
    .orderBy("lookups.at", "desc")
    .execute();
  const known = before.find((p) => sharesCinema(p, { regions }));
  if (known) return known.slug;
  const asked = await db
    .selectFrom("lookups")
    .select("id")
    .where("source", "=", "Wikidata")
    .where("name", "=", name)
    .where("outcome", "=", "none")
    .where("detail", "=", regions.join(", "))
    .where("at", ">=", new Date(now.getTime() - HOUR))
    .executeTakeFirst();
  if (asked) return null;
  if ((await askedSince(db, "Wikidata", new Date(now.getTime() - DAY))) >= WIKIDATA_A_DAY) {
    throw new LookupFailed("Too many actors have been looked up today. We’ll try again tomorrow.");
  }
  try {
    const source = wikidata ?? createWikidata({ contact: process.env.WIKIMEDIA_CONTACT?.trim() });
    const likely = (await source.findByName(name)).slice(0, 3);
    const { people, adult } = likely.length ? await source.fetchPeople(likely.map((l) => l.id)) : { people: [], adult: [] as string[] };
    const gapOf = new Map(likely.map((l) => [l.id, l.gap]));
    // Of two people with one name, the better known is far likelier to be meant.
    const [likeliest] = people
      .filter((p) => p.films.length > 0 && sharesCinema(p, { regions }))
      .sort((a, b) => (gapOf.get(a.id) ?? 0) - (gapOf.get(b.id) ?? 0) || b.fame - a.fame);
    // As in `bulk.ts`, someone listed as an adult-film performer never brings a film in.
    const person = likeliest && adult.includes(likeliest.id) ? await withFilmsHere(db, likeliest) : likeliest;
    if (!person?.films.length) {
      await note(db, "Wikidata", name, "none", regions.join(", "));
      return null;
    }
    const result = await savePerson(db, person);
    if (!result.saved) throw new Error(result.reason);
    await note(db, "Wikidata", name, "found", person.id);
    const { slug } = await db.selectFrom("people").select("slug").where("id", "=", person.id).executeTakeFirstOrThrow();
    return slug;
  } catch (error) {
    await note(db, "Wikidata", name, "failed", reasonOf(error));
    throw new LookupFailed("The biography and films couldn’t be loaded. Try again in a few minutes.");
  }
}

/** Someone's clips, looked for again when what we have is old. */
async function findClips(db: Db, person: Person, { now = new Date(), uploads }: Options = {}): Promise<Pick<Found, "clips" | "clipsFailed">> {
  const kept = { clips: person.clips, clipsFailed: false };
  const checked = await clipsCheckedAt(db, person.slug);
  if (checked && now.getTime() - checked.getTime() < keepClipsFor(person.clips.length)) return kept;
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return kept;
  if (!uploads && (await askedSince(db, "YouTube", new Date(now.getTime() - DAY))) >= YOUTUBE_A_DAY) return { ...kept, clipsFailed: true };
  try {
    const candidates = await findCandidates(person, person.films, {
      uploads: uploads ?? (await searchTrusted(person.name, key)),
      keys: { youtube: key, tmdb: process.env.TMDB_API_KEY },
    });
    const clips = clipsToTrust(candidates);
    await saveClips(db, [{ slug: person.slug, clips }]);
    await note(db, "YouTube", person.name, clips.length ? "found" : "none");
    return { clips, clipsFailed: false };
  } catch (error) {
    await note(db, "YouTube", person.name, "failed", reasonOf(error));
    return { ...kept, clipsFailed: true };
  }
}

/** Who this is and their clips. Throws LookupFailed when we couldn't find out, which isn't the same as finding nobody. */
export async function lookUpActor(db: Db, wanted: Wanted, options: Options = {}): Promise<Found> {
  const slug = (await findByName(db, wanted)) ?? (await importByName(db, wanted, options));
  const person = slug && (await findPerson(db, slug));
  if (!person) return { person: null, clips: [], clipsFailed: false };
  return { person: { slug: person.slug, portraitPath: person.portraitPath }, ...(await findClips(db, person, options)) };
}
