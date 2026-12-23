import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { type Kysely, sql } from "kysely";

const folder = () => path.join(/* turbopackIgnore: true */ process.cwd(), "db", "migrations");

/** Runs the files in `db/migrations` that this database hasn't had yet. Returns their names. */
export async function migrate<T>(db: Kysely<T>): Promise<string[]> {
  const files = (await readdir(folder())).filter((f) => f.endsWith(".sql")).sort();
  return db.transaction().execute(async (tx) => {
    // Two deploys at once must not both run the same file.
    await sql`select pg_advisory_xact_lock(7265)`.execute(tx);
    await sql`create table if not exists migrations (name text primary key, run_at timestamptz not null default now())`.execute(tx);
    const { rows } = await sql<{ name: string }>`select name from migrations`.execute(tx);
    const done = new Set(rows.map((r) => r.name));
    const missing = files.filter((f) => !done.has(f));
    for (const file of missing) {
      const text = await readFile(path.join(folder(), file), "utf8");
      for (const statement of text.split(/;\s*$/m)) {
        if (statement.trim()) await sql.raw(statement).execute(tx);
      }
      await sql`insert into migrations (name) values (${file})`.execute(tx);
    }
    return missing;
  });
}
