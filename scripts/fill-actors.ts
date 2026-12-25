import { incompleteActors, withFound } from "@/lib/found";
import { diffData } from "@/lib/saved-data";
import { lookUpActor } from "@/server/actor-lookup";
import { getDb } from "@/server/db";
import { applyChanges, loadUserData, usersWithOwnActors } from "@/server/user-data";
import { allUploads } from "./channel-uploads";

/**
 * Finds every actor people added who is missing facts or clips, and fills them in. Nothing a person entered changes,
 * and running it again only does what is left. Clips for the rest of the catalogue come from `npm run ingest -- clips`.
 *
 *   npm run actors:fill                 everyone people added
 *   npm run actors:fill -- --dry-run    list who is missing something, and change nothing
 *
 * It names actors, never the people who added them.
 */

try {
  process.loadEnvFile(".env.local");
} catch {}

const dryRun = process.argv.includes("--dry-run");
const db = await getDb();
const key = process.env.YOUTUBE_API_KEY;
if (!key) console.log("YOUTUBE_API_KEY isn't set, so no clips will be found.");
const uploads = key && !dryRun ? await allUploads(key) : undefined;
const problems: string[] = [];
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

for (const userId of await usersWithOwnActors(db)) {
  const { additions } = await loadUserData(db, userId);
  for (const actor of incompleteActors(additions)) {
    if (dryRun) {
      console.log(`${actor.name}: ${actor.personSlug ? "no clips" : "no biography, films or clips"}`);
      continue;
    }
    try {
      const { person, clips, clipsFailed } = await lookUpActor(db, actor, { uploads });
      if (clipsFailed) problems.push(`${actor.name}: YouTube couldn't be asked for clips`);
      if (!person) {
        problems.push(`${actor.name}: nobody by that name in ${actor.regions.join(", ")} cinema`);
        continue;
      }
      // Loaded again, because the person may have changed something during the lookup.
      const now = await loadUserData(db, userId);
      const changes = diffData(now, { ...now, additions: withFound(now.additions, actor, { person, clips }) });
      if (changes) await applyChanges(db, userId, changes);
      console.log(`${actor.name}: linked to ${person.slug}, ${clips.length} clips found`);
    } catch (error) {
      problems.push(`${actor.name}: ${reasonOf(error)}`);
    }
  }
}

if (problems.length) {
  console.log(`\n${problems.length} still missing something:\n${problems.join("\n")}`);
  process.exitCode = 1;
}
await db.destroy();
