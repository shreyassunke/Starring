import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { Kysely, PGliteDialect, sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_BIO } from "@/lib/catalogue";
import { type Catalogue, type ImportedPerson, findByName, findByTmdbIds, findClipsOf, findFilm, findFilmChoices, findFilmsByTmdbIds, findPerson, clipTargets, saveCatalogue, saveClips, savePerson, searchFilms, searchPeople, tidyCatalogue } from "./catalogue";
import blockedClips from "../../data/blocked-clips.json";
import leftOutFilms from "../../data/left-out-films.json";
import type { Database, Db } from "./db";
import { withDetails } from "./film-page";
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
  bio: NO_BIO,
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
  const answer = (over: Partial<Record<keyof typeof replies | "adult", unknown>> = {}) => {
    const all = { ...replies, adult: { results: { bindings: [] } }, ...over };
    return vi.fn(async (url: string, init?: { body?: URLSearchParams }) => {
      const query = init?.body?.get("query") ?? "";
      if (url.includes("commons.wikimedia.org")) return Response.json(all.commons);
      if (url.includes("en.wikipedia.org")) return Response.json(all.wikipedia);
      if (query.includes("psv:P569")) return Response.json(all.bio);
      if (query.includes("wd:Q488111")) return Response.json(all.adult);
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
    expect(leo).toMatchObject({ name: "Leonardo DiCaprio", tmdbId: 6193, imdbId: "nm0000138" });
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
  it("writes a bio, with the source of every fact", async () => {
    vi.stubGlobal("fetch", answer());
    const [leo, mifune] = (await fetchBoth()).people;
    expect(leo?.bio).toEqual({
      ...NO_BIO,
      born: { value: "1974-11-11", source: "https://www.wikidata.org/wiki/Q38111#P569" },
      birthplace: { value: "Hollywood, United States", source: "https://www.wikidata.org/wiki/Q38111#P19" },
      summary: {
        value:
          "Leonardo Wilhelm DiCaprio is an American actor and film producer. Regarded as one of Hollywood’s defining leading men, his work spans character-driven cinema and major blockbusters across genres, exploring themes of ambition, corruption, and moral decline.",
        source: "https://en.wikipedia.org/wiki/Leonardo_DiCaprio",
      },
    });
    expect(mifune?.bio.died).toEqual({ value: "1997-12-24", source: "https://www.wikidata.org/wiki/Q37001#P570" });
    // The place also has a label in Chinese.
    expect(mifune?.bio.birthplace?.value).toMatch(/^Qingdao, /);
  });
  describe("choosing a bio's facts", () => {
    const bioFrom = async (facts: Record<string, string>[], extract = "") => {
      const bindings = facts.map((f) =>
        Object.fromEntries(Object.entries({ person: "http://www.wikidata.org/entity/Q38111", ...f }).map(([k, value]) => [k, { value }])),
      );
      const wikipedia = { query: { pages: [{ title: "A B", extract }] } };
      vi.stubGlobal("fetch", answer({ bio: { results: { bindings } }, wikipedia }));
      return (await fetchBoth()).people[0]!.bio;
    };
    const born = (value: string, precision: string) => ({ fact: "born", value: `${value}T00:00:00Z`, precision });
    const article = { fact: "article", value: "https://en.wikipedia.org/wiki/A_B" };

    it("never claims a day or month that Wikidata doesn't know", async () => {
      expect((await bioFrom([born("1950-01-01", "9")])).born?.value).toBe("1950");
      expect((await bioFrom([born("1950-06-01", "10")])).born?.value).toBe("1950-06");
      expect((await bioFrom([born("1950-01-01", "8")])).born).toBeNull();
      expect((await bioFrom([born("1950-01-01", "9"), born("1950-06-07", "11")])).born?.value).toBe("1950-06-07");
    });
    it("takes the newest height and weight, and refuses impossible ones", async () => {
      const weight = { fact: "weight", value: "70" };
      const bio = await bioFrom([
        { fact: "height", value: "1.83" },
        { ...weight, when: "2001-01-01T00:00:00Z" },
        { ...weight, value: "82", when: "2019-01-01T00:00:00Z" },
      ]);
      expect([bio.height?.value, bio.weight?.value]).toEqual([183, 82]);
      expect(bio.weight?.source).toBe("https://www.wikidata.org/wiki/Q38111#P2067");
      expect((await bioFrom([{ fact: "height", value: "183" }])).height).toBeNull();
    });
    it("doesn't cut a summary at an initial, or leave gaps where brackets were", async () => {
      const text = "Samuel L. Jackson Jr. ( ; né X (Y); born 1948) , is an actor. He works.\nAnother paragraph.";
      expect((await bioFrom([article], text)).summary?.value).toBe("Samuel L. Jackson Jr., is an actor. He works.");
      expect((await bioFrom([article], "")).summary).toBeNull();
    });
  });
  it("says who is listed as an adult-film performer", async () => {
    vi.stubGlobal("fetch", answer());
    expect((await fetchBoth()).adult).toEqual([]);
    vi.stubGlobal("fetch", answer({ adult: { results: { bindings: [{ person: { value: "http://www.wikidata.org/entity/Q37001" } }] } } }));
    expect((await fetchBoth()).adult).toEqual(["Q37001"]);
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
  it("gives back a bio, and hides the body of anyone who may be under 18", async () => {
    const source = "https://www.wikidata.org/wiki/Q1";
    const bio = (born: string | null) => ({
      ...NO_BIO,
      born: born ? { value: born, source } : null,
      birthplace: { value: "Kochi, India", source },
      height: { value: 180, source },
      weight: { value: 75, source },
    });
    await savePerson(db, person(1, "Grown Up", { bio: bio("1982-08-08") }));
    expect((await findPerson(db, "grown-up"))?.bio).toEqual(bio("1982-08-08"));
    const thisYear = new Date().getUTCFullYear();
    for (const [i, born] of [`${thisYear - 17}-01-01`, String(thisYear - 18), null].entries()) {
      await savePerson(db, person(10 + i, `Young ${i}`, { bio: bio(born) }));
      expect((await findPerson(db, `young-${i}`))?.bio).toEqual({ ...bio(born), height: null, weight: null });
    }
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
  it("saves nothing about someone it refuses", async () => {
    expect(await savePerson(db, person(1, "A", { films: [] }))).toEqual({ saved: false, reason: "no films found" });
    await savePerson(db, person(1, "A"));
    expect(await savePerson(db, person(1, "A", { films: [film(7)] }))).toEqual({ saved: false, reason: "would lose 4 of 4 credits" });
    expect(await findFilm(db, "Q97")).toBeNull();
  });
});

describe("loading the catalogue", () => {
  const TABLES = ["people", "films", "credits", "awards"];
  /** Every row of these tables. With `versions`, also Postgres's mark of when each was last written. */
  const contents = async (tables: string[], versions = false) => {
    const all: Record<string, unknown[]> = {};
    for (const name of tables) {
      const { rows } = await sql<{ row: string }>`select ${versions ? sql`t.xmin::text || ' ' ||` : sql``} t::text as row from ${sql.table(name)} t order by 1`.execute(db);
      all[name] = rows.map((r) => r.row);
    }
    return all;
  };
  const otherTables = async () => {
    const { rows } = await sql<{ name: string }>`select tablename as name from pg_tables where schemaname = 'public' order by 1`.execute(db);
    return rows.map((r) => r.name).filter((name) => !TABLES.includes(name));
  };
  const award = (id: string, over = {}) => ({ id, name: "Best Actor", year: 2003, filmId: "Q93", ...over });
  const films = Array.from({ length: 12 }, (_, i) => film(12 - i));
  const entry = (n: number, name: string, over: Partial<Catalogue["people"][number]> = {}): Catalogue["people"][number] => {
    const { id, regions, bio, tmdbId, imdbId, photo } = person(n, name);
    return { id, name, regions, bio, tmdbId, imdbId, photo, awards: [], fame: 100 - n, credits: [1, 2, 3, 4].map((k) => ({ filmId: `Q9${k + (n % 8)}`, role: k === 1 ? "Lead" : null })), ...over };
  };
  /** Ten people, two of them namesakes. */
  const catalogue = (): Catalogue => ({
    films,
    people: Array.from({ length: 10 }, (_, i) => entry(i + 1, i === 4 || i === 7 ? "Kim Min-jae" : `Actor ${"ABCDEFGHIJ"[i]}`, { awards: i % 3 ? [] : [award(`a${i}`)] })),
  });
  const checkedAt = new Date("2026-12-25T00:00:00Z");
  const none = { added: 0, changed: 0, removed: 0 };

  it("writes nothing the second time", async () => {
    const first = await saveCatalogue(db, catalogue(), { checkedAt });
    expect(first.changes).toEqual({ people: { ...none, added: 10 }, films: { ...none, added: 12 }, credits: { ...none, added: 40 }, awards: { ...none, added: 4 } });
    const before = await contents(TABLES, true);
    const second = await saveCatalogue(db, catalogue(), { checkedAt: new Date("2027-01-25T00:00:00Z") });
    expect(second).toEqual({ changes: { people: none, films: none, credits: none, awards: none }, setAside: [] });
    expect(await contents(TABLES, true)).toEqual(before);
  });

  it("writes only what differs, as it said it would", async () => {
    await saveCatalogue(db, catalogue(), { checkedAt });
    const next = catalogue();
    next.films = next.films.map((f) => (f.id === "Q95" ? { ...f, title: "Renamed" } : f));
    next.people[1]!.name = "Actor Bee";
    next.people[2]!.credits.pop();
    next.people[3]!.credits[1]!.role = "Villain";
    next.people[3]!.awards = [award("new", { filmId: null })];
    next.people.push(entry(11, "Actor K"));
    const later = new Date("2027-01-25T00:00:00Z");
    const before = await contents(TABLES, true);
    const expected = {
      people: { added: 1, changed: 3, removed: 0 },
      films: { ...none, changed: 1 },
      credits: { added: 4, changed: 1, removed: 1 },
      awards: { added: 1, changed: 0, removed: 1 },
    };
    expect((await saveCatalogue(db, next, { checkedAt: later, dryRun: true })).changes).toEqual(expected);
    expect(await contents(TABLES, true)).toEqual(before);
    expect((await saveCatalogue(db, next, { checkedAt: later })).changes).toEqual(expected);
    const after = await contents(TABLES, true);
    const same = Object.fromEntries(TABLES.map((name) => [name, after[name]!.filter((row) => before[name]!.includes(row)).length]));
    expect(same).toEqual({ people: 7, films: 11, credits: 38, awards: 3 });
    // Only those with something new were checked on the new day.
    expect((await findPerson(db, "actor-c"))?.checkedOn).toBe("2027-01-25");
    expect((await findPerson(db, "actor-a"))?.checkedOn).toBe("2026-12-25");
  });

  it("ends the same when it is stopped after any part and run again", async () => {
    let parts = 0;
    const options = { checkedAt, partSize: 12 };
    await saveCatalogue(db, catalogue(), { ...options, onPart: (_, of) => (parts = of) });
    expect(parts).toBeGreaterThan(5);
    const whole = await contents(TABLES);
    for (let stopAt = 1; stopAt <= parts; stopAt++) {
      await db.deleteFrom("people").execute();
      await db.deleteFrom("films").execute();
      const stopped = saveCatalogue(db, catalogue(), {
        ...options,
        onPart: (done) => {
          if (done === stopAt) throw new Error("stopped");
        },
      });
      await expect(stopped).rejects.toThrow("stopped");
      await saveCatalogue(db, catalogue(), options);
      expect(await contents(TABLES)).toEqual(whole);
    }
  });

  it("saves a part whole or not at all, and tries again as often as it is told", async () => {
    const bad = catalogue();
    // Its film isn't there, which Postgres notices only at the very end of the part.
    bad.people[9]!.awards = [award("bad", { filmId: "Q1" })];
    const before = await contents(TABLES);
    await expect(saveCatalogue(db, bad, { attempts: 3, retryDelay: 0 })).rejects.toThrow("foreign key");
    expect(await contents(TABLES)).toEqual(before);

    let failures = 0;
    const flaky = new Proxy(db, {
      get(target, name) {
        if (name === "transaction" && failures < 4) {
          failures++;
          throw new Error("connection lost");
        }
        const value: unknown = Reflect.get(target, name, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect((await saveCatalogue(flaky, catalogue(), { attempts: 5, retryDelay: 0 })).changes.people.added).toBe(10);
  });

  it("gives the better known the plain address, and never changes one", async () => {
    await saveCatalogue(db, catalogue(), { checkedAt, partSize: 9 });
    expect((await findPerson(db, "kim-min-jae"))?.id).toBe("Q5");
    expect((await findPerson(db, "kim-min-jae-2"))?.id).toBe("Q8");
    const swapped = catalogue();
    swapped.people.reverse();
    swapped.people.unshift(entry(20, "Kim Min-jae"), entry(21, "Kim Min-jae 2"));
    swapped.people.find((p) => p.id === "Q5")!.name = "Someone Else";
    await saveCatalogue(db, swapped, { checkedAt });
    const slugs = await db.selectFrom("people").select(["id", "slug"]).where("id", "in", ["Q5", "Q8", "Q20", "Q21"]).orderBy("id").execute();
    expect(slugs).toEqual([
      { id: "Q20", slug: "kim-min-jae-3" },
      { id: "Q21", slug: "kim-min-jae-2-2" },
      { id: "Q5", slug: "kim-min-jae" },
      { id: "Q8", slug: "kim-min-jae-2" },
    ]);
  });

  it("sets aside someone who would lose over half their credits, and saves the rest", async () => {
    await saveCatalogue(db, catalogue(), { checkedAt });
    const next = catalogue();
    next.people[0] = { ...next.people[0]!, name: "Wiped", credits: next.people[0]!.credits.slice(0, 1), awards: [] };
    next.people[1]!.name = "Actor Bee";
    const { changes, setAside } = await saveCatalogue(db, next, { checkedAt });
    expect(setAside).toEqual([{ id: "Q1", name: "Wiped", reason: "would lose 3 of 4 credits" }]);
    expect(changes.people).toEqual({ ...none, changed: 1 });
    expect(await findPerson(db, "actor-a")).toMatchObject({ name: "Actor A", awards: [{ id: "a0" }] });
    expect((await findPerson(db, "actor-a"))?.films).toHaveLength(4);
  });

  it("leaves clips, accounts and everything people saved exactly as they were", async () => {
    await saveCatalogue(db, catalogue(), { checkedAt });
    const clip = { youtubeId: "aaaaaaaaaaa", film: "Film 1", year: 2001, format: "horizontal" as const };
    await saveClips(db, [{ slug: "actor-a", clips: [clip] }]);
    await sql`insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('u', 'Una', 'una@example.com', true, now(), now())`.execute(db);
    await db.insertInto("actors").values({ user_id: "u", id: "mine-x", name: "Mine", regions: ["Tamil"], hue: 1, tagline: "", tmdb_id: null, portrait_path: null, hidden: false, person_slug: "actor-a" }).execute();
    await db.insertInto("logs").values({ user_id: "u", scene_id: "s", seen_at: new Date(), rating: 5, note: "Again" }).execute();
    await db.insertInto("marks").values({ user_id: "u", kind: "follow", target_id: "actor-a", at: new Date() }).execute();
    await db.insertInto("lookups").values({ source: "Wikidata", name: "Mine", outcome: "found", detail: "Q1" }).execute();
    const others = await otherTables();
    expect(others).toEqual(expect.arrayContaining(["user", "session", "account", "actors", "scenes", "logs", "marks", "photos", "files", "lookups"]));
    const clipsOf = () => db.selectFrom("people").select(["id", "clips", "clips_at"]).where("id", "=", "Q1").execute();
    const before = { others: await contents(others, true), clips: await clipsOf() };

    // Everyone changes, the one with clips included.
    const next = catalogue();
    for (const p of next.people) p.fame++;
    expect((await saveCatalogue(db, next, { checkedAt })).changes.people.changed).toBe(10);
    // Someone who has left the lists stays.
    await saveCatalogue(db, { films: [], people: [] });
    await tidyCatalogue(db);
    expect({ others: await contents(others, true), clips: await clipsOf() }).toEqual(before);
    expect(before.clips[0]!.clips).toEqual([clip]);
    expect(await db.selectFrom("people").select("id").execute()).toHaveLength(10);
    await sql`delete from "user"`.execute(db);
    await db.deleteFrom("lookups").execute();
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
  it("leaves the seed out of the whole list, which the page starts with, but finds it however it is spelled", async () => {
    await savePerson(db, person(2050534, "Mohanlal"));
    expect(await names({})).toEqual([]);
    expect(await names({ query: "mohanlaal" })).toEqual(["Mohanlal"]);
    expect(await names({ query: "mohanlal" })).toEqual(["Mohanlal"]);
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
  }, 20_000);
  it("pages from names, through names spelled like the text, to people in films of that title", async () => {
    const other = [film(1)];
    const expected: string[] = [];
    // Enough of each that pages end in the middle of one and run into the next. Later groups are better known.
    for (const [group, name] of ["Mammootty", "Mamooty", "Someone"].entries()) {
      for (let n = 1; n <= 30; n++) {
        const id = group * 100 + n;
        const films = name === "Someone" ? [film(8, { title: "Being Mammootty" }), film(9, { title: "Mammootty Again" })] : other;
        await savePerson(db, person(id, `${name} ${id}`, { fame: id, films }));
      }
      expected.push(...Array.from({ length: 30 }, (_, n) => `${name} ${group * 100 + 30 - n}`));
    }
    await savePerson(db, person(999, "Meryl Streep", { fame: 999 }));
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page = await searchPeople(db, { query: "mammootty", after });
      seen.push(...page.people.map((p) => p.name));
      after = page.after ?? undefined;
    } while (after);
    expect(seen).toEqual(expected);
  }, 20_000);
  it("leaves the database's own limit for near names as it was, for whoever uses the connection next", async () => {
    await savePerson(db, person(1, "Mammootty", { films: [film(1, { title: "Drishyam" })] }));
    expect(await names({ query: "mamooty" })).toEqual(["Mammootty"]);
    expect((await searchFilms(db, "drishiam")).map((f) => f.title)).toEqual(["Drishyam"]);
    const { rows } = await sql`show pg_trgm.word_similarity_threshold`.execute(db);
    expect(rows).toEqual([{ "pg_trgm.word_similarity_threshold": "0.6" }]);
  });
});

describe("finding someone by the name a person typed", () => {
  it("takes the closest name in a shared cinema, then the best known", async () => {
    await savePerson(db, person(1, "Kajal Aggarwal", { fame: 5 }));
    await savePerson(db, person(2, "Kajal Agarwal", { fame: 50, regions: ["Korean"] }));
    await savePerson(db, person(3, "Kajal Aggarwal", { fame: 40 }));
    await savePerson(db, person(4, "Kajol", { fame: 90 }));
    expect(await findByName(db, { name: "Kajal Agrawal", regions: ["Malayalam", "Hindi"] })).toBe("kajal-aggarwal-2");
    expect(await findByName(db, { name: "Kajal Agrawal", regions: ["Tamil"] })).toBeNull();
    expect(await findByName(db, { name: "Meryl Streep", regions: ["Malayalam"] })).toBeNull();
  });
});

describe("searching films", () => {
  const titles = async (query: string) => (await searchFilms(db, query)).map((f) => f.title);

  it("puts the very title first, then those that start with the text or contain it", async () => {
    const named = ["Another Drishyam", "Drishyam 2", "Drishyam", "Parasite"].map((title, n) => film(n, { title, fame: 90 - n }));
    await savePerson(db, person(1, "A", { films: named }));
    expect(await titles("drishyam")).toEqual(["Drishyam", "Drishyam 2", "Another Drishyam"]);
    expect(await titles("para site")).toEqual(["Parasite"]);
    for (const query of ["%", "_", "\\"]) expect(await titles(query)).toEqual([]);
  });
  it("falls back on titles spelled like the text, only when none contain it", async () => {
    const named = ["Drishyam", "Drishti", "Parasite"].map((title, n) => film(n, { title }));
    await savePerson(db, person(1, "A", { films: named }));
    expect(await titles("drishiam")).toContain("Drishyam");
    expect(await titles("drishyam")).toEqual(["Drishyam"]);
    expect(await titles("paris")).toEqual([]);
  });
  it("offers the best known when nothing is typed, a page of them at most", async () => {
    await savePerson(db, person(1, "A", { films: Array.from({ length: 40 }, (_, n) => film(n)) }));
    const found = await titles(" ");
    expect(found).toHaveLength(24);
    expect(found.slice(0, 2)).toEqual(["Film 39", "Film 38"]);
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
    // Links for the names TMDB lists, with nobody listed twice and nobody we know left out.
    await savePerson(db, person(3, "C", { fame: 3, tmdbId: 33, films: [film(3)] }));
    const billed = [{ tmdbId: 11, name: "Stranger", role: "Cop", portraitPath: null }, { tmdbId: 33, name: "See", role: "Thief", portraitPath: "/c.jpg" }, { tmdbId: 44, name: "a", role: "Judge", portraitPath: "/a.jpg" }];
    const cast = withDetails((await findFilm(db, "Q93"))!.cast, billed, await findByTmdbIds(db, [11, 33]));
    expect(cast).toEqual([
      { slug: "c", name: "C", role: "Thief", portraitPath: "/c.jpg" },
      // The catalogue has no TMDB id for this one, only the name.
      { slug: "a", name: "A", role: "Judge", portraitPath: "/a.jpg" },
      { slug: "b", name: "B", role: "Villain", portraitPath: null },
      { slug: null, name: "Stranger", role: "Cop", portraitPath: null },
    ]);
    expect((await findFilmChoices(db, "a")).map((f) => f.title)).toEqual(["Film 4", "Film 3", "Film 2", "Film 1"]);
  });

  it("finds films by TMDB's ids", async () => {
    await savePerson(db, person(1, "A", { films: [film(1, { tmdbId: 501 }), film(2, { tmdbId: 502 }), film(3)] }));
    expect(await findFilmsByTmdbIds(db, [])).toEqual([]);
    expect(await findFilmsByTmdbIds(db, [502, 999])).toEqual([{ id: "Q92", title: "Film 2", year: 2002, kind: "film", tmdbId: 502 }]);
  });
  it("never links anyone to a film that was ruled out, though it is still in the catalogue", async () => {
    const [ruledOut = ""] = Object.keys(leftOutFilms);
    await savePerson(db, person(1, "Actor A", { films: [film(1, { id: ruledOut, tmdbId: 501 }), film(2, { tmdbId: 502 })] }));
    expect((await findFilmsByTmdbIds(db, [501, 502])).map((f) => f.id)).toEqual(["Q92"]);
  });
});

describe("looking for everyone's clips", () => {
  const clip = (youtubeId: string) => ({ youtubeId, film: "Film 1", year: 2001, format: "horizontal" as const });
  const saved = async () => Object.fromEntries((await db.selectFrom("people").select(["slug", "clips"]).execute()).map((p) => [p.slug, p.clips.map((c) => c.youtubeId)]));

  it("reads everyone once, with their films best known first and the clips they have", async () => {
    for (const n of [1, 2, 3]) await savePerson(db, person(n, `Actor ${"ABC"[n - 1]}`));
    await saveClips(db, [{ slug: "actor-b", clips: [clip("aaaaaaaaaaa")] }]);
    const targets = [];
    for await (const target of clipTargets(db, 2)) targets.push(target);
    expect(targets.map((t) => [t.slug, t.clips.length])).toEqual([["actor-a", 0], ["actor-b", 1], ["actor-c", 0]]);
    for (const target of targets) expect(target.films.map((f) => f.id)).toEqual((await findPerson(db, target.slug))!.films.map((f) => f.id));
  });

  it("saves many at once, but not over clips that changed since they were read", async () => {
    for (const n of [1, 2]) await savePerson(db, person(n, `Actor ${"AB"[n - 1]}`));
    await saveClips(db, [{ slug: "actor-b", clips: [clip("aaaaaaaaaaa")] }]);
    const people = ["actor-a", "actor-b"].map((slug) => ({ slug, clips: [clip("bbbbbbbbbbb")], before: [] }));
    expect(await saveClips(db, people)).toBe(1);
    expect(await saved()).toEqual({ "actor-a": ["bbbbbbbbbbb"], "actor-b": ["aaaaaaaaaaa"] });
    expect(await saveClips(db, [])).toBe(0);
  });
});

describe("the clips of the actors someone follows", () => {
  it("come with who each actor is, without strangers or clips ruled out for everyone", async () => {
    const clip = { youtubeId: "aaaaaaaaaaa", film: "Film 1", year: 2001, format: "horizontal" as const };
    const blocked = Object.keys(blockedClips)[0]!;
    await savePerson(db, person(1, "Ann Example"));
    await savePerson(db, person(2, "Bob Example"));
    await saveClips(db, [{ slug: "ann-example", clips: [clip, { ...clip, youtubeId: blocked }] }]);
    expect(await findClipsOf(db, ["ann-example", "nobody"])).toEqual([
      { slug: "ann-example", name: "Ann Example", regions: ["Malayalam"], tmdbId: null, portraitPath: null, clips: [clip] },
    ]);
    expect(await findClipsOf(db, [])).toEqual([]);
  });
});
