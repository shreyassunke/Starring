import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Bio, Photo } from "@/lib/catalogue";
import type { FoundClip, Media, Region } from "@/lib/schema";
import { type Generated, type GeneratedAlways, Kysely, PGliteDialect, PostgresDialect } from "kysely";
import pg from "pg";
import { migrate } from "./migrate";

/** The tables in `db/migrations`, from 002 on. Better Auth looks after its own. */
export type Database = {
  actors: {
    user_id: string;
    id: string;
    seq: Generated<string>;
    name: string;
    regions: string[];
    hue: number;
    tagline: string;
    tmdb_id: number | null;
    portrait_path: string | null;
    hidden: boolean;
    person_slug: string | null;
  };
  scenes: {
    user_id: string;
    id: string;
    seq: Generated<string>;
    actor_id: string;
    film: string;
    year: number;
    title: string;
    why: string;
    youtube_id: string | null;
    start_seconds: number | null;
    format: "vertical" | "horizontal";
    media: Media | null;
    thumbnail_id: string | null;
    hidden: boolean;
  };
  logs: { user_id: string; scene_id: string; seen_at: Date; rating: number | null; note: string | null };
  marks: { user_id: string; kind: "like" | "follow"; target_id: string; at: Date };
  photos: { user_id: string; actor_id: string; type: string; bytes: Uint8Array; version: string };
  files: { user_id: string; id: string; type: string | null; size: number; created_at: Generated<Date> };
  file_parts: { user_id: string; file_id: string; part: number; bytes: Uint8Array };
  /** The catalogue, shared by everyone. Only `catalogue.ts` uses these. */
  people: {
    id: string;
    slug: string;
    name: string;
    regions: Region[];
    tmdb_id: number | null;
    imdb_id: string | null;
    fame: number;
    photo: Photo | null;
    /** Empty for anyone imported before there were bios. */
    bio: Partial<Bio>;
    imported_at: Date;
    clips: Generated<FoundClip[]>;
    clips_at: Date | null;
    /** The name in small letters, for searching. */
    search: GeneratedAlways<string>;
  };
  /** Each time the app asked another site about an actor someone added. Only `actor-lookup.ts` uses this. */
  lookups: {
    id: Generated<string>;
    at: Generated<Date>;
    source: "Wikidata" | "YouTube";
    name: string;
    outcome: "found" | "none" | "failed";
    detail: string | null;
  };
  films: {
    id: string;
    title: string;
    year: number | null;
    fame: number;
    kind: "film" | "tv";
    tmdb_id: number | null;
    /** The title in small letters and without spaces, for searching. */
    search: GeneratedAlways<string>;
  };
  credits: { person_id: string; film_id: string; role: string | null };
  awards: { person_id: string; id: string; name: string; year: number | null; film_id: string | null };
};
export type Db = Kysely<Database>;

const localFolder = () => path.join(/* turbopackIgnore: true */ process.cwd(), ".data");

/** Without DATABASE_URL, Postgres runs inside the app and keeps its files in `.data`. */
export function usesLocalDatabase(): boolean {
  if (process.env.DATABASE_URL) return false;
  // Vercel throws away local files, so accounts would silently vanish.
  if (process.env.VERCEL) throw new Error("Set DATABASE_URL to a Postgres database.");
  return true;
}

/** Two processes writing the same database files would corrupt them. */
function lockLocalFolder() {
  const file = path.join(localFolder(), "lock");
  mkdirSync(localFolder(), { recursive: true });
  for (;;) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner = Number(readFileSync(file, "utf8"));
      if (owner === process.pid) break;
      if (isRunning(owner)) {
        throw new Error(
          `Another copy of Starring (process ${owner}) is using the local database. Stop it first. If there isn't one, delete ${file}.`,
        );
      }
      rmSync(file, { force: true });
    }
  }
  process.once("exit", () => rmSync(file, { force: true }));
}

function isRunning(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function open(): Promise<Db> {
  if (!usesLocalDatabase()) {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
    // An idle connection dropped by the host is replaced on the next query.
    pool.on("error", (error) => console.error("Database connection lost:", error.message));
    return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
  }
  lockLocalFolder();
  const { PGlite } = await import("@electric-sql/pglite");
  const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
  const pglite = await PGlite.create(path.join(localFolder(), "db"), { extensions: { pg_trgm } });
  const db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite }) });
  await migrate(db);
  return db;
}

// Kept on globalThis because `next dev` reloads this module after edits.
const shared = globalThis as typeof globalThis & { cinemaxDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  shared.cinemaxDb ??= open().catch((error) => {
    shared.cinemaxDb = undefined;
    throw error;
  });
  return shared.cinemaxDb;
}

/** Signs session cookies. The local database gets one of its own so nothing needs setting up. */
export function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (secret) return secret;
  if (!usesLocalDatabase()) throw new Error("Set BETTER_AUTH_SECRET to a long random value.");
  const file = path.join(localFolder(), "secret");
  try {
    return readFileSync(file, "utf8");
  } catch {
    const made = randomBytes(32).toString("base64url");
    writeFileSync(file, made, { mode: 0o600 });
    return made;
  }
}
