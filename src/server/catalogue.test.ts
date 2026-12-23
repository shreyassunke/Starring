import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { Kysely, PGliteDialect } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type ImportedPerson, findFilm, findFilmChoices, findPerson, importedSince, savePerson, searchPeople } from "./catalogue";
import type { Database, Db } from "./db";
import { migrate } from "./migrate";
import { createWikidata } from "./wikidata";
import replies from "./wikidata.fixture.json";

type Films = ImportedPerson["films"];
const film = (n: number, over: Partial<Films[number]> = {}): Films[number] => ({
  id: `Q9${n}`,
  title: `Film ${n}`,
  year: 2000 + n,
  fame: n,
  kind: "film",
  tmdbId: null,
  role: null,
  ...over,
});
const person = (n: number, name: string, over: Partial<ImportedPerson> = {}): ImportedPerson => ({
  id: `Q${n}`,
  name,
  regions: ["Malayalam"],
  born: "1982-08-08",
  died: null,
  tmdbId: null,
  imdbId: null,
  fame: 10,
  photo: null,
  films: [film(1), film(2), film(3), film(4)],
  awards: [],
  ...over,
});

let db: Db;
beforeAll(async () => {
  db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite: new PGlite({ extensions: { pg_trgm } }) }) });
  await migrate(db);
}, 60_000);
beforeEach(async () => {
  await db.deleteFrom("people").execute();
  await db.deleteFrom("films").execute();
});
afterAll(() => db.destroy());

describe("reading Wikidata", () => {
  /** Answers each question with the reply Wikidata gave to it. */
  const answer = (over: Partial<Record<keyof typeof replies, unknown>> = {}) => {
    const all = { ...replies, ...over };
    return vi.fn(async (url: string, init?: { body?: URLSearchParams }) => {
      const query = init?.body?.get("query") ?? "";
      if (url.includes("commons.wikimedia.org")) return Response.json(all.commons);
      if (query.includes("wdt:P279*")) return Response.json(all.kinds);
      if (query.includes("ps:P161")) return Response.json(all.credits);
      if (query.includes("ps:P166")) return Response.json(all.awards);
      return Response.json(all.people);
    });
  };
  const fetchBoth = () => createWikidata({ retryDelay: 0 }).fetchPeople(["Q38111", "Q37001"]);
  afterEach(() => vi.unstubAllGlobals());

  it("turns its replies into people, films and awards", async () => {
    vi.stubGlobal("fetch", answer());
    const { people, missing, untitled } = await fetchBoth();
    expect({ missing, untitled }).toEqual({ missing: [], untitled: 0 });
    const [leo, mifune] = people;
    expect(leo).toMatchObject({ name: "Leonardo DiCaprio", born: "1974-11-11", died: null, tmdbId: 6193, imdbId: "nm0000138" });
    expect(leo?.photo).toMatchObject({ author: "Raph_PH", license: "CC BY 4.0" });
    expect(leo?.regions).toEqual(["Hollywood"]);
    expect(mifune?.regions).toEqual(["Japanese"]);
    expect(leo?.films.map((f) => [f.title, f.year, f.kind]).sort()).toEqual([
      ["Growing Pains", 1985, "tv"],
      ["Heat 2", null, "film"],
      ["Inception", 2010, "film"],
      // These have a title only under "multiple languages".
      ["The Man in the Iron Mask", 1998, "film"],
      ["Titanic", 1997, "film"],
    ]);
    // An English title beats the original one.
    expect(mifune?.films.map((f) => f.title).sort()).toEqual(["Rashomon", "Seven Samurai"]);
    expect(leo?.awards).toMatchObject([{ name: "Academy Award for Best Actor", year: 2016, filmId: null }]);
  });
  it("leaves out and counts films with no usable title", async () => {
    const bindings = replies.credits.results.bindings.map((b) => ({ ...b, title: undefined, titleAny: undefined }));
    vi.stubGlobal("fetch", answer({ credits: { results: { bindings } } }));
    const { people, untitled } = await fetchBoth();
    expect(people.flatMap((p) => p.films)).toEqual([]);
    expect(untitled).toBe(7);
  });
  it("leaves out a photo with no named author or licence", async () => {
    const pages = replies.commons.query.pages.map((p) => ({
      ...p,
      imageinfo: p.imageinfo.map((i) => ({ ...i, extmetadata: {} })),
    }));
    vi.stubGlobal("fetch", answer({ commons: { query: { pages } } }));
    expect((await fetchBoth()).people.map((p) => p.photo)).toEqual([null, null]);
  });
  it("says who it couldn't find", async () => {
    vi.stubGlobal("fetch", answer());
    expect((await createWikidata().fetchPeople(["Q38111", "Q1"])).missing).toEqual(["Q1"]);
  });
  it("rejects a malformed reply and one that was cut off", async () => {
    vi.stubGlobal("fetch", answer({ credits: { results: {} } }));
    await expect(fetchBoth()).rejects.toThrow();
    const cutOff = JSON.stringify(replies.kinds).slice(0, -20);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(cutOff)));
    await expect(fetchBoth()).rejects.toThrow();
  });
  it("tries again when Wikidata is busy", async () => {
    const working = answer();
    let refusals = 2;
    vi.stubGlobal("fetch", (url: string, init?: { body?: URLSearchParams }) =>
      refusals-- > 0 ? Promise.resolve(new Response("", { status: 429 })) : working(url, init),
    );
    expect((await fetchBoth()).people).toHaveLength(2);
  });
});

describe("saving people", () => {
  it("gives back what was imported, best-known film first", async () => {
    const photo = { file: "A.jpg", author: "B", license: "CC0", licenseUrl: null, source: "https://commons.wikimedia.org/wiki/File:A.jpg" };
    const awards = [{ id: "a1", name: "National Film Award", year: 2018, filmId: "Q92" }];
    await savePerson(db, person(1, "Tovino Thomas", { photo, awards, films: [film(1), film(2, { role: "Shammi" })] }));
    expect(await findPerson(db, "tovino-thomas")).toMatchObject({
      id: "Q1",
      name: "Tovino Thomas",
      regions: ["Malayalam"],
      photo,
      films: [{ title: "Film 2", year: 2002, role: "Shammi" }, { title: "Film 1", role: null }],
      awards: [{ name: "National Film Award", year: 2018, film: { id: "Q92", title: "Film 2" } }],
    });
    expect(await findPerson(db, "nobody")).toBeNull();
  });
  it("changes nothing when repeated", async () => {
    const one = person(1, "Tovino Thomas", { awards: [{ id: "a1", name: "Award", year: null, filmId: null }] });
    await savePerson(db, one);
    const first = await findPerson(db, "tovino-thomas");
    expect(first?.films).toHaveLength(4);
    expect(await savePerson(db, one)).toEqual({ saved: true });
    expect(await findPerson(db, "tovino-thomas")).toEqual(first);
  });
  it("skips anyone who would lose more than half their credits", async () => {
    await savePerson(db, person(1, "A"));
    expect(await savePerson(db, person(1, "A", { films: [film(1)] }))).toMatchObject({ saved: false });
    expect(await savePerson(db, person(1, "A", { films: [] }))).toMatchObject({ saved: false });
    expect((await findPerson(db, "a"))?.films).toHaveLength(4);
    expect(await savePerson(db, person(1, "A", { films: [film(1), film(2)] }))).toEqual({ saved: true });
    expect((await findPerson(db, "a"))?.films).toHaveLength(2);
  });
  it("keeps a slug through a name change, and gives namesakes different ones", async () => {
    await savePerson(db, person(1, "Kim Min-jae"));
    await savePerson(db, person(2, "Kim Min-Jae"));
    await savePerson(db, person(1, "Kim Minjae"));
    expect((await findPerson(db, "kim-min-jae"))?.name).toBe("Kim Minjae");
    expect((await findPerson(db, "kim-min-jae-2"))?.id).toBe("Q2");
  });
  it("keeps the seed's addresses for the seed, and those ending in -x for people's own actors", async () => {
    await savePerson(db, person(1, "Mohanlal"));
    await savePerson(db, person(2050534, "Mohanlal Viswanathan"));
    await savePerson(db, person(2, "Malcolm X"));
    expect((await findPerson(db, "mohanlal"))?.id).toBe("Q2050534");
    expect((await findPerson(db, "mohanlal-2"))?.id).toBe("Q1");
    expect((await findPerson(db, "malcolm-x-2"))?.id).toBe("Q2");
  });
  it("knows who was imported recently", async () => {
    await savePerson(db, person(1, "A"));
    expect(await importedSince(db, ["Q1", "Q2"], new Date(Date.now() - 60_000))).toEqual(new Set(["Q1"]));
    expect(await importedSince(db, ["Q1"], new Date(Date.now() + 60_000))).toEqual(new Set());
  });
});

describe("searching people", () => {
  const names = async (search: Partial<Parameters<typeof searchPeople>[1]>) =>
    (await searchPeople(db, { query: "", ...search })).people.map((p) => p.name);

  it("forgives misspellings and accents", async () => {
    await savePerson(db, person(1, "Fahadh Faasil"));
    await savePerson(db, person(2, "Toshirō Mifune"));
    await savePerson(db, person(3, "Mammootty"));
    expect(await names({ query: "Fahad" })).toEqual(["Fahadh Faasil"]);
    expect(await names({ query: "mamooty" })).toEqual(["Mammootty"]);
    expect(await names({ query: "toshiro mifune" })).toEqual(["Toshirō Mifune"]);
    expect(await names({ query: "Meryl" })).toEqual([]);
  });
  it("puts names before films, and treats symbols as text", async () => {
    await savePerson(db, person(1, "In The Film", { fame: 90, films: [film(5, { title: "Meeting Dileep" })] }));
    await savePerson(db, person(2, "Dileep", { fame: 5 }));
    expect(await names({ query: "dileep" })).toEqual(["Dileep", "In The Film"]);
    for (const query of ["%", "_", "\\", "'"]) expect(await names({ query })).toEqual([]);
  });
  it("leaves out the seed, which the page already shows", async () => {
    await savePerson(db, person(2050534, "Mohanlal"));
    expect(await names({})).toEqual([]);
  });
  it("filters by cinema, and pages without repeating or skipping anyone", async () => {
    for (let n = 1; n <= 120; n++) {
      await savePerson(db, person(n, `Actor ${n}`, { fame: n % 7, films: [film(1)], regions: n <= 100 ? ["Malayalam", "Tamil"] : ["Korean"] }));
    }
    for (const query of ["", "actor"]) {
      const seen: string[] = [];
      let after: string | undefined;
      let pages = 0;
      do {
        const page = await searchPeople(db, { query, region: "Tamil", after });
        seen.push(...page.people.map((p) => p.slug));
        after = page.after ?? undefined;
        pages++;
      } while (after);
      expect(pages).toBe(3);
      expect(seen).toHaveLength(100);
      expect(new Set(seen).size).toBe(100);
    }
  });
});

describe("films", () => {
  it("lists the people we have in a film, and offers someone's films by fame", async () => {
    const awards = [{ id: "a1", name: "Best Actor", year: 2003, filmId: "Q93" }];
    await savePerson(db, person(1, "A", { fame: 1, awards }));
    await savePerson(db, person(2, "B", { fame: 2, films: [film(3, { role: "Villain" })] }));
    expect(await findFilm(db, "Q93")).toMatchObject({
      title: "Film 3",
      cast: [{ name: "B", role: "Villain" }, { name: "A", role: null }],
      awards: [{ name: "Best Actor", winner: "A" }],
    });
    expect(await findFilm(db, "Q1")).toBeNull();
    expect((await findFilmChoices(db, "a")).map((f) => f.title)).toEqual(["Film 4", "Film 3", "Film 2", "Film 1"]);
  });
});
