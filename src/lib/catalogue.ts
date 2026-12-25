import { z } from "zod";
import sceneFilms from "../../data/scene-films.json";
import { hueFor, isOwnActor, plural } from "./collection";
import { type Actor, type FoundClip, type Region, type Scene, foundClipSchema, regionSchema } from "./schema";

/** What the catalogue tells the screens. The facts live in Postgres and only `src/server/catalogue.ts` reads them. */

/** A picture on Wikimedia Commons. Its licence requires the credit to be shown with it. */
export type Photo = { file: string; author: string; license: string; licenseUrl: string | null; source: string };

/** A picture of someone. `credit` is null when it is from TMDB, which the About page credits. */
const pictureSchema = z.object({
  src: z.url({ protocol: /^https$/ }),
  large: z.url({ protocol: /^https$/ }),
  width: z.number(),
  height: z.number(),
  /** The page it came from. */
  source: z.url({ protocol: /^https$/ }),
  credit: z.object({ author: z.string(), license: z.string(), licenseUrl: z.string().nullable() }).nullable(),
});
export type Picture = z.infer<typeof pictureSchema>;

/** Fewer than this many portraits would come round too often. */
const ENOUGH_PORTRAITS = 4;
const MOST_BEHIND_A_NAME = 12;

/**
 * What passes behind someone's name on their profile: TMDB's portraits, then its film stills of them. Commons photos can be of a
 * group or a place, so they join only when there are few portraits. The portrait beside the name isn't repeated.
 */
export function backdropPictures(pictures: Picture[], portraitPath: string | null): Picture[] {
  const file = portraitPath?.replace(/^.*\//, "").replaceAll("_", " ");
  const others = pictures.filter((p) => !file || decodeURIComponent(new URL(p.large).pathname).replace(/^.*\//, "").replaceAll("_", " ") !== file);
  const portraits = others.filter((p) => !p.credit);
  return (portraits.length >= ENOUGH_PORTRAITS ? portraits : others).slice(0, MOST_BEHIND_A_NAME);
}

/** Something we say about a person, and the page it came from. */
const factSchema = <T extends z.ZodType>(value: T) => z.object({ value, source: z.url({ protocol: /^https$/ }) });
export type Fact<T> = { value: T; source: string };

export type Bio = {
  /** "1960-05-21", or "1960-05" or "1960" when that is all anyone knows. */
  born: Fact<string> | null;
  died: Fact<string> | null;
  birthplace: Fact<string> | null;
  /** Shortened from Wikipedia, whose licence requires that to be said. */
  summary: Fact<string> | null;
  /** In centimetres. */
  height: Fact<number> | null;
  /** In kilograms. */
  weight: Fact<number> | null;
  measurements: Fact<string> | null;
};
export const NO_BIO: Bio = {
  born: null,
  died: null,
  birthplace: null,
  summary: null,
  height: null,
  weight: null,
  measurements: null,
};

/** `data/bio-facts.json`: facts entered by hand, by the actor's slug. They win over imported ones. */
export const handFactsSchema = z.record(
  z.string(),
  z
    .strictObject({
      height: factSchema(z.number().min(50).max(260)),
      weight: factSchema(z.number().min(20).max(400)),
      measurements: factSchema(z.string().min(1).max(80)),
    })
    .partial(),
);

/** Whole years between two dates written like "1960-05-21". */
const yearsBetween = (from: string, to: string) =>
  Number(to.slice(0, 4)) - Number(from.slice(0, 4)) - (to.slice(5) < from.slice(5) ? 1 : 0);
const isExact = (date: string) => date.length === 10;

/** Their age today, or when they died. Null unless the dates are known to the day. */
export function ageOf({ born, died }: Bio, today: string): number | null {
  const until = died?.value ?? today;
  return born && isExact(born.value) && isExact(until) ? yearsBetween(born.value, until) : null;
}

/** The latest day a partly known date could mean. */
const latestDay = (date: string) => (date.length === 7 ? `${date}-31` : date.padEnd(10, "-12-31"));

/** Whether someone born on this day, as far as it is known, may still be under 18. */
export const mayBeUnder18 = (born: string, today: string) => yearsBetween(latestDay(born), today) < 18;

/** Hides height, weight and measurements unless the person certainly reached 18. */
export function withoutMinorsBody(bio: Bio, today: string): Bio {
  const born = bio.born?.value;
  return born && !mayBeUnder18(born, bio.died?.value ?? today) ? bio : { ...bio, height: null, weight: null, measurements: null };
}

/** "21 May 1960", or as much of it as is known. */
export function dateInWords(date: string): string {
  const [year, month, day] = date.split("-");
  const monthName =
    month && new Date(`${year}-${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
  return [day && Number(day), monthName, year].filter(Boolean).join(" ");
}

export type Film = { id: string; title: string; year: number | null; kind: "film" | "tv"; tmdbId: number | null };
/** `posterPath` is from TMDB, and null when TMDB is off or doesn't know the film. */
export type FilmCredit = Film & { role: string | null; posterPath: string | null };
/** A film as a search shows it. */
export type FoundFilm = Omit<FilmCredit, "role">;
export type Award = { id: string; name: string; year: number | null; film: { id: string; title: string } | null };

/** What TMDB knows about a film or series. A field is null or empty when it doesn't say. */
export type FilmDetails = {
  overview: string | null;
  tagline: string | null;
  /** Only when it differs from the title in English. */
  originalTitle: string | null;
  /** A film's directors, or a series' creators. */
  madeBy: string[];
  writers: string[];
  /** Like "1995-12-15". */
  released: string | null;
  minutes: number | null;
  seasons: number | null;
  episodes: number | null;
  genres: string[];
  countries: string[];
  language: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  /** In the order they are billed. */
  cast: { tmdbId: number; name: string; role: string | null; portraitPath: string | null }[];
  /** The page it came from. */
  source: string;
};
/** Someone in a film. `slug` is null for people the catalogue doesn't have, who have no profile. */
export type CastMember = { slug: string | null; name: string; role: string | null; portraitPath: string | null };
/** Someone in a film whom the catalogue has, with every clip found for them. */
export type FilmPerson = PersonSummary & { role: string | null; clips: FoundClip[] };

/** Someone in the catalogue, as lists show them. `portraitPath` is like an actor's in the collection. */
export type PersonSummary = { slug: string; name: string; regions: Region[]; tmdbId: number | null; portraitPath: string | null };
export type Person = PersonSummary & {
  id: string;
  /** The Wikimedia Commons photo, which needs its credit. */
  photo: Photo | null;
  bio: Bio;
  films: FilmCredit[];
  awards: Award[];
  /** Found by the app, and chosen by nobody. */
  clips: FoundClip[];
  /** From TMDB and Wikimedia Commons, looked up when shown. */
  pictures: Picture[];
  /** The day these facts were last taken from their sources, like "2026-12-23". */
  checkedOn: string;
};

const nullableText = z.string().nullable();
const filmSchema = z.object({
  id: z.string(),
  title: z.string(),
  year: z.number().nullable(),
  kind: z.enum(["film", "tv"]),
  tmdbId: z.number().nullable(),
  role: nullableText,
  posterPath: nullableText,
});
const textFact = factSchema(z.string()).nullable();
const numberFact = factSchema(z.number()).nullable();

export const photoSchema: z.ZodType<Photo> = z.object({
  file: z.string(),
  author: z.string(),
  license: z.string(),
  licenseUrl: nullableText,
  source: z.string(),
});
export const bioSchema: z.ZodType<Bio> = z.object({
  born: textFact,
  died: textFact,
  birthplace: textFact,
  summary: textFact,
  height: numberFact,
  weight: numberFact,
  measurements: textFact,
});

/** The body of `GET /api/actors/[slug]`. */
export const personSchema: z.ZodType<Person> = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  regions: z.array(regionSchema),
  tmdbId: z.number().nullable(),
  portraitPath: z.string().startsWith("/").nullable(),
  photo: photoSchema.nullable(),
  bio: bioSchema,
  films: z.array(filmSchema),
  awards: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      year: z.number().nullable(),
      film: z.object({ id: z.string(), title: z.string() }).nullable(),
    }),
  ),
  clips: z.array(foundClipSchema),
  // Answers cached before there were pictures have none.
  pictures: z.array(pictureSchema).default([]),
  checkedOn: z.string(),
});

const summarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  regions: z.array(regionSchema),
  tmdbId: z.number().nullable(),
  portraitPath: z.string().startsWith("/").nullable(),
});

/** The body of `GET /api/actors`. `after` asks for the next page, and is null on the last. */
export const actorsPageSchema = z.object({ people: z.array(summarySchema), after: z.string().nullable() });
export type ActorsPage = z.infer<typeof actorsPageSchema>;

/** The body of `GET /api/films`. */
export const filmsPageSchema = z.object({ films: z.array(filmSchema.omit({ role: true })) });
export type FilmsPage = z.infer<typeof filmsPageSchema>;

/** The body of `GET /api/actors/clips`. */
export const followedPeopleSchema = z.object({ people: z.array(summarySchema.extend({ clips: z.array(foundClipSchema) })) });
export type FollowedPeople = z.infer<typeof followedPeopleSchema>;
/** How many followed actors the feed asks about at once. */
export const MOST_FOLLOWED = 100;

/** The body of `GET /api/actors/[slug]/films`. */
export const filmChoicesSchema = z.object({ films: z.array(z.object({ title: z.string(), year: z.number().nullable() })) });
export type FilmChoices = z.infer<typeof filmChoicesSchema>;

export const MAX_QUERY = 100;
/** What a search box asks for: what was typed, without the spaces around it, and no longer than a search may be. */
export const toQuery = (typed: string) => typed.trim().slice(0, MAX_QUERY).trim();
export const searchHref = (query: string) => (query ? `/search?${new URLSearchParams({ q: query })}` : "/search");

/** A catalogue person as an actor someone can add scenes to. The slug stays, so links and scenes agree. */
export function toActor({ slug, name, regions, portraitPath }: PersonSummary): Actor {
  return { id: slug, name, regions, hue: hueFor(name), tagline: "", tmdbId: null, portraitPath };
}

/** A name without what people often get wrong: accents, punctuation, spaces and doubled letters. */
const looseName = (name: string) => plain(name).replace(/(.)\1+/gu, "$1");

/**
 * How many letters apart two names are, or null when that is too many for one person. Accents, punctuation
 * and doubled letters don't count. A letter in six may differ, so "Agrawal" is "Aggarwal", but "Ajay" isn't "Vijay".
 */
export function nameGap(first: string, second: string): number | null {
  const [a, b] = [[...looseName(first)], [...looseName(second)]];
  let row = b.map((_, i) => i + 1);
  a.forEach((letter, i) => {
    const next: number[] = [];
    b.forEach((other, j) => {
      const diagonal = j ? row[j - 1]! : i;
      next.push(Math.min((row[j] ?? 0) + 1, (j ? next[j - 1]! : i + 1) + 1, diagonal + Number(letter !== other)));
    });
    row = next;
  });
  const gap = row.at(-1) ?? a.length;
  return gap <= Math.floor(Math.max(a.length, b.length) / 6) ? gap : null;
}

export const sharesCinema = (a: { regions: Region[] }, b: { regions: Region[] }) => a.regions.some((r) => b.regions.includes(r));

/** Whether this is someone in the collection. An actor a person added is matched by their link or, without one, by name and cinema. */
const isSamePerson = (actor: Actor, person: PersonSummary) =>
  actor.id === person.slug ||
  actor.personSlug === person.slug ||
  (isOwnActor(actor.id) &&
    !actor.personSlug &&
    looseName(actor.name) === looseName(person.name) &&
    sharesCinema(actor, person));

/**
 * Everyone who matches a search, once: `matches` from the collection, then `people` from the catalogue.
 * Someone in both is shown as the collection has them, even if only the catalogue's facts match the search.
 */
export function oneList(matches: Actor[], collection: Actor[], people: PersonSummary[]): Actor[] {
  const list = new Map(matches.map((a) => [a.id, a]));
  for (const person of people) {
    const actor = collection.find((a) => isSamePerson(a, person)) ?? toActor(person);
    list.set(actor.id, actor);
  }
  return [...list.values()];
}

const filmOfScene = new Map<string, string>(Object.entries(sceneFilms));
/** The catalogue's film for a built-in scene. */
export const filmIdOf = (sceneId: string): string | null => filmOfScene.get(sceneId) ?? null;
/** A title or name as its letters and digits alone. */
export const plain = (title: string) => title.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

/** Built-in scenes name their film exactly. A person's own are matched by title and, within a year, date. */
export function scenesInFilm(scenes: Scene[], film: Pick<Film, "id" | "title" | "year">): Scene[] {
  return scenes.filter((scene) => {
    const filmId = filmOfScene.get(scene.id);
    if (filmId) return filmId === film.id;
    return isFilm(scene, film);
  });
}

/** Whether a title and year, as written on a scene, are this film's. */
const isFilm = (scene: Pick<Scene, "film" | "year">, film: Pick<Film, "title" | "year">) =>
  plain(scene.film) === plain(film.title) && film.year !== null && Math.abs(scene.year - film.year) <= 1;

/** A film in someone's filmography, with their scenes from it. `id` is null when only a scene names it, so it has no page. */
export type FilmWithScenes = Omit<FilmCredit, "id"> & { id: string | null; scenes: Scene[] };

/** Every film, with the scenes from it. A scene from a film that isn't among them gets an entry of its own. */
export function filmsWithScenes(films: FilmCredit[], scenes: Scene[]): FilmWithScenes[] {
  const entries: FilmWithScenes[] = films.map((film) => ({ ...film, scenes: [] }));
  for (const scene of scenes) {
    const filmId = filmOfScene.get(scene.id);
    const entry = entries.find((f) => (filmId && f.id === filmId) || isFilm(scene, f));
    if (entry) entry.scenes.push(scene);
    else entries.push({ id: null, title: scene.film, year: scene.year, kind: "film", tmdbId: null, role: null, posterPath: null, scenes: [scene] });
  }
  return entries;
}

/** How many films and how many series, in words, like "12 films" and "1 TV series". */
export function countByKind(films: Pick<Film, "kind">[]): string[] {
  const series = films.filter((f) => f.kind === "tv").length;
  const others = films.length - series;
  return [others > 0 && plural(others, "film"), series > 0 && `${series} TV series`].filter((s) => s !== false);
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

/** The films with scenes and the first `count` of the others, still in their groups. */
export function firstFilms<T extends Pick<FilmWithScenes, "scenes">>(groups: FilmGroup<T>[], count: number): FilmGroup<T>[] {
  let left = count;
  return groups.flatMap(({ heading, films }) => {
    const shown = films.filter((f) => f.scenes.length > 0 || left-- > 0);
    return shown.length ? [{ heading, films: shown }] : [];
  });
}
