import { z } from "zod";
import { type Bio, type Fact, type Photo, type Picture, nameGap } from "@/lib/catalogue";
import type { Region } from "@/lib/schema";
import type { ImportedPerson } from "./catalogue";

/** The only file that knows how Wikidata, Wikimedia Commons and Wikipedia answer. */

const SPARQL = "https://query-next.wikidata.org/sparql";
const COMMONS = "https://commons.wikimedia.org/w/api.php";
const WIKIPEDIA = "https://en.wikipedia.org/w/api.php";
const SEARCH = "https://www.wikidata.org/w/api.php";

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

/** Actor, and film, television, voice and stage actor. */
const ACTOR_JOBS = ["Q33999", "Q10800557", "Q10798782", "Q2405480", "Q2259451"];

/** Announced but unfinished films. Wikidata doesn't count these as a kind of film. */
const FILM_PROJECT = "Q18011172";

const cell = z.object({ value: z.string() }).optional();
const replySchema = z.object({ results: z.object({ bindings: z.array(z.record(z.string(), cell)) }) });
type Row = Record<string, string | undefined>;

const metadataSchema = z.record(z.string(), z.object({ value: z.union([z.string(), z.number()]) })).default({});
const commonsSchema = z.object({
  query: z.object({
    pages: z.array(
      z.object({
        title: z.string(),
        imageinfo: z
          .array(
            z.object({
              descriptionurl: z.string(),
              extmetadata: metadataSchema,
            }),
          )
          .optional(),
      }),
    ),
  }),
});

/** `query` is missing when nothing matches. */
const depictedSchema = z.object({
  error: z.never().optional(),
  query: z
    .object({
      pages: z.array(
        z.object({
          index: z.number(),
          title: z.string(),
          imageinfo: z
            .array(z.object({ descriptionurl: z.string(), thumburl: z.string(), thumbwidth: z.number(), thumbheight: z.number(), extmetadata: metadataSchema }))
            .optional(),
        }),
      ),
    })
    .default({ pages: [] }),
});

const wikipediaSchema = z.object({
  query: z.object({ pages: z.array(z.object({ title: z.string(), extract: z.string().optional() })) }),
});

/** `query` is missing when nothing matches. */
const nameSearchSchema = z.object({
  query: z
    .object({
      pages: z.array(
        z.object({
          title: z.string().regex(/^Q\d+$/),
          index: z.number(),
          entityterms: z.object({ label: z.array(z.string()).default([]), alias: z.array(z.string()).default([]) }).default({ label: [], alias: [] }),
        }),
      ),
    })
    .optional(),
  batchcomplete: z.boolean().optional(),
});

const idOf = (url: string | undefined) => url?.match(/\/entity\/(Q\d+)$/)?.[1];
const yearOf = (date: string | undefined) => (/^\d{4}-/.test(date ?? "") ? Number(date!.slice(0, 4)) : null);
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
  (SAMPLE(?image) AS ?photo) (SAMPLE(?tmdbId) AS ?tmdb)
  (SAMPLE(?imdbId) AS ?imdb) (SAMPLE(?links) AS ?fame)
WHERE {
  VALUES ?person { ${values(ids)} }
  ?person wdt:P31 wd:Q5 ; wikibase:sitelinks ?links . ${label("?person", "name")}
  OPTIONAL { ?person wdt:P18 ?image }
  OPTIONAL { ?person wdt:P4985 ?tmdbId } OPTIONAL { ?person wdt:P345 ?imdbId }
} GROUP BY ?person`;

const dateFact = (people: string, property: string, fact: string) => `{
  ${people} ?person p:${property} ?s . ?s a wikibase:BestRank ; psv:${property} ?v .
  ?v wikibase:timeValue ?value ; wikibase:timePrecision ?precision . BIND("${fact}" AS ?fact) }`;
/** `psn` gives metres and kilograms, whatever unit the fact was written in. */
const sizeFact = (people: string, property: string, fact: string) => `{
  ${people} ?person p:${property} ?s . ?s a wikibase:BestRank ; psn:${property} ?v . ?v wikibase:quantityAmount ?value .
  BIND("${fact}" AS ?fact) OPTIONAL { ?s pq:P585 ?when } }`;

/**
 * One row per fact. Every part names the people itself: Wikidata works out each part before joining them, so
 * a part that doesn't is worked out for everyone it knows, which takes seconds. The same goes for the country.
 */
const bioQuery = (ids: string[]) => {
  const people = `VALUES ?person { ${values(ids)} }`;
  return `SELECT ?person ?fact ?value (LANG(?value) AS ?language) ?precision ?when ?country WHERE {
  ${dateFact(people, "P569", "born")} UNION ${dateFact(people, "P570", "died")}
  UNION ${sizeFact(people, "P2048", "height")} UNION ${sizeFact(people, "P2067", "weight")}
  UNION { ${people} ?person wdt:P19 ?place . BIND("birthplace" AS ?fact) ?place rdfs:label ?value FILTER(LANG(?value) IN ("en", "mul"))
    OPTIONAL { ${people} ?person wdt:P19 ?place . ?place wdt:P17 ?land . ?land rdfs:label ?country FILTER(LANG(?country) = "en") } }
  UNION { ${people} ?value schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> . BIND("article" AS ?fact) }
}`;
};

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
  FILTER EXISTS { VALUES ?job { ${values(ACTOR_JOBS)} } ?person wdt:P106 ?job }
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

const SUMMARY_LENGTH = 300;

/**
 * The first sentence or two of a Wikipedia article, without what is in brackets: pronunciations,
 * and dates that the bio gives already.
 */
function summaryFrom(extract: string): string | null {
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
  const main = [...counts].filter(([, n]) => n >= 10 || n >= known / 4).sort((a, b) => b[1] - a[1]);
  return main.length ? main.map(([region]) => region) : ["Other"];
}

/** Wikidata counts 9 for a year, 10 for a month and 11 for a day. Anything vaguer is no use. */
const DATE_LENGTH: Record<string, number> = { "9": 4, "10": 7, "11": 10 };
const POSSIBLE = { height: [50, 260], weight: [20, 400] } as const;

/** What the rows of `bioQuery` say about one person. */
function bioFrom(id: string, rows: Row[], summary: string | null): Bio {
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
  const place = about("birthplace").toSorted((a, b) => Number(b.language === "en") - Number(a.language === "en"))[0];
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

/** The title in a Wikipedia address. */
const titleOf = (address: string) => decodeURIComponent(address.split("/wiki/")[1] ?? "").replaceAll("_", " ");

/** Wikimedia refused or failed. `wait` is how long it asked for, in milliseconds. */
class Unavailable extends Error {
  constructor(message: string, readonly wait?: number) {
    super(message);
  }
}

/** Who made a photo and its licence, or null when either is missing: then we couldn't credit it. */
function creditOf(extmetadata: z.infer<typeof metadataSchema>): Pick<Photo, "author" | "license" | "licenseUrl"> | null {
  const detail = (name: string) => plainText(String(extmetadata[name]?.value ?? ""));
  const [author, license, licenseUrl] = [detail("Artist").slice(0, 200), detail("LicenseShortName"), detail("LicenseUrl")];
  return author && license ? { author, license, licenseUrl: /^https?:\/\//.test(licenseUrl) ? licenseUrl : null } : null;
}

const WEEK = 60 * 60 * 24 * 7;
const MOST_PHOTOS = 30;

/** Photos on Commons that are marked as showing someone, for their profile. Asks once, and never throws. */
export async function findPhotosOf(personId: string): Promise<Picture[]> {
  const contact = process.env.WIKIMEDIA_CONTACT?.trim();
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrsearch: `haswbstatement:P180=${personId} filemime:image/jpeg filew:>499`,
    gsrnamespace: "6",
    gsrlimit: String(MOST_PHOTOS),
    prop: "imageinfo",
    iiprop: "extmetadata|url",
    iiurlwidth: "500",
    iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl",
  });
  try {
    const res = await fetch(`${COMMONS}?${params}`, {
      headers: { "User-Agent": agentFor(contact), Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      next: { revalidate: WEEK },
    });
    if (!res.ok) throw new Error(`Commons answered ${res.status}`);
    const { query } = depictedSchema.parse(await res.json());
    return query.pages
      .toSorted((a, b) => a.index - b.index)
      .flatMap(({ title, imageinfo }): Picture[] => {
        const info = imageinfo?.[0];
        const credit = info && creditOf(info.extmetadata);
        if (!credit) return [];
        const file = encodeURIComponent(title.replace(/^File:/, ""));
        return [
          {
            src: info.thumburl,
            large: `https://commons.wikimedia.org/wiki/Special:FilePath/${file}?width=1280`,
            width: info.thumbwidth,
            height: info.thumbheight,
            source: info.descriptionurl,
            credit,
          },
        ];
      });
  } catch (error) {
    console.error("Commons photos are missing:", error instanceof Error ? error.message : "unknown error");
    return [];
  }
}

const agentFor = (contact?: string) => `film-catalogue-import/1.0${contact ? ` (${contact})` : ""}`;

export type Wikidata = ReturnType<typeof createWikidata>;

/** `contact` is a public page or address, which Wikimedia asks automated clients to give. */
export function createWikidata({ contact, retryDelay = 5000 }: { contact?: string; retryDelay?: number } = {}) {
  const agent = agentFor(contact);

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
      const reply: unknown = await res.json();
      // Wikimedia reports some failures, such as a busy search, in a reply that otherwise looks fine.
      if (typeof reply === "object" && reply !== null && "error" in reply) throw new Unavailable(`${new URL(url).hostname} answered with an error`);
      return reply;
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
      const credit = info && creditOf(info.extmetadata);
      if (!credit) continue;
      const file = title.replace(/^File:/, "");
      photos.set(file, {
        file,
        ...credit,
        source: info.descriptionurl,
      });
    }
    return photos;
  }

  /** Short summaries, by the address of the Wikipedia article they are from. */
  async function loadSummaries(articles: string[]): Promise<Map<string, string | null>> {
    if (!articles.length) return new Map();
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      prop: "extracts",
      exintro: "1",
      explaintext: "1",
      exlimit: "20",
      titles: articles.map(titleOf).join("|"),
    });
    const { query } = wikipediaSchema.parse(await request(`${WIKIPEDIA}?${params}`));
    const extracts = new Map(query.pages.map((page) => [page.title, page.extract ?? ""]));
    return new Map(articles.map((article) => [article, summaryFrom(extracts.get(titleOf(article)) ?? "")]));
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
      const facts = await ask(bioQuery(ids));
      const summaries = await loadSummaries(facts.flatMap((f) => (f.fact === "article" && f.value ? [f.value] : [])));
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
        const own = facts.filter((f) => idOf(f.person) === id);
        const article = own.find((f) => f.fact === "article")?.value;
        return [
          {
            id,
            name,
            regions: regionsFrom(languages),
            tmdbId: numberOf(row.tmdb),
            imdbId: row.imdb ?? null,
            fame: numberOf(row.fame) ?? 0,
            photo: photos.get(fileOf(row) ?? "") ?? null,
            bio: bioFrom(id, own, summaries.get(article ?? "") ?? null),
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

    /** Actors called this, or nearly, by any name Wikidata has for them. The closest come first. */
    async findByName(name: string): Promise<{ id: string; gap: number }[]> {
      // "~" also finds words a letter or two away.
      const words = (name.normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((w) => (w.length > 3 ? `${w}~` : w));
      if (!words.length) return [];
      const params = new URLSearchParams({
        action: "query",
        format: "json",
        formatversion: "2",
        generator: "search",
        gsrsearch: `${words.join(" ")} haswbstatement:${ACTOR_JOBS.map((job) => `P106=${job}`).join("|")}`,
        gsrlimit: "10",
        prop: "entityterms",
        wbetterms: "label|alias",
        uselang: "en",
      });
      const { query, batchcomplete } = nameSearchSchema.parse(await request(`${SEARCH}?${params}`));
      if (!query && !batchcomplete) throw new Error("Wikidata's search didn't finish");
      return (query?.pages ?? [])
        .toSorted((a, b) => a.index - b.index)
        .flatMap(({ title, entityterms: { label: labels, alias } }) => {
          const gaps = [...labels, ...alias].flatMap((known) => nameGap(name, known) ?? []);
          return gaps.length ? [{ id: title, gap: Math.min(...gaps) }] : [];
        })
        .sort((a, b) => a.gap - b.gap);
    },

    /** The best-known actors with 10 or more films in a cinema's language. */
    async findActors(region: Region, top: number): Promise<string[]> {
      const cinema = Object.values(CINEMAS).find((c) => c.region === region);
      if (!cinema) throw new Error(`There is no language to search for under ${region}.`);
      return (await ask(topQuery(cinema.item, top))).flatMap((r) => idOf(r.person) ?? []);
    },
  };
}
