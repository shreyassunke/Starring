import { importedSince, savePerson } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { createWikidata } from "@/server/wikidata";
import { regionSchema } from "@/lib/schema";
import seedPeople from "../data/seed-people.json";

/**
 * Fills the catalogue from Wikidata. Run it again to refresh people, or to carry on after stopping:
 * anyone imported in the last day is skipped.
 *
 *   npm run catalogue:import -- --seed                          the actors in data/seed-people.json
 *   npm run catalogue:import -- Q873 Q9570                      these people
 *   npm run catalogue:import -- --cinema Malayalam --top 200    a cinema's best-known actors
 *
 * Add --force to include people imported in the last day.
 */

const AT_ONCE = 2;
const PER_REQUEST = 5;
/** Without contact details, Wikimedia can't warn us about a problem, so imports stay small. */
const WITHOUT_CONTACT = 30;

try {
  process.loadEnvFile(".env.local");
} catch {}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : (args[at + 1] ?? "");
};
const contact = process.env.WIKIMEDIA_CONTACT?.trim();
const wikidata = createWikidata({ contact });

async function wanted(): Promise<string[]> {
  if (args.includes("--seed")) return Object.values(seedPeople);
  const cinema = option("--cinema");
  if (cinema !== undefined) {
    const region = regionSchema.safeParse(cinema);
    if (!region.success) stop(`--cinema must be one of ${regionSchema.options.join(", ")}.`);
    const top = Number(option("--top") ?? 200);
    if (!Number.isInteger(top) || top < 1 || top > 5000) stop("--top must be a whole number up to 5000.");
    if (!contact && top > WITHOUT_CONTACT) stop(needsContact);
    return wikidata.findActors(region.data, top);
  }
  return args.filter((a) => /^Q\d+$/.test(a));
}
const needsContact = `Set WIKIMEDIA_CONTACT in .env.local to a public page or address before importing more than ${WITHOUT_CONTACT} people. Wikimedia asks for one, and it is sent with every request.`;

const ids = [...new Set(await wanted())];
if (!ids.length) stop("Say who to import: --seed, --cinema <name> --top <number>, or Wikidata ids such as Q873.");
if (!contact && ids.length > WITHOUT_CONTACT) stop(needsContact);

const db = await getDb();
const recent = args.includes("--force") ? new Set<string>() : await importedSince(db, ids, new Date(Date.now() - 24 * 60 * 60 * 1000));
const waiting = ids.filter((id) => !recent.has(id));
if (recent.size) console.log(`Skipping ${recent.size} imported in the last day.`);

const batches = Array.from({ length: Math.ceil(waiting.length / PER_REQUEST) }, (_, i) =>
  waiting.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST),
);
const problems: string[] = [];
let [saved, credits, untitled] = [0, 0, 0];

async function importBatch(batch: string[]): Promise<void> {
  let found;
  try {
    found = await wikidata.fetchPeople(batch);
  } catch (error) {
    // People with long filmographies can be too much for one request.
    if (batch.length > 1) {
      const half = Math.ceil(batch.length / 2);
      await importBatch(batch.slice(0, half));
      return importBatch(batch.slice(half));
    }
    problems.push(`${batch.join()}: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  untitled += found.untitled;
  problems.push(...found.missing.map((id) => `${id}: not a person on Wikidata, or merged into another entry`));
  for (const person of found.people) {
    const result = await savePerson(db, person).catch((error: unknown) => ({
      saved: false as const,
      reason: error instanceof Error ? error.message : String(error),
    }));
    if (result.saved) {
      saved++;
      credits += person.films.length;
      console.log(`${person.name}: ${person.films.length} credits, ${person.regions.join(", ")}${person.photo ? "" : ", no photo we can credit"}`);
    } else {
      problems.push(`${person.name} (${person.id}): skipped, ${result.reason}`);
    }
  }
}

await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) await importBatch(batch);
  }),
);

console.log(`\nSaved ${saved} people and ${credits} credits. Left out ${untitled} films with no usable title.`);
if (problems.length) {
  console.log(`\n${problems.length} not imported:\n${problems.join("\n")}`);
  process.exitCode = 1;
}
await db.destroy();
