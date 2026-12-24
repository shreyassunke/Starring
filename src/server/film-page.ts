import { type CastMember, type FilmDetails, type FilmPerson, type PersonSummary, plain } from "@/lib/catalogue";
import { type CatalogueFilm, findByTmdbIds, findFilm } from "./catalogue";
import type { Db } from "./db";
import { findFilmDetails, withPortraits } from "./tmdb";

/** `known` are the people we have in it. `cast` is everyone, as far as TMDB says. */
export type FilmPage = Omit<CatalogueFilm, "cast"> & { known: FilmPerson[]; cast: CastMember[]; details: FilmDetails | null };

/** A film as its page shows it: the catalogue's facts, with TMDB's details, pictures and cast. */
export async function loadFilmPage(db: Db, id: string): Promise<FilmPage | null> {
  const found = await findFilm(db, id);
  if (!found) return null;
  const { cast: known, ...film } = found;
  const details = await findFilmDetails(film, known.find((p) => p.tmdbId)?.tmdbId ?? null);
  const billed = details?.cast ?? [];
  const listed = new Set(billed.map((b) => b.tmdbId));
  const [unlisted, inCatalogue] = await Promise.all([
    withPortraits(known.filter((p) => !p.tmdbId || !listed.has(p.tmdbId))),
    findByTmdbIds(db, billed.map((b) => b.tmdbId)),
  ]);
  return { ...film, known, details, cast: withDetails(unlisted, billed, inCatalogue) };
}

/** Everyone in a film once. Those with a profile come first, as billed, then those TMDB doesn't list, then the rest. */
export function withDetails(known: (PersonSummary & { role: string | null })[], billed: FilmDetails["cast"], inCatalogue: PersonSummary[]): CastMember[] {
  const people = new Map(inCatalogue.map((p) => [p.tmdbId, p]));
  // Some people in the catalogue have no TMDB id. In one film, the name is enough.
  const byName = new Map(known.filter((p) => !p.tmdbId).map((p) => [plain(p.name), p]));
  const cast = billed.map(({ tmdbId, name, role, portraitPath }): CastMember => {
    const person = people.get(tmdbId) ?? byName.get(plain(name));
    return { slug: person?.slug ?? null, name: person?.name ?? name, role, portraitPath: portraitPath ?? person?.portraitPath ?? null };
  });
  const linked = cast.filter((c) => c.slug);
  const slugs = new Set(linked.map((c) => c.slug));
  const others = known.filter((p) => !slugs.has(p.slug)).map(({ slug, name, role, portraitPath }) => ({ slug, name, role, portraitPath }));
  return [...linked, ...others, ...cast.filter((c) => !c.slug)];
}
