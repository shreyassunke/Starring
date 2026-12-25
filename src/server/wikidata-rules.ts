import { z } from "zod";
import type { Bio, Fact, Photo } from "@/lib/catalogue";
import { REGIONS, type Region } from "@/lib/schema";
import type { ImportedPerson } from "./catalogue";

/**
 * The rules that turn what Wikidata, Commons and Wikipedia say into a person. An actor someone adds and the ones
 * `bulk.ts` brings in by the thousand go through the same ones. Nothing here asks anybody or reads a file.
 */

/** One row of an answer, by the names its query gives the columns. */
export type Row = Record<string, string | undefined>;

/** Languages by the codes Wikidata gives them, and the cinema each stands for. */
export const CINEMAS: Record<string, { region: Region; item: string }> = {
  en: { region: "Hollywood", item: "Q1860" },
  hi: { region: "Hindi", item: "Q1568" },
  ta: { region: "Tamil", item: "Q5885" },
  te: { region: "Telugu", item: "Q8097" },
  ml: { region: "Malayalam", item: "Q36236" },
  ko: { region: "Korean", item: "Q9176" },
  ja: { region: "Japanese", item: "Q5287" },
};

/** Actor, and film, television, voice and stage actor. */
export const ACTOR_JOBS = ["Q33999", "Q10800557", "Q10798782", "Q2405480", "Q2259451"];

/** Announced but unfinished films. Wikidata doesn't count these as a kind of film. */
const FILM_PROJECT = "Q18011172";

export const metadataSchema = z.record(z.string(), z.object({ value: z.union([z.string(), z.number()]) })).default({});
export const idOf = (url: string | undefined) => url?.match(/\/entity\/(Q\d+)$/)?.[1];
const yearOf = (date: string | undefined) => (/^\d{4}-/.test(date ?? "") ? Number(date!.slice(0, 4)) : null);
export const numberOf = (text: string | undefined) => (/^\d{1,9}$/.test(text ?? "") ? Number(text) : null);

/** The Wikidata types that are films or series, from the rows of `kindsQuery`. */
export function kindsFrom(rows: Iterable<Row>): Map<string, "film" | "tv"> {
  const found = new Map<string, "film" | "tv">([[FILM_PROJECT, "film"]]);
  for (const { type, kind } of rows) {
    const id = idOf(type);
    // A few types are both, such as television films.
    if (id && found.get(id) !== "film") found.set(id, kind === "film" ? "film" : "tv");
  }
  return found;
}

type FilmFacts = Omit<ImportedPerson["films"][number], "role">;

/** A film from its row and Wikidata types, or why it can't be shown. */
export function filmFrom(row: Row, types: string[], kindOf: Map<string, "film" | "tv">): FilmFacts | "not a film" | "no title" {
  const id = idOf(row.film);
  const found = types.map((t) => kindOf.get(t));
  const kind = found.includes("film") ? "film" : found.includes("tv") ? "tv" : null;
  if (!id || !kind) return "not a film";
  const title = row.title ?? row.titleAny;
  if (!title) return "no title";
  return {
    id,
    title,
    // Series usually have a start instead of a release date.
    year: yearOf(row.released) ?? (kind === "tv" ? yearOf(row.began) : null),
    fame: numberOf(row.fame) ?? 0,
    kind,
    tmdbId: numberOf(kind === "film" ? row.tmdbFilm : row.tmdbTv),
  };
}

export type CreditFacts = { film: FilmFacts; /** Codes of the film's original languages. */ languages: string[]; role: string | null };

/** The name of someone's photo on Commons, from their row. */
export function photoFileOf(row: Row): string | undefined {
  const name = row.photo?.split("/Special:FilePath/")[1];
  return name && decodeURIComponent(name).replaceAll("_", " ");
}
/** The address of someone's article, from the rows of `bioQuery` about them. */
export const articleOf = (facts: Row[]) => facts.find((f) => f.fact === "article")?.value;

/** Someone with everything we know, or null when they have no name we can show. Every row must be about them. */
export function personFrom({
  row,
  credits,
  awards,
  facts,
  photo,
  summary,
}: {
  row: Row;
  credits: CreditFacts[];
  awards: Row[];
  facts: Row[];
  photo: Photo | null;
  summary: string | null;
}): ImportedPerson | null {
  const id = idOf(row.person);
  const name = row.name ?? row.nameAny;
  if (!id || !name) return null;
  return {
    id,
    name,
    regions: regionsFrom(credits.map((c) => c.languages)),
    tmdbId: numberOf(row.tmdb),
    imdbId: row.imdb ?? null,
    fame: numberOf(row.fame) ?? 0,
    photo,
    bio: bioFrom(id, facts, summary),
    films: credits.map(({ film, role }) => ({ ...film, role })),
    awards: awardsFrom(awards, new Set(credits.map((c) => c.film.id))),
  };
}

/** Each award once: Wikidata can repeat one for every film or date it was given for. */
function awardsFrom(rows: Row[], filmIds: Set<string>): ImportedPerson["awards"] {
  const awards = new Map<string, ImportedPerson["awards"][number]>();
  const inOrder = (r: Row) => `${r.when ?? "~"} ${r.film ?? "~"}`;
  for (const row of rows.toSorted((a, b) => (inOrder(a) < inOrder(b) ? -1 : 1))) {
    const id = row.won?.split("/statement/")[1];
    const name = row.award ?? row.awardAny;
    const filmId = idOf(row.film);
    if (id && name && !awards.has(id)) awards.set(id, { id, name, year: yearOf(row.when), filmId: filmId && filmIds.has(filmId) ? filmId : null });
  }
  return [...awards.values()];
}

/** Commons describes authors in HTML. */
function plainText(html: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&(\w+);/g, (all, name: string) => entities[name] ?? all)
    .replace(/\s+/g, " ")
    .trim();
}

const SUMMARY_LENGTH = 300;

/**
 * The first sentence or two of a Wikipedia article, without what is in brackets: pronunciations,
 * and dates that the bio gives already.
 */
export function summaryFrom(extract: string): string | null {
  const [opening = ""] = extract.trim().split("\n");
  const sentences: string[] = [];
  for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(withoutBrackets(opening))) {
    const last = sentences.at(-1);
    // "Samuel L." isn't a sentence.
    if (last && /(^|\s)(\p{Lu}|Jr|Sr|Dr|Mr|Mrs|Ms|St)\.\s*$/u.test(last)) sentences[sentences.length - 1] = last + segment;
    else sentences.push(segment);
  }
  const [first = "", second = ""] = sentences;
  const both = (first + second).trim();
  return (both.length <= SUMMARY_LENGTH ? both : first.trim()) || null;
}

function withoutBrackets(text: string): string {
  let depth = 0;
  const kept = [...text].filter((c) => {
    if (c === "(") depth++;
    const inside = depth > 0;
    if (c === ")" && depth) depth--;
    return !inside;
  });
  return kept.join("").replace(/\s+/g, " ").replace(/ ([,.;])/g, "$1");
}

/** The cinemas of the languages someone mostly works in, busiest first. */
function regionsFrom(languages: string[][]): Region[] {
  const counts = new Map<Region, number>();
  let known = 0;
  for (const codes of languages) {
    if (codes.length) known++;
    for (const code of codes) {
      const region = CINEMAS[code]?.region;
      if (region) counts.set(region, (counts.get(region) ?? 0) + 1);
    }
  }
  const main = [...counts].filter(([, n]) => n >= 10 || n >= known / 4).sort((a, b) => b[1] - a[1] || REGIONS.indexOf(a[0]) - REGIONS.indexOf(b[0]));
  return main.length ? main.map(([region]) => region) : ["Other"];
}

/** Wikidata counts 9 for a year, 10 for a month and 11 for a day. Anything vaguer is no use. */
const DATE_LENGTH: Record<string, number> = { "9": 4, "10": 7, "11": 10 };
const POSSIBLE = { height: [50, 260], weight: [20, 400] } as const;

/** What the rows of `bioQuery` say about one person. */
export function bioFrom(id: string, rows: Row[], summary: string | null): Bio {
  const about = (fact: string) => rows.filter((r) => r.fact === fact);
  const fact = <T>(value: T | null | undefined, property: string): Fact<T> | null =>
    value ? { value, source: `https://www.wikidata.org/wiki/${id}#${property}` } : null;
  /** The most exact date, and then the earliest. */
  const date = (name: string) =>
    about(name)
      .flatMap((r) => (/^\d{4}-/.test(r.value ?? "") ? r.value!.slice(0, DATE_LENGTH[r.precision ?? ""] ?? 0) || [] : []))
      .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))[0];
  /** The newest measurement, and then the largest, so that repeating an import changes nothing. */
  const size = (name: keyof typeof POSSIBLE, scale: number) => {
    const [least, most] = POSSIBLE[name];
    return about(name)
      .map((r) => ({ when: r.when ?? "", value: Math.round(Number(r.value) * scale) }))
      .filter(({ value }) => value >= least && value <= most)
      .sort((a, b) => (a.when === b.when ? b.value - a.value : a.when < b.when ? 1 : -1))[0]?.value;
  };
  // In English if possible, and then in the order of the alphabet, so that the answer doesn't depend on theirs.
  const inOrder = (r: Row) => `${r.language === "en" ? 0 : 1} ${r.value} ${r.country ?? ""}`;
  const place = about("birthplace").toSorted((a, b) => (inOrder(a) < inOrder(b) ? -1 : 1))[0];
  const article = about("article")[0]?.value;
  return {
    born: fact(date("born"), "P569"),
    died: fact(date("died"), "P570"),
    birthplace: fact(place && [...new Set([place.value, place.country])].filter(Boolean).join(", "), "P19"),
    summary: summary && article ? { value: summary, source: article } : null,
    height: fact(size("height", 100), "P2048"),
    weight: fact(size("weight", 1), "P2067"),
    // Wikidata has no property for these. They can be entered by hand.
    measurements: null,
  };
}

/** Who made a photo and its licence, or null when either is missing: then we couldn't credit it. */
export function creditOf(extmetadata: z.infer<typeof metadataSchema>): Pick<Photo, "author" | "license" | "licenseUrl"> | null {
  const detail = (name: string) => plainText(String(extmetadata[name]?.value ?? ""));
  const [author, license, licenseUrl] = [detail("Artist").slice(0, 200), detail("LicenseShortName"), detail("LicenseUrl")];
  return author && license ? { author, license, licenseUrl: /^https?:\/\//.test(licenseUrl) ? licenseUrl : null } : null;
}
