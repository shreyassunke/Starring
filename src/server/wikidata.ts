import { z } from "zod";
import type { Photo } from "@/lib/catalogue";
import type { Region } from "@/lib/schema";
import type { ImportedPerson } from "./catalogue";

/** The only file that knows how Wikidata and Wikimedia Commons answer. */

const SPARQL = "https://query.wikidata.org/sparql";
const COMMONS = "https://commons.wikimedia.org/w/api.php";

/** Languages by the codes Wikidata gives them, and the cinema each stands for. */
const CINEMAS: Record<string, { region: Region; item: string }> = {
  en: { region: "Hollywood", item: "Q1860" },
  hi: { region: "Hindi", item: "Q1568" },
  ta: { region: "Tamil", item: "Q5885" },
  te: { region: "Telugu", item: "Q8097" },
  ml: { region: "Malayalam", item: "Q36236" },
  ko: { region: "Korean", item: "Q9176" },
  ja: { region: "Japanese", item: "Q5287" },
};

/** Announced but unfinished films. Wikidata doesn't count these as a kind of film. */
const FILM_PROJECT = "Q18011172";

const cell = z.object({ value: z.string() }).optional();
const replySchema = z.object({ results: z.object({ bindings: z.array(z.record(z.string(), cell)) }) });
type Row = Record<string, string | undefined>;

const commonsSchema = z.object({
  query: z.object({
    pages: z.array(
      z.object({
        title: z.string(),
        imageinfo: z
          .array(
            z.object({
              descriptionurl: z.string(),
              extmetadata: z.record(z.string(), z.object({ value: z.union([z.string(), z.number()]) })).default({}),
            }),
          )
          .optional(),
      }),
    ),
  }),
});

const idOf = (url: string | undefined) => url?.match(/\/entity\/(Q\d+)$/)?.[1];
const yearOf = (date: string | undefined) => (/^\d{4}-/.test(date ?? "") ? Number(date!.slice(0, 4)) : null);
const dayOf = (date: string | undefined) => date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
const numberOf = (text: string | undefined) => (/^\d{1,9}$/.test(text ?? "") ? Number(text) : null);
const values = (ids: string[]) => ids.map((id) => `wd:${id}`).join(" ");
/** Many famous names and titles exist only under "mul", Wikidata's label for all languages. */
const label = (item: string, into: string) => `
  OPTIONAL { ${item} rdfs:label ?${into}En FILTER(LANG(?${into}En) = "en") }
  OPTIONAL { ${item} rdfs:label ?${into}Mul FILTER(LANG(?${into}Mul) = "mul") }`;

const kindsQuery = `SELECT DISTINCT ?type ?kind WHERE {
  { ?type wdt:P279* wd:Q11424 BIND("film" AS ?kind) } UNION { ?type wdt:P279* wd:Q5398426 BIND("tv" AS ?kind) }
}`;

const peopleQuery = (ids: string[]) => `SELECT ?person (SAMPLE(?nameEn) AS ?name) (SAMPLE(?nameMul) AS ?nameAny)
  (MIN(?birth) AS ?born) (MIN(?death) AS ?died) (SAMPLE(?image) AS ?photo) (SAMPLE(?tmdbId) AS ?tmdb)
  (SAMPLE(?imdbId) AS ?imdb) (SAMPLE(?links) AS ?fame)
WHERE {
  VALUES ?person { ${values(ids)} }
  ?person wdt:P31 wd:Q5 ; wikibase:sitelinks ?links . ${label("?person", "name")}
  OPTIONAL { ?person wdt:P569 ?birth } OPTIONAL { ?person wdt:P570 ?death } OPTIONAL { ?person wdt:P18 ?image }
  OPTIONAL { ?person wdt:P4985 ?tmdbId } OPTIONAL { ?person wdt:P345 ?imdbId }
} GROUP BY ?person`;

const creditsQuery = (ids: string[]) => `SELECT ?person ?film (SAMPLE(?titleEn) AS ?title) (SAMPLE(?titleMul) AS ?titleAny)
  (MIN(?date) AS ?released) (MIN(?start) AS ?began) (GROUP_CONCAT(DISTINCT ?code; separator=" ") AS ?languages)
  (GROUP_CONCAT(DISTINCT STRAFTER(STR(?type), "entity/"); separator=" ") AS ?types) (SAMPLE(?links) AS ?fame)
  (SAMPLE(?movieId) AS ?tmdbFilm) (SAMPLE(?seriesId) AS ?tmdbTv) (SAMPLE(?roleEn) AS ?role) (SAMPLE(?roleText) AS ?roleAny)
WHERE {
  VALUES ?person { ${values(ids)} }
  ?credit ps:P161 ?person ; a wikibase:BestRank . ?film p:P161 ?credit ; wdt:P31 ?type ; wikibase:sitelinks ?links .
  ${label("?film", "title")}
  OPTIONAL { ?film wdt:P577 ?date } OPTIONAL { ?film wdt:P580 ?start } OPTIONAL { ?film wdt:P364/wdt:P424 ?code }
  OPTIONAL { ?film wdt:P4947 ?movieId } OPTIONAL { ?film wdt:P4983 ?seriesId }
  OPTIONAL { ?credit pq:P453/rdfs:label ?roleEn FILTER(LANG(?roleEn) = "en") } OPTIONAL { ?credit pq:P4633 ?roleText }
} GROUP BY ?person ?film`;

const awardsQuery = (ids: string[]) => `SELECT ?person ?won (SAMPLE(?awardEn) AS ?award) (SAMPLE(?awardMul) AS ?awardAny)
  (MIN(?date) AS ?when) (SAMPLE(?work) AS ?film)
WHERE {
  VALUES ?person { ${values(ids)} }
  ?person p:P166 ?won . ?won ps:P166 ?item ; a wikibase:BestRank . ${label("?item", "award")}
  OPTIONAL { ?won pq:P585 ?date } OPTIONAL { ?won pq:P1686 ?work }
} GROUP BY ?person ?won`;

const topQuery = (language: string, top: number) => `SELECT ?person (SAMPLE(?links) AS ?fame) WHERE {
  ?film wdt:P364 wd:${language} ; wdt:P161 ?person .
  ?person wdt:P31 wd:Q5 ; wikibase:sitelinks ?links .
  FILTER EXISTS { VALUES ?job { wd:Q33999 wd:Q10800557 wd:Q10798782 wd:Q2405480 wd:Q2259451 } ?person wdt:P106 ?job }
} GROUP BY ?person HAVING(COUNT(DISTINCT ?film) >= 10) ORDER BY DESC(?fame) ?person LIMIT ${top}`;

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
  const main = [...counts].filter(([, n]) => n >= 10 || n >= known / 4).sort((a, b) => b[1] - a[1]);
  return main.length ? main.map(([region]) => region) : ["Other"];
}

/** Wikimedia refused or failed. `wait` is how long it asked for, in milliseconds. */
class Unavailable extends Error {
  constructor(message: string, readonly wait?: number) {
    super(message);
  }
}

export type Wikidata = ReturnType<typeof createWikidata>;

/** `contact` is a public page or address, which Wikimedia asks automated clients to give. */
export function createWikidata({ contact, retryDelay = 5000 }: { contact?: string; retryDelay?: number } = {}) {
  const agent = `film-catalogue-import/1.0${contact ? ` (${contact})` : ""}`;

  async function request(url: string, body?: URLSearchParams): Promise<unknown> {
    const once = async () => {
      const res = await fetch(url, {
        method: body ? "POST" : "GET",
        body,
        headers: { "User-Agent": agent, Accept: "application/json" },
        signal: AbortSignal.timeout(70_000),
      });
      if (!res.ok) {
        const wait = Number(res.headers.get("retry-after")) * 1000;
        throw new Unavailable(`${new URL(url).hostname} answered ${res.status}`, wait || undefined);
      }
      // A query that runs out of time is cut off part-way, which makes this throw.
      return (await res.json()) as unknown;
    };
    for (let attempt = 1; ; attempt++) {
      try {
        return await once();
      } catch (error) {
        if (attempt === 3) throw error;
        const asked = error instanceof Unavailable ? error.wait : undefined;
        await new Promise((r) => setTimeout(r, asked ?? retryDelay * attempt));
      }
    }
  }

  async function ask(query: string): Promise<Row[]> {
    const reply = replySchema.parse(await request(SPARQL, new URLSearchParams({ query, format: "json" })));
    return reply.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v?.value])));
  }

  let kinds: Promise<Map<string, "film" | "tv">> | undefined;
  async function loadKinds() {
    const rows = await ask(kindsQuery);
    const found = new Map<string, "film" | "tv">([[FILM_PROJECT, "film"]]);
    for (const { type, kind } of rows) {
      const id = idOf(type);
      // A few types are both, such as television films.
      if (id && found.get(id) !== "film") found.set(id, kind === "film" ? "film" : "tv");
    }
    return found;
  }

  /** Photos without a named author and licence are left out, because we couldn't credit them. */
  async function loadPhotos(files: string[]): Promise<Map<string, Photo>> {
    if (!files.length) return new Map();
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      prop: "imageinfo",
      iiprop: "extmetadata|url",
      iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl",
      titles: files.map((f) => `File:${f}`).join("|"),
    });
    const { query } = commonsSchema.parse(await request(`${COMMONS}?${params}`));
    const photos = new Map<string, Photo>();
    for (const { title, imageinfo } of query.pages) {
      const info = imageinfo?.[0];
      const detail = (name: string) => plainText(String(info?.extmetadata[name]?.value ?? ""));
      const [author, license, licenseUrl] = [detail("Artist").slice(0, 200), detail("LicenseShortName"), detail("LicenseUrl")];
      if (!info || !author || !license) continue;
      const file = title.replace(/^File:/, "");
      photos.set(file, {
        file,
        author,
        license,
        licenseUrl: /^https?:\/\//.test(licenseUrl) ? licenseUrl : null,
        source: info.descriptionurl,
      });
    }
    return photos;
  }

  return {
    /** Everything about these people, in the order asked for. Keep to 5 or so, or Wikidata gives up. */
    async fetchPeople(ids: string[]): Promise<{ people: ImportedPerson[]; missing: string[]; untitled: number }> {
      if (!ids.every((id) => /^Q\d+$/.test(id))) throw new Error("Wikidata ids look like Q873.");
      kinds ??= loadKinds().catch((error) => {
        kinds = undefined;
        throw error;
      });
      const kindOf = await kinds;
      // One after the other: Wikimedia limits how much one client may run at once.
      const details = await ask(peopleQuery(ids));
      const credits = await ask(creditsQuery(ids));
      const awards = await ask(awardsQuery(ids));
      const fileOf = (row: Row) => {
        const name = row.photo?.split("/Special:FilePath/")[1];
        return name && decodeURIComponent(name).replaceAll("_", " ");
      };
      const photos = await loadPhotos(details.flatMap((d) => fileOf(d) ?? []));

      let untitled = 0;
      const people = ids.flatMap((id): ImportedPerson[] => {
        const row = details.find((d) => idOf(d.person) === id);
        const name = row?.name ?? row?.nameAny;
        if (!row || !name) return [];
        const languages: string[][] = [];
        const films = credits.flatMap((c): ImportedPerson["films"] => {
          const filmId = idOf(c.film);
          if (idOf(c.person) !== id || !filmId) return [];
          const found = (c.types ?? "").split(" ").map((t) => kindOf.get(t));
          const kind = found.includes("film") ? "film" : found.includes("tv") ? "tv" : null;
          if (!kind) return [];
          const title = c.title ?? c.titleAny;
          if (!title) {
            untitled++;
            return [];
          }
          languages.push((c.languages ?? "").split(" ").filter(Boolean));
          return [
            {
              id: filmId,
              title,
              // Series usually have a start instead of a release date.
              year: yearOf(c.released) ?? (kind === "tv" ? yearOf(c.began) : null),
              fame: numberOf(c.fame) ?? 0,
              kind,
              tmdbId: numberOf(kind === "film" ? c.tmdbFilm : c.tmdbTv),
              role: c.role ?? c.roleAny ?? null,
            },
          ];
        });
        const filmIds = new Set(films.map((f) => f.id));
        return [
          {
            id,
            name,
            regions: regionsFrom(languages),
            born: dayOf(row.born),
            died: dayOf(row.died),
            tmdbId: numberOf(row.tmdb),
            imdbId: row.imdb ?? null,
            fame: numberOf(row.fame) ?? 0,
            photo: photos.get(fileOf(row) ?? "") ?? null,
            films,
            awards: awards.flatMap((a) => {
              const awardId = a.won?.split("/statement/")[1];
              const award = a.award ?? a.awardAny;
              const filmId = idOf(a.film);
              return idOf(a.person) === id && awardId && award
                ? [{ id: awardId, name: award, year: yearOf(a.when), filmId: filmId && filmIds.has(filmId) ? filmId : null }]
                : [];
            }),
          },
        ];
      });
      const got = new Set(people.map((p) => p.id));
      return { people, missing: ids.filter((id) => !got.has(id)), untitled };
    },

    /** The best-known actors with 10 or more films in a cinema's language. */
    async findActors(region: Region, top: number): Promise<string[]> {
      const cinema = Object.values(CINEMAS).find((c) => c.region === region);
      if (!cinema) throw new Error(`There is no language to search for under ${region}.`);
      return (await ask(topQuery(cinema.item, top))).flatMap((r) => idOf(r.person) ?? []);
    },
  };
}
