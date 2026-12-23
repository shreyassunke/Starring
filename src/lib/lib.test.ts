import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getClip } from "../app/api/clips/[sceneId]/route";
import { type Candidate, pickClip } from "./clip-search";
import credits from "../../data/portrait-credits.json";
import { buildFeed, createActor, initials, portraitUrl, regionsOf, searchActors, seed } from "./collection";
import { createLocalStore } from "./local-store";
import { cycleRating, loggedScenes, logbookText, logStats, setNote, toggleSeen } from "./logbook";
import { fitPhoto, photoProblem } from "./photo";
import { type Log, actorSchema, logSchema } from "./schema";
import { parseYouTubeUrl } from "./youtube";

describe("seed collection", () => {
  it("has 20 actors, 45 scenes, unique ids and no orphan scenes", () => {
    const actorIds = new Set(seed.actors.map((a) => a.id));
    expect(actorIds.size).toBe(20);
    expect(new Set(seed.scenes.map((s) => s.id)).size).toBe(45);
    expect(seed.scenes.filter((s) => !actorIds.has(s.actorId))).toEqual([]);
  });
});

describe("portraits", () => {
  it("has a photo file and a full credit for every seed actor", () => {
    expect(Object.keys(credits).sort()).toEqual(seed.actors.map((a) => a.id).sort());
    for (const actor of seed.actors) expect(existsSync(`public${actor.portraitPath}`)).toBe(true);
    for (const c of Object.values(credits)) {
      expect(c.author && c.license).toBeTruthy();
      expect(c.source).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
    }
  });
  it("serves local photos as they are and other paths from TMDB", () => {
    expect(portraitUrl({ portraitPath: "/portraits/a.webp" })).toBe("/portraits/a.webp");
    expect(portraitUrl({ portraitPath: "/a.jpg" })).toBe("https://image.tmdb.org/t/p/w500/a.jpg");
    expect(portraitUrl({ portraitPath: null })).toBeNull();
  });
});

describe("uploaded pictures", () => {
  const MB = 1024 * 1024;
  it("takes photos and GIFs, and refuses other files and oversized ones", () => {
    expect(photoProblem({ type: "image/jpeg", size: 20 * MB })).toBeNull();
    expect(photoProblem({ type: "image/gif", size: 4 * MB })).toBeNull();
    expect(photoProblem({ type: "image/gif", size: 4 * MB + 1 })).toMatch(/4 MB/);
    expect(photoProblem({ type: "image/svg+xml", size: 10 })).toMatch(/JPG/);
    expect(photoProblem({ type: "video/mp4", size: 10 })).toMatch(/GIF/);
  });
  it("shrinks to cover a portrait and never enlarges", () => {
    expect(fitPhoto(3000, 4000)).toEqual({ width: 720, height: 960 });
    expect(fitPhoto(4000, 3000)).toEqual({ width: 1280, height: 960 });
    expect(fitPhoto(300, 300)).toEqual({ width: 300, height: 300 });
  });
});

describe("feed", () => {
  it("contains every scene once and keeps a stable order", () => {
    const feed = buildFeed(seed, {});
    expect(new Set(feed).size).toBe(45);
    expect(buildFeed(seed, {})).toEqual(feed);
  });
  it("puts scenes that have a clip first", () => {
    const feed = buildFeed(seed, {});
    const firstWithout = feed.findIndex((s) => !s.youtubeId);
    expect(firstWithout).toBeGreaterThan(0);
    expect(feed.slice(firstWithout).filter((s) => s.youtubeId)).toEqual([]);
  });
  it("orders an actor's feed by year", () => {
    expect(buildFeed(seed, { actorId: "meryl-streep" }).map((s) => s.year)).toEqual([1982, 2006, 2008]);
  });
  it("filters by region", () => {
    expect(new Set(buildFeed(seed, { region: "Malayalam" }).map((s) => s.actorId))).toEqual(
      new Set(["mohanlal", "fahadh-faasil"]),
    );
  });
});

describe("actors", () => {
  it("searches names and film titles within a region", () => {
    expect(searchActors(seed, { query: "doubt" }).map((a) => a.id)).toEqual(["meryl-streep", "viola-davis"]);
    expect(searchActors(seed, { query: "doubt", region: "Hindi" })).toEqual([]);
    expect(searchActors(seed, { query: " MIFUNE " }).map((a) => a.id)).toEqual(["toshiro-mifune"]);
  });
  it("lists an actor under each of their cinemas", () => {
    const actor = createActor({ name: "A B", regions: ["Telugu", "Tamil"], tagline: "" }, []);
    const scene = { ...seed.scenes[0]!, id: "c1", actorId: actor.id };
    const own = { actors: [actor], scenes: [scene] };
    expect(regionsOf(own.actors)).toEqual(["Telugu", "Tamil"]);
    for (const region of ["Telugu", "Tamil"] as const) {
      expect(searchActors(own, { region, query: "" })).toEqual([actor]);
      expect(buildFeed(own, { region })).toEqual([scene]);
    }
    expect(buildFeed(own, { region: "Hindi" })).toEqual([]);
    expect(logStats(loggedScenes(own, { c1: { seen: true, at: 1 } })).regions).toEqual([
      { region: "Tamil", count: 1 },
      { region: "Telugu", count: 1 },
    ]);
  });
  it("reads actors saved with a single cinema, and refuses none at all", () => {
    const { regions, ...rest } = seed.actors[0]!;
    expect(actorSchema.parse({ ...rest, region: regions[0] })).toEqual({ ...rest, regions });
    expect(actorSchema.safeParse({ ...rest, regions: [] }).success).toBe(false);
    expect(actorSchema.safeParse({ ...rest, region: "Nowhere" }).success).toBe(false);
  });
  it("makes initials", () => {
    expect(["Daniel Day-Lewis", "Mohanlal", "Shah Rukh Khan"].map(initials)).toEqual(["DD", "M", "SK"]);
  });
  it("gives added actors unique, URL-safe slugs", () => {
    const make = (name: string, existing = seed.actors) =>
      createActor({ name, regions: ["Other"], tagline: "" }, existing);
    const first = make("Penélope Cruz");
    expect(first.id).toBe("penelope-cruz-x");
    expect(make("Penelope Cruz", [...seed.actors, first]).id).toBe("penelope-cruz-2-x");
    expect(make("三船").id).toBe("actor-x");
  });
});

describe("logbook", () => {
  const seen: Log = { s0: { seen: true, at: 1 } };
  it("logs, and un-logging removes the whole entry", () => {
    expect(toggleSeen({}, "s0", 1)).toEqual(seen);
    expect(toggleSeen(setNote(seen, "s0", "hi"), "s0", 2)).toEqual({});
  });
  it("only rates and annotates logged scenes", () => {
    expect(cycleRating({}, "s0")).toEqual({});
    expect(setNote({}, "s0", "hi")).toEqual({});
  });
  it("cycles the rating 1 to 5, then clears it", () => {
    const ratings: (number | undefined)[] = [];
    let log = seen;
    for (let i = 0; i < 6; i++) {
      log = cycleRating(log, "s0");
      ratings.push(log.s0?.rating);
    }
    expect(ratings).toEqual([1, 2, 3, 4, 5, undefined]);
  });
  it("lists newest first, skips unknown scenes and averages only rated ones", () => {
    const logged = loggedScenes(seed, {
      s0: { seen: true, at: 1, rating: 4 },
      s41: { seen: true, at: 3, rating: 5, note: " Wow " },
      s1: { seen: true, at: 2 },
      gone: { seen: true, at: 9, rating: 1 },
    });
    expect(logged.map((l) => l.scene.id)).toEqual(["s41", "s1", "s0"]);
    expect(logStats(logged)).toEqual({
      actors: 2,
      average: 4.5,
      regions: [
        { region: "Hollywood", count: 2 },
        { region: "Korean", count: 1 },
      ],
    });
    expect(logbookText(logged)).toContain('Song Kang-ho — "No plan" (Parasite, 2019) 5/5\n  Wow');
  });
  it("has no average without ratings", () => {
    expect(logStats(loggedScenes(seed, seen)).average).toBeNull();
  });
});

describe("YouTube links", () => {
  const id = "dQw4w9WgXcQ";
  it.each([
    [`https://www.youtube.com/watch?v=${id}`, null],
    [`https://youtu.be/${id}?t=90`, 90],
    [`https://m.youtube.com/watch?list=x&v=${id}&t=1m30s`, 90],
    [`https://www.youtube.com/shorts/${id}`, null],
    [`https://www.youtube.com/embed/${id}?start=12`, 12],
  ])("reads %s", (url, startSeconds) => {
    expect(parseYouTubeUrl(url)).toEqual({ youtubeId: id, startSeconds });
  });
  it.each([
    "",
    "not a url",
    `https://evil.com/watch?v=${id}`,
    `https://youtube.com.evil.com/watch?v=${id}`,
    "https://www.youtube.com/results?search_query=heat",
    "https://youtu.be/short",
    "javascript:alert(1)",
  ])("rejects %j", (url) => expect(parseYouTubeUrl(url)).toBeNull());
});

describe("clip lookup", () => {
  const zanjeer = { film: "Zanjeer", title: "The police station", youtubeId: null };
  const candidate = (over: Partial<Candidate>): Candidate => ({
    youtubeId: "aaaaaaaaaaa",
    title: "Zanjeer | Police Station Scene",
    handle: "@Shemaroo",
    ...over,
  });

  it("picks the trusted clip that matches the scene best", () => {
    const partial = candidate({ youtubeId: "bbbbbbbbbbb", title: "Zanjeer - station" });
    expect(pickClip(zanjeer, [partial, candidate({})])).toEqual({
      youtubeId: "aaaaaaaaaaa",
      startSeconds: null,
    });
  });
  it.each([
    ["an unknown channel", { handle: "@shemaroo-fan" }],
    ["a channel without a handle", { handle: "" }],
    ["another film", { title: "Deewaar | Police Station Scene" }],
    ["another scene", { title: "Zanjeer | Wedding Song" }],
    ["a trailer", { title: "Zanjeer Police Station Trailer" }],
  ])("rejects %s", (_, over) => expect(pickClip(zanjeer, [candidate(over)])).toBeNull());
  it("skips the clip that already failed", () => {
    expect(pickClip({ ...zanjeer, youtubeId: "aaaaaaaaaaa" }, [candidate({})])).toBeNull();
  });
  it("copes with entities, accents and transliteration", () => {
    const match = (film: string, title: string, clipTitle: string) =>
      pickClip({ film, title, youtubeId: null }, [candidate({ title: clipTitle })]);
    expect(match("Sophie's Choice", "The choice she made", "Sophie&#39;s Choice - She Made It")).not.toBeNull();
    expect(match("Tár", "The Juilliard class", "TAR | Juilliard")).not.toBeNull();
    expect(match("Baashha", '"Naan oru thadava sonna…"', "Baasha Naan Oru Thadava")).not.toBeNull();
  });
});

describe("GET /api/clips/[sceneId]", () => {
  const get = (sceneId: string) =>
    getClip(new Request("http://x"), { params: Promise.resolve({ sceneId }) });
  const answer = (search: unknown, channels: unknown) =>
    vi.fn(async (url: string) => Response.json(url.includes("/search?") ? search : channels));

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rejects unknown scenes without searching", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await get("nope")).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("has no clip when no key is set", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    expect(await (await get("s22")).json()).toEqual({ clip: null });
  });
  it("returns an official clip and keeps the key out of the URL", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "secret-key");
    const fetch = answer(
      { items: [{ id: { videoId: "aaaaaaaaaaa" }, snippet: { title: "Zanjeer Police Station", channelId: "C1" } }] },
      { items: [{ id: "C1", snippet: { customUrl: "@shemaroo" } }] },
    );
    vi.stubGlobal("fetch", fetch);
    expect(await (await get("s22")).json()).toEqual({
      clip: { youtubeId: "aaaaaaaaaaa", startSeconds: null },
    });
    expect(fetch.mock.calls.map(([url]) => url).join()).not.toContain("secret-key");
  });
  it("answers 502, uncached, when YouTube refuses", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 403 })));
    const res = await get("s22");
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control")).toBeNull();
  });
});

describe("local store", () => {
  const data = new Map<string, string>();
  beforeEach(() => {
    data.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    });
  });
  const open = () => createLocalStore<Log>("k", logSchema, {});

  it("persists across reloads", () => {
    open().update((l) => toggleSeen(l, "s0", 1));
    expect(open().get()).toEqual({ s0: { seen: true, at: 1 } });
  });
  it("carries data over from an old key", () => {
    data.set("old", '{"s0":{"seen":true,"at":1}}');
    const renamed = () => createLocalStore<Log>("k", logSchema, {}, "old");
    renamed().update((l) => toggleSeen(l, "s1", 2));
    expect(Object.keys(renamed().get())).toEqual(["s0", "s1"]);
    renamed().update(() => ({}));
    expect(renamed().get()).toEqual({});
  });
  it("backs up unreadable data instead of losing it", () => {
    data.set("k", '{"s0":{"seen":"maybe"}}');
    const store = open();
    expect(store.get()).toEqual({});
    store.update((l) => toggleSeen(l, "s1", 1));
    expect(data.get("k.bak")).toBe('{"s0":{"seen":"maybe"}}');
  });
  it("keeps working when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    });
    const store = open();
    store.update((l) => toggleSeen(l, "s0", 1));
    expect(store.get()).toEqual({ s0: { seen: true, at: 1 } });
  });
});
