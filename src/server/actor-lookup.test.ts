import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { Kysely, PGliteDialect } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getPerson } from "@/app/api/actors/[slug]/route";
import { POST as lookUp } from "@/app/api/actors/lookup/route";
import { NO_BIO, personSchema } from "@/lib/catalogue";
import { LookupFailed, lookUpActor } from "./actor-lookup";
import { type ImportedPerson, findPerson, savePerson } from "./catalogue";
import type { Database, Db } from "./db";
import { migrate } from "./migrate";
import { createWikidata } from "./wikidata";

const kajal: ImportedPerson = {
  id: "Q224962",
  name: "Kajal Aggarwal",
  regions: ["Telugu", "Tamil"],
  bio: { ...NO_BIO, born: { value: "1985-06-19", source: "https://www.wikidata.org/wiki/Q224962#P569" } },
  tmdbId: null,
  imdbId: null,
  fame: 50,
  photo: null,
  films: [
    { id: "Q1", title: "Magadheera", year: 2009, fame: 30, kind: "film", tmdbId: null, role: "Indu" },
    { id: "Q2", title: "Thuppakki", year: 2012, fame: 20, kind: "film", tmdbId: null, role: null },
  ],
  awards: [],
};
const wanted = { name: "Kajal Agarwal", regions: ["Telugu" as const] };

let db: Db;
beforeAll(async () => {
  db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite: new PGlite({ extensions: { pg_trgm } }) }) });
  await migrate(db);
  (globalThis as { cinemaxDb?: Promise<Db> }).cinemaxDb = Promise.resolve(db);
}, 60_000);
beforeEach(async () => {
  for (const table of ["people", "films", "lookups"] as const) await db.deleteFrom(table).execute();
  vi.stubEnv("YOUTUBE_API_KEY", "");
  vi.stubEnv("TMDB_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
afterAll(() => db.destroy());

const knows = (...people: ImportedPerson[]) => ({
  findByName: vi.fn(async () => people.map(({ id }) => ({ id, gap: 0 }))),
  fetchPeople: vi.fn(async () => ({ people, missing: [], untitled: 0, adult: [] as string[] })),
});
const listed = (...people: ImportedPerson[]) => ({ ...knows(...people), fetchPeople: vi.fn(async () => ({ people, missing: [], untitled: 0, adult: [kajal.id] })) });
const log = () => db.selectFrom("lookups").select(["source", "name", "outcome", "detail"]).orderBy("id").execute();

describe("finding who an added actor is", () => {
  it("uses the catalogue first, without asking anyone", async () => {
    await savePerson(db, kajal);
    const wikidata = knows();
    expect((await lookUpActor(db, wanted, { wikidata })).person?.slug).toBe("kajal-aggarwal");
    expect(wikidata.findByName).not.toHaveBeenCalled();
  });
  it("imports someone new once, with their facts", async () => {
    const wikidata = knows(kajal);
    await lookUpActor(db, wanted, { wikidata });
    expect((await lookUpActor(db, wanted, { wikidata })).person?.slug).toBe("kajal-aggarwal");
    expect(wikidata.findByName).toHaveBeenCalledTimes(1);
    expect(await db.selectFrom("people").select("name").execute()).toEqual([{ name: "Kajal Aggarwal" }]);
    expect(await log()).toEqual([{ source: "Wikidata", name: "Kajal Agarwal", outcome: "found", detail: "Q224962" }]);
  });
  it("remembers someone found under another name, without importing them again", async () => {
    const wikidata = knows(kajal);
    const nickname = { name: "Kaju", regions: wanted.regions };
    await lookUpActor(db, nickname, { wikidata });
    expect((await lookUpActor(db, nickname, { wikidata })).person?.slug).toBe("kajal-aggarwal");
    expect(wikidata.findByName).toHaveBeenCalledTimes(1);
  });
  it("doesn't take a namesake from another cinema, and picks the better known of two", async () => {
    const korean = { ...kajal, id: "Q5", regions: ["Korean" as const], fame: 90 };
    const lesser = { ...kajal, id: "Q6", fame: 2 };
    await lookUpActor(db, wanted, { wikidata: knows(korean, lesser, kajal) });
    expect(await db.selectFrom("people").select("id").execute()).toEqual([{ id: "Q224962" }]);
  });
  it("gives someone listed as an adult-film performer only the films that are here already", async () => {
    const [here, elsewhere] = kajal.films;
    await savePerson(db, { ...kajal, id: "Q5", name: "Someone Else", films: [here!] });
    const awards = [here!, elsewhere!].map((f) => ({ id: `won-${f.id}`, name: `For ${f.title}`, year: 2013, filmId: f.id }));
    const { person } = await lookUpActor(db, wanted, { wikidata: listed({ ...kajal, awards }) });
    const saved = await findPerson(db, person!.slug);
    expect(saved?.films.map((f) => f.title)).toEqual(["Magadheera"]);
    expect(saved?.awards.map((a) => a.name).sort()).toEqual(["For Magadheera", "For Thuppakki"]);
    expect(await db.selectFrom("films").select("id").execute()).toEqual([{ id: "Q1" }]);
  });
  it("finds nobody when they are only in films that aren't here, and doesn't take a lesser namesake instead", async () => {
    const lesser = { ...kajal, id: "Q6", fame: 2 };
    expect((await lookUpActor(db, wanted, { wikidata: listed(lesser, kajal) })).person).toBeNull();
    expect(await db.selectFrom("films").select("id").execute()).toEqual([]);
    expect(await log()).toMatchObject([{ outcome: "none" }]);
  });
  it("says so when nobody is found, and doesn't ask again for an hour", async () => {
    const wikidata = knows();
    expect(await lookUpActor(db, wanted, { wikidata })).toEqual({ person: null, clips: [], clipsFailed: false });
    await lookUpActor(db, wanted, { wikidata });
    expect(wikidata.findByName).toHaveBeenCalledTimes(1);
    await lookUpActor(db, wanted, { wikidata, now: new Date(Date.now() + 2 * 60 * 60 * 1000) });
    expect(wikidata.findByName).toHaveBeenCalledTimes(2);
  });
  it("keeps a log of each failure, and tries again next time", async () => {
    const broken = { ...knows(kajal), findByName: vi.fn(async () => Promise.reject(new Error("Wikidata answered 503"))) };
    await expect(lookUpActor(db, wanted, { wikidata: broken })).rejects.toThrow(LookupFailed);
    expect(await log()).toEqual([{ source: "Wikidata", name: "Kajal Agarwal", outcome: "failed", detail: "Wikidata answered 503" }]);
    expect((await lookUpActor(db, wanted, { wikidata: knows(kajal) })).person).not.toBeNull();
  });
  it("stops asking after a day's worth", async () => {
    await db.insertInto("lookups").values(Array.from({ length: 300 }, () => ({ source: "Wikidata" as const, name: "x", outcome: "found" as const }))).execute();
    const wikidata = knows(kajal);
    await expect(lookUpActor(db, wanted, { wikidata })).rejects.toThrow(/tomorrow/);
    expect(wikidata.findByName).not.toHaveBeenCalled();
  });
  it("reads Wikidata's search, matching other spellings and other names", async () => {
    const page = (title: string, index: number, label: string, alias: string[] = []) => ({ title, index, entityterms: { label: [label], alias } });
    const pages = [page("Q2", 2, "Allu Arjun", ["Bunny"]), page("Q1", 1, "Ileana D'Cruz", ["Iliana"]), { title: "Q3", index: 3 }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ query: { pages } })));
    const { findByName } = createWikidata({ retryDelay: 0 });
    expect(await findByName("Illeana D’Cruz")).toEqual([{ id: "Q1", gap: 0 }]);
    expect(await findByName("bunny")).toEqual([{ id: "Q2", gap: 0 }]);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ batchcomplete: true })));
    expect(await findByName("Nobody Atall")).toEqual([]);
  });
  it("doesn't take a busy or unfinished search for an empty one", async () => {
    const ileana = { title: "Q1", index: 1, entityterms: { label: ["Ileana D'Cruz"] } };
    const replies = [{ error: { code: "cirrussearch-too-busy-error" } }, { query: { pages: [ileana] } }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(replies.shift())));
    const { findByName } = createWikidata({ retryDelay: 0 });
    expect(await findByName("Illeana D'Cruz")).toEqual([{ id: "Q1", gap: 0 }]);
    for (const reply of [{ error: { code: "busy" } }, {}]) {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(reply)));
      await expect(findByName("Illeana D'Cruz")).rejects.toThrow();
    }
  });
});

describe("finding clips for them", () => {
  const video = (id: string, title: string, over: object = {}, description = "") => ({
    id,
    snippet: { title, channelTitle: "A channel", description },
    contentDetails: { duration: "PT2M" },
    status: { privacyStatus: "public", embeddable: true, madeForKids: false },
    player: { embedWidth: "405", embedHeight: "720" },
    ...over,
  });
  const youtube = (videos: ReturnType<typeof video>[], handle = "@primevideoin") => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    const fetch = vi.fn(async (url: string) => {
      if (url.includes("/search?")) {
        return Response.json({ items: videos.map((v) => ({ id: { videoId: v.id }, snippet: { title: v.snippet.title, channelId: "c" } })) });
      }
      return Response.json(url.includes("/channels?") ? { items: [{ id: "c", snippet: { customUrl: handle } }] } : { items: videos });
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };
  const clips = async (now?: Date) => (await lookUpActor(db, wanted, { now })).clips;
  beforeEach(() => savePerson(db, kajal));

  it("keeps the best four of each film, films taking turns, and asks once a month", async () => {
    const fetch = youtube([
      ...["a", "b", "c", "d"].map((id) => video(id.repeat(11), "Magadheera 2009 | Kajal Aggarwal")),
      video("eeeeeeeeeee", "Magadheera 2009 | Kajal Aggarwal | Movie Scene"),
      video("fffffffffff", "Thuppakki 2012 | Kajal Agarwal"),
    ]);
    const magadheera = { film: "Magadheera", year: 2009, format: "vertical" };
    const found = [
      { youtubeId: "eeeeeeeeeee", ...magadheera },
      { youtubeId: "fffffffffff", film: "Thuppakki", year: 2012, format: "vertical" },
      ...["a", "b", "c"].map((id) => ({ youtubeId: id.repeat(11), ...magadheera })),
    ];
    expect(await clips()).toEqual(found);
    const asked = fetch.mock.calls.length;
    expect(await clips()).toEqual(found);
    expect(fetch).toHaveBeenCalledTimes(asked);
    await clips(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));
    expect(fetch.mock.calls.length).toBeGreaterThan(asked);
  });
  it.each([
    ["doesn't name the actor", video("aaaaaaaaaaa", "Magadheera 2009 | Ram Charan")],
    ["is only talk", video("aaaaaaaaaaa", "Kajal Aggarwal Talks About Magadheera 2009")],
    ["is a promo", video("aaaaaaaaaaa", "Magadheera | Coming Soon | Kajal Aggarwal")],
    ["is a cinema spot", video("aaaaaaaaaaa", "Magadheera | In Cinemas Now | Kajal Aggarwal")],
    ["is a featurette", video("aaaaaaaaaaa", "Magadheera | Kajal Aggarwal Featurette")],
    ["is a speech at an event", video("aaaaaaaaaaa", "Kajal Aggarwal Speech | Magadheera Vijayotsavam")],
    ["is a success meet", video("aaaaaaaaaaa", "Magadheera Success Meet | Kajal Aggarwal")],
    ["is a celebration", video("aaaaaaaaaaa", "Magadheera Blockbuster Celebrations | Kajal Aggarwal")],
    ["is a birthday greeting", video("aaaaaaaaaaa", "Kajal Aggarwal Birthday Special Video | Magadheera")],
    ["marks an anniversary", video("aaaaaaaaaaa", "5 Years of Magadheera | Kajal Aggarwal")],
    ["is a promotional video", video("aaaaaaaaaaa", "Magadheera Promotional Video | Kajal Aggarwal")],
    ["is a visit to a cinema", video("aaaaaaaaaaa", "Team Magadheera visits a theatre | Kajal Aggarwal")],
    ["is a part of the whole film", video("aaaaaaaaaaa", "Magadheera Telugu Movie Full HD Part 11/12 | Kajal Aggarwal")],
    ["is a press meet", video("aaaaaaaaaaa", "Magadheera Press Meet with Kajal Aggarwal")],
    ["is the cast at play", video("aaaaaaaaaaa", "Kajal Aggarwal & The Cast of Magadheera Get To Know")],
    ["is a festival visit", video("aaaaaaaaaaa", "Kajal Aggarwal brings Magadheera to the London Film Festival")],
    ["is a commentary", video("aaaaaaaaaaa", "Magadheera | Kajal Aggarwal Cast Commentary")],
    ["is an actor on their part", video("aaaaaaaaaaa", "Magadheera: Kajal Aggarwal on Her Character's Secrets")],
    ["is an actor on the work", video("aaaaaaaaaaa", "Kajal Aggarwal on Playing Two Roles | Magadheera")],
    ["is a quiz", video("aaaaaaaaaaa", "Magadheera - Film Quiz with Kajal Aggarwal")],
    ["is a reaction", video("aaaaaaaaaaa", "Magadheera Cast reacts to ICONIC Scenes | Kajal Aggarwal")],
    ["is a recommendation", video("aaaaaaaaaaa", "'Magadheera' Star Kajal Aggarwal Recommends a Favorite Film")],
    ["is a message", video("aaaaaaaaaaa", "Magadheera - Message from Kajal Aggarwal")],
    ["is a game", video("aaaaaaaaaaa", "Kajal Aggarwal & Ram Charan Play Who Said It | Magadheera")],
    ["is a meeting with fans", video("aaaaaaaaaaa", "Meet-n-Greet with Kajal Aggarwal | Magadheera")],
    ["is an advert", video("aaaaaaaaaaa", "MAGADHEERA. From director S. S. Rajamouli, starring Kajal Aggarwal.")],
    ["is a chat on the set", video("aaaaaaaaaaa", "Kajal Aggarwal & Ram Charan on Creativity on the set of 'Magadheera'")],
    ["is a game with the cast", video("aaaaaaaaaaa", "Tongue Twisters ft. Magadheera Cast | Kajal Aggarwal")],
    ["is about an episode", video("aaaaaaaaaaa", "Magadheera: Inside The Episode | Kajal Aggarwal")],
    ["is a lyric video", video("aaaaaaaaaaa", "Panchadara - Lyric Video | Magadheera | Kajal Aggarwal")],
    ["is an interview", video("aaaaaaaaaaa", "Kajal Aggarwal: Love or War? | Magadheera", {}, "Catch Kajal Aggarwal discuss her longest shoot.")],
    ["came out before the film did", video("aaaaaaaaaaa", "Meet Indu | Kajal Aggarwal | Magadheera", {}, "Magadheera, coming on 30th July.")],
    ["is cut from many films", video("aaaaaaaaaaa", "Best Of Kajal Aggarwal | Magadheera & More")],
    ["is a song", video("aaaaaaaaaaa", "Panchadara | Romantic Song | Magadheera | Kajal Aggarwal")],
    ["is a song's video", video("aaaaaaaaaaa", "Panchadara (Video) Magadheera | Kajal Aggarwal")],
    ["is a sketch with other channels", video("aaaaaaaaaaa", "Best Friends | @someone, Kajal Aggarwal | Magadheera")],
    ["a person ruled out", video("vjfefv4OFxo", "Magadheera Kajal Aggarwal")],
    ["is over before it starts", video("aaaaaaaaaaa", "Magadheera Kajal Aggarwal", { contentDetails: { duration: "PT12S" } })],
    ["plays in one country", video("aaaaaaaaaaa", "Magadheera Kajal Aggarwal", { contentDetails: { duration: "PT2M", regionRestriction: { allowed: ["IN"] } } })],
    ["is made for kids", video("aaaaaaaaaaa", "Magadheera Kajal Aggarwal", { status: { privacyStatus: "public", embeddable: true, madeForKids: true } })],
  ])("refuses a clip that %s", async (_, item) => {
    youtube([item]);
    expect(await clips()).toEqual([]);
  });
  it.each(["Shemaroo Filmi Gaane", "BFI"])("refuses a clip from %s, a channel of songs or interviews, whatever its title says", async (channelTitle) => {
    const item = video("aaaaaaaaaaa", "Panchadara | Magadheera 2009 | Kajal Aggarwal");
    youtube([{ ...item, snippet: { ...item.snippet, channelTitle } }]);
    expect(await clips()).toEqual([]);
  });
  it("accepts a clip whose description says who she plays in it", async () => {
    youtube([
      video("aaaaaaaaaaa", "The Chariot Race | Magadheera 2009", {}, "Indu (Kajal Aggarwal) is taken from the palace."),
      video("bbbbbbbbbbb", "The Bike Race | Magadheera 2009", {}, "Watch Magadheera, starring Ram Charan and Kajal Aggarwal."),
    ]);
    expect((await clips()).map((c) => c.youtubeId)).toEqual(["aaaaaaaaaaa"]);
  });
  it("refuses channels we don't trust", async () => {
    youtube([video("aaaaaaaaaaa", "Magadheera Kajal Aggarwal")], "@somebody");
    expect(await clips()).toEqual([]);
  });
  it("still gives the facts when YouTube fails, logs it, and looks again next time", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403 })));
    expect(await lookUpActor(db, wanted)).toMatchObject({ person: { slug: "kajal-aggarwal" }, clips: [], clipsFailed: true });
    expect(await log()).toMatchObject([{ source: "YouTube", outcome: "failed", detail: "YouTube Data API search answered 403" }]);
    youtube([video("aaaaaaaaaaa", "Magadheera | Kajal Aggarwal")]);
    expect(await clips()).toHaveLength(1);
  });
});

describe("the routes", () => {
  const ask = (body: unknown, site = "same-origin") =>
    lookUp(new Request("http://localhost/api/actors/lookup", { method: "POST", headers: { "sec-fetch-site": site }, body: JSON.stringify(body) }));

  it("refuses other websites, and nonsense", async () => {
    expect((await ask(wanted, "cross-site")).status).toBe(403);
    for (const body of [null, { name: "", regions: ["Telugu"] }, { name: "A", regions: ["Nowhere"] }, { name: "a".repeat(101), regions: ["Telugu"] }]) {
      expect((await ask(body)).status).toBe(400);
    }
  });
  it("explains a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ changed: true })));
    await db.insertInto("lookups").values(Array.from({ length: 300 }, () => ({ source: "Wikidata" as const, name: "x", outcome: "found" as const }))).execute();
    const answer = await ask(wanted);
    expect([answer.status, await answer.json()]).toEqual([502, { error: expect.stringContaining("tomorrow") }]);
  });
  it("gives someone's whole profile in the shape the page expects", async () => {
    await savePerson(db, kajal);
    const load = (slug: string) => getPerson(new Request("http://localhost"), { params: Promise.resolve({ slug }) });
    const person = personSchema.parse(await (await load("kajal-aggarwal")).json());
    expect(person).toMatchObject({ name: "Kajal Aggarwal", bio: { born: { value: "1985-06-19" } }, checkedOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
    expect(person.films.map((f) => f.title)).toEqual(["Magadheera", "Thuppakki"]);
    expect((await load("nobody")).status).toBe(404);
  });
});
