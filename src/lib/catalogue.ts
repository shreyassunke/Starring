import { z } from "zod";
import sceneFilms from "../../data/scene-films.json";
import { hueFor } from "./collection";
import { type Actor, type Region, type Scene, regionSchema } from "./schema";

/** What the catalogue tells the screens. The facts live in Postgres and only `src/server/catalogue.ts` reads them. */

/** A picture on Wikimedia Commons. Its licence requires the credit to be shown with it. */
export type Photo = { file: string; author: string; license: string; licenseUrl: string | null; source: string };

export type Film = { id: string; title: string; year: number | null; kind: "film" | "tv"; tmdbId: number | null };
/** `posterPath` is from TMDB, and null when TMDB is off or doesn't know the film. */
export type FilmCredit = Film & { role: string | null; posterPath: string | null };
export type Award = { id: string; name: string; year: number | null; film: { id: string; title: string } | null };

/** Someone in the catalogue, as lists show them. */
export type PersonSummary = { slug: string; name: string; regions: Region[]; photoFile: string | null };
export type Person = Omit<PersonSummary, "photoFile"> & {
  id: string;
  tmdbId: number | null;
  photo: Photo | null;
  films: FilmCredit[];
  awards: Award[];
};

/** The body of `GET /api/actors`. `after` asks for the next page, and is null on the last. */
export const actorsPageSchema = z.object({
  people: z.array(
    z.object({ slug: z.string(), name: z.string(), regions: z.array(regionSchema), photoFile: z.string().nullable() }),
  ),
  after: z.string().nullable(),
});
export type ActorsPage = z.infer<typeof actorsPageSchema>;

/** The body of `GET /api/actors/[slug]/films`. */
export const filmChoicesSchema = z.object({ films: z.array(z.object({ title: z.string(), year: z.number().nullable() })) });
export type FilmChoices = z.infer<typeof filmChoicesSchema>;

export const MAX_QUERY = 100;

/** A catalogue person as an actor someone can add scenes to. The slug stays, so links and scenes agree. */
export function toActor({ slug, name, regions, photoFile }: PersonSummary): Actor {
  return {
    id: slug,
    name,
    regions,
    hue: hueFor(name),
    tagline: "",
    tmdbId: null,
    portraitPath: photoFile && `/commons/${photoFile}`,
  };
}

export const summaryOf = ({ slug, name, regions, photo }: Person): PersonSummary => ({
  slug,
  name,
  regions,
  photoFile: photo?.file ?? null,
});

const filmOfScene = new Map<string, string>(Object.entries(sceneFilms));
const plain = (title: string) => title.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/** Built-in scenes name their film exactly. A person's own are matched by title and, within a year, date. */
export function scenesInFilm(scenes: Scene[], film: Pick<Film, "id" | "title" | "year">): Scene[] {
  return scenes.filter((scene) => {
    const filmId = filmOfScene.get(scene.id);
    if (filmId) return filmId === film.id;
    return plain(scene.film) === plain(film.title) && film.year !== null && Math.abs(scene.year - film.year) <= 1;
  });
}

export type FilmGroup<T> = { heading: string; films: T[] };

/** Newest first, by decade. Unreleased films come before them all, and films without a date after. */
export function groupByDecade<T extends { title: string; year: number | null }>(films: T[], thisYear: number): FilmGroup<T>[] {
  const groups = new Map<string, T[]>();
  const sorted = films.toSorted((a, b) => (b.year ?? -1) - (a.year ?? -1) || a.title.localeCompare(b.title));
  for (const film of sorted) {
    const { year } = film;
    const heading = year === null ? "Undated" : year > thisYear ? "Upcoming" : `${Math.floor(year / 10) * 10}s`;
    groups.set(heading, [...(groups.get(heading) ?? []), film]);
  }
  return [...groups].map(([heading, inGroup]) => ({ heading, films: inGroup }));
}

/** The first `count` films, still in their groups. */
export function firstFilms<T>(groups: FilmGroup<T>[], count: number): FilmGroup<T>[] {
  let left = count;
  return groups.flatMap(({ heading, films }) => {
    const shown = films.slice(0, left);
    left -= shown.length;
    return shown.length ? [{ heading, films: shown }] : [];
  });
}
