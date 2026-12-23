import type { Person } from "@/lib/catalogue";
import { findPerson } from "./catalogue";
import type { Db } from "./db";
import { withPortraits, withTmdb } from "./tmdb";

/** Someone as their profile shows them: the catalogue's facts, with TMDB's pictures and roles. */
export async function loadPersonPage(db: Db, slug: string): Promise<Person | null> {
  const found = await findPerson(db, slug);
  if (!found) return null;
  const [[person = found], films] = await Promise.all([withPortraits([found]), withTmdb(found.films, found.tmdbId)]);
  return { ...person, films };
}
