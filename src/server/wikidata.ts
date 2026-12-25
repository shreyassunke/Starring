import { z } from "zod";
import { type Photo, type Picture, nameGap } from "@/lib/catalogue";
import type { Region } from "@/lib/schema";
import type { ImportedPerson } from "./catalogue";
import {
  ACTOR_JOBS,
  CINEMAS,
  type CreditFacts,
  type Row,
  articleOf,
  creditOf,
  filmFrom,
  idOf,
  kindsFrom,
  metadataSchema,
  numberOf,
  personFrom,
  photoFileOf,
  summaryFrom,
} from "./wikidata-rules";

/** The only file that asks Wikidata, Wikimedia Commons and Wikipedia. What their answers mean is in `wikidata-rules.ts`. */

const SPARQL = "https://query-next.wikidata.org/sparql";
const COMMONS = "https://commons.wikimedia.org/w/api.php";
const WIKIPEDIA = "https://en.wikipedia.org/w/api.php";
const SEARCH = "https://www.wikidata.org/w/api.php";

const cell = z.object({ value: z.string() }).optional();
const replySchema = z.object({ results: z.object({ bindings: z.array(z.record(z.string(), cell)) }) });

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

const values = (ids: string[]) => ids.map((id) => `wd:${id}`).join(" ");
/** Many famous names and titles exist only under "mul", Wikidata's label for all languages. */
export const label = (item: string, into: string) => `
  OPTIONAL { ${item} rdfs:label ?${into}En FILTER(LANG(?${into}En) = "en") }
  OPTIONAL { ${item} rdfs:label ?${into}Mul FILTER(LANG(?${into}Mul) = "mul") }`;

/** Picks out people by their ids. The queries below take this, or `EVERY_ACTOR`. */
const only = (ids: string[]) => `VALUES ?person { ${values(ids)} }`;
export const EVERY_ACTOR = `{ SELECT DISTINCT ?person WHERE { VALUES ?job { ${values(ACTOR_JOBS)} } ?person wdt:P106 ?job } }`;

/** Where there are several answers, MIN always takes the same one, so that asking again changes nothing. */
export const kindsQuery = `SELECT DISTINCT ?type ?kind WHERE {
  { ?type wdt:P279* wd:Q11424 BIND("film" AS ?kind) } UNION { ?type wdt:P279* wd:Q5398426 BIND("tv" AS ?kind) }
}`;

export const peopleQuery = (who: string) => `SELECT ?person (MIN(?nameEn) AS ?name) (MIN(?nameMul) AS ?nameAny)
  (MIN(?image) AS ?photo) (MIN(?tmdbId) AS ?tmdb)
  (MIN(?imdbId) AS ?imdb) (MIN(?links) AS ?fame)
WHERE {
  ${who}
  ?person wdt:P31 wd:Q5 ; wikibase:sitelinks ?links . ${label("?person", "name")}
  OPTIONAL { ?person wdt:P18 ?image }
  OPTIONAL { ?person wdt:P4985 ?tmdbId } OPTIONAL { ?person wdt:P345 ?imdbId }
} GROUP BY ?person`;

const dateFact = (who: string, property: string, fact: string) => `{
  ${who} ?person p:${property} ?s . ?s a wikibase:BestRank ; psv:${property} ?v .
  ?v wikibase:timeValue ?value ; wikibase:timePrecision ?precision . BIND("${fact}" AS ?fact) }`;
/** `psn` gives metres and kilograms, whatever unit the fact was written in. */
const sizeFact = (who: string, property: string, fact: string) => `{
  ${who} ?person p:${property} ?s . ?s a wikibase:BestRank ; psn:${property} ?v . ?v wikibase:quantityAmount ?value .
  BIND("${fact}" AS ?fact) OPTIONAL { ?s pq:P585 ?when } }`;

/**
 * One row per fact. Every part names the people itself: Wikidata works out each part before joining them, so
 * a part that doesn't is worked out for everyone it knows, which takes seconds. The same goes for the country.
 */
export const bioQuery = (who: string) => `SELECT ?person ?fact ?value (LANG(?value) AS ?language) ?precision ?when ?country WHERE {
  ${dateFact(who, "P569", "born")} UNION ${dateFact(who, "P570", "died")}
  UNION ${sizeFact(who, "P2048", "height")} UNION ${sizeFact(who, "P2067", "weight")}
  UNION { ${who} ?person wdt:P19 ?place . BIND("birthplace" AS ?fact) ?place rdfs:label ?value FILTER(LANG(?value) IN ("en", "mul"))
    OPTIONAL { ${who} ?person wdt:P19 ?place . ?place wdt:P17 ?land . ?land rdfs:label ?country FILTER(LANG(?country) = "en") } }
  UNION { ${who} ?value schema:about ?person ; schema:isPartOf <https://en.wikipedia.org/> . BIND("article" AS ?fact) }
}`;

/** From any of someone's entries in a film's cast. MIN finds nothing in a group where one entry has a role and another hasn't. */
const roleFact = (who: string, role: string) => `${who} ?film p:P161 ?played . ?played ps:P161 ?person ; a wikibase:BestRank ; ${role}`;

const creditsQuery = (ids: string[]) => `SELECT ?person ?film (MIN(?titleEn) AS ?title) (MIN(?titleMul) AS ?titleAny)
  (MIN(?date) AS ?released) (MIN(?start) AS ?began) (GROUP_CONCAT(DISTINCT ?code; separator=" ") AS ?languages)
  (GROUP_CONCAT(DISTINCT STRAFTER(STR(?type), "entity/"); separator=" ") AS ?types) (MIN(?links) AS ?fame)
  (MIN(?movieId) AS ?tmdbFilm) (MIN(?seriesId) AS ?tmdbTv) (MIN(?roleEn) AS ?role) (MIN(?roleText) AS ?roleAny)
WHERE {
  ${only(ids)}
  ?credit ps:P161 ?person ; a wikibase:BestRank . ?film p:P161 ?credit ; wdt:P31 ?type ; wikibase:sitelinks ?links .
  ${label("?film", "title")}
  OPTIONAL { ?film wdt:P577 ?date } OPTIONAL { ?film wdt:P580 ?start } OPTIONAL { ?film wdt:P364/wdt:P424 ?code }
  OPTIONAL { ?film wdt:P4947 ?movieId } OPTIONAL { ?film wdt:P4983 ?seriesId }
  OPTIONAL { ${roleFact(only(ids), "pq:P453/rdfs:label ?roleEn")} FILTER(LANG(?roleEn) = "en") }
  OPTIONAL { ${roleFact(only(ids), "pq:P4633 ?roleText")} }
} GROUP BY ?person ?film`;

export const awardsQuery = (who: string) => `SELECT ?person ?won (MIN(?awardEn) AS ?award) (MIN(?awardMul) AS ?awardAny)
  (MIN(?date) AS ?when) (MIN(?work) AS ?film)
WHERE {
  ${who}
  ?person p:P166 ?won . ?won ps:P166 ?item ; a wikibase:BestRank . ${label("?item", "award")}
  OPTIONAL { ?won pq:P585 ?date } OPTIONAL { ?won pq:P1686 ?work }
} GROUP BY ?person ?won`;

const topQuery = (language: string, top: number) => `SELECT ?person (MIN(?links) AS ?fame) WHERE {
  ?film wdt:P364 wd:${language} ; wdt:P161 ?person .
  ?person wdt:P31 wd:Q5 ; wikibase:sitelinks ?links .
  FILTER EXISTS { VALUES ?job { ${values(ACTOR_JOBS)} } ?person wdt:P106 ?job }
} GROUP BY ?person HAVING(COUNT(DISTINCT ?film) >= 10) ORDER BY DESC(?fame) ?person LIMIT ${top}`;

/** The title in a Wikipedia address. */
const titleOf = (address: string) => decodeURIComponent(address.split("/wiki/")[1] ?? "").replaceAll("_", " ");

/** Wikimedia refused or failed. `wait` is how long it asked for, in milliseconds. */
class Unavailable extends Error {
  constructor(message: string, readonly wait?: number) {
    super(message);
  }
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

/** `contact` is a public page or address, which Wikimedia asks automated clients to give. `attempts` is how many failures in a row to accept. */
export function createWikidata({ contact, retryDelay = 5000, attempts = 3 }: { contact?: string; retryDelay?: number; attempts?: number } = {}) {
  const agent = agentFor(contact);

  async function open(url: string, { body, accept, timeout }: { body?: URLSearchParams; accept: string; timeout: number }): Promise<Response> {
    const res = await fetch(url, {
      method: body ? "POST" : "GET",
      body,
      headers: { "User-Agent": agent, Accept: accept },
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) {
      const wait = Number(res.headers.get("retry-after")) * 1000;
      throw new Unavailable(`${new URL(url).hostname} answered ${res.status}`, wait || undefined);
    }
    return res;
  }

  async function persist<T>(once: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await once();
      } catch (error) {
        if (attempt >= attempts) throw error;
        const asked = error instanceof Unavailable ? error.wait : undefined;
        await new Promise((r) => setTimeout(r, asked ?? retryDelay * attempt));
      }
    }
  }

  function request(url: string, body?: URLSearchParams): Promise<unknown> {
    return persist(async () => {
      const res = await open(url, { body, accept: "application/json", timeout: 70_000 });
      // A query that runs out of time is cut off part-way, which makes this throw.
      const reply: unknown = await res.json();
      // Wikimedia reports some failures, such as a busy search, in a reply that otherwise looks fine.
      if (typeof reply === "object" && reply !== null && "error" in reply) throw new Unavailable(`${new URL(url).hostname} answered with an error`);
      return reply;
    });
  }

  async function ask(query: string): Promise<Row[]> {
    const reply = replySchema.parse(await request(SPARQL, new URLSearchParams({ query, format: "json" })));
    return reply.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v?.value])));
  }

  let kinds: Promise<Map<string, "film" | "tv">> | undefined;
  /** Photos on Commons by file name, 50 at most. Those without a named author and licence are left out, because we couldn't credit them. */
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
    const { query } = commonsSchema.parse(await request(COMMONS, params));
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

  /** Short summaries, by the address of the Wikipedia article they are from, 20 at most. */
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
    const { query } = wikipediaSchema.parse(await request(WIKIPEDIA, params));
    const extracts = new Map(query.pages.map((page) => [page.title, page.extract ?? ""]));
    return new Map(articles.map((article) => [article, summaryFrom(extracts.get(titleOf(article)) ?? "")]));
  }

  return {
    loadPhotos,
    loadSummaries,

    /**
     * Hands a query's whole answer to `save`, as tab-separated text. It is counted by a query of its own first. `save` gets
     * that number, and throws when the answer isn't complete, which has it asked for again.
     */
    async loadTable<T>(query: string, save: (answer: ReadableStream<Uint8Array>, expected: number) => Promise<T>): Promise<T> {
      const [counted] = await ask(`SELECT (COUNT(*) AS ?rows) WHERE { { ${query} } }`);
      const expected = numberOf(counted?.rows);
      if (!expected) throw new Error("Wikidata counted no rows");
      return persist(async () => {
        const res = await open(SPARQL, { body: new URLSearchParams({ query }), accept: "text/tab-separated-values", timeout: 180_000 });
        if (!res.body) throw new Unavailable("Wikidata answered with nothing");
        return save(res.body, expected);
      });
    },

    /** Everything about these people, in the order asked for. Keep to 5 or so, or Wikidata gives up. */
    async fetchPeople(ids: string[]): Promise<{ people: ImportedPerson[]; missing: string[]; untitled: number }> {
      if (!ids.every((id) => /^Q\d+$/.test(id))) throw new Error("Wikidata ids look like Q873.");
      kinds ??= ask(kindsQuery).then(kindsFrom).catch((error) => {
        kinds = undefined;
        throw error;
      });
      const kindOf = await kinds;
      // One after the other: Wikimedia limits how much one client may run at once.
      const details = await ask(peopleQuery(only(ids)));
      const credits = await ask(creditsQuery(ids));
      const awards = await ask(awardsQuery(only(ids)));
      const facts = await ask(bioQuery(only(ids)));
      const summaries = await loadSummaries(facts.flatMap((f) => (f.fact === "article" && f.value ? [f.value] : [])));
      const photos = await loadPhotos(details.flatMap((d) => photoFileOf(d) ?? []));

      let untitled = 0;
      const people = ids.flatMap((id): ImportedPerson[] => {
        const about = (rows: Row[]) => rows.filter((r) => idOf(r.person) === id);
        const [row] = about(details);
        if (!row) return [];
        const own = about(facts);
        const person = personFrom({
          row,
          credits: about(credits).flatMap((c): CreditFacts[] => {
            const film = filmFrom(c, (c.types ?? "").split(" "), kindOf);
            if (film === "no title") untitled++;
            if (typeof film === "string") return [];
            return [{ film, languages: (c.languages ?? "").split(" ").filter(Boolean), role: c.role ?? c.roleAny ?? null }];
          }),
          awards: about(awards),
          facts: own,
          photo: photos.get(photoFileOf(row) ?? "") ?? null,
          summary: summaries.get(articleOf(own) ?? "") ?? null,
        });
        return person ? [person] : [];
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
