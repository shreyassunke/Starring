import { getDb } from "@/server/db";
import { migrate } from "@/server/migrate";

/** Brings the database in DATABASE_URL up to date. The local database does this by itself. */
try {
  process.loadEnvFile(".env.local");
} catch {}

if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL first. The local database needs no migrating.");
  process.exit(1);
}
const db = await getDb();
const done = await migrate(db);
console.log(done.length ? `Ran ${done.join(", ")}.` : "Already up to date.");
await db.destroy();
