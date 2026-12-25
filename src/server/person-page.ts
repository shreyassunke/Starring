import type { Person } from "@/lib/catalogue";
import { findFilmsByTmdbIds, findPerson } from "./catalogue";
import rules from "../../data/ingest-rules.json";
import type { Db } from "./db";
import { findPictures, withPortraits, withTmdb } from "./tmdb";
import { findPhotosOf } from "./wikidata";

const MOST_PICTURES = 36;

/** Someone as their profile shows them: the catalogue's facts, with TMDB's pictures and roles, and films of theirs that Wikidata leaves out. */
export async function loadPersonPage(db: Db, slug: string): Promise<Person | null> {
  const found = await findPerson(db, slug);
  if (!found) return null;
  const [[person = found], films, fromTmdb, fromCommons] = await Promise.all([
    withPortraits([found]),
    withTmdb(found.films, found.tmdbId, (tmdbIds) => findFilmsByTmdbIds(db, tmdbIds)),
    findPictures(found.tmdbId),
    // Commons keeps explicit photos too, and nothing tells them apart.
    found.id in rules.held ? [] : findPhotosOf(found.id),
  ]);
  return { ...person, films, pictures: [...fromTmdb, ...fromCommons].slice(0, MOST_PICTURES) };
}
