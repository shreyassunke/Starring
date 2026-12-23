import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFeed, createActor, initials, searchActors, seed } from "./collection";
import { createLocalStore } from "./local-store";
import { cycleRating, loggedScenes, logbookText, logStats, setNote, toggleSeen } from "./logbook";
import { type Log, logSchema } from "./schema";
import { parseYouTubeUrl, watchUrl } from "./youtube";

describe("seed collection", () => {
  it("has 20 actors, 45 scenes, unique ids and no orphan scenes", () => {
    const actorIds = new Set(seed.actors.map((a) => a.id));
    expect(actorIds.size).toBe(20);
    expect(new Set(seed.scenes.map((s) => s.id)).size).toBe(45);
    expect(seed.scenes.filter((s) => !actorIds.has(s.actorId))).toEqual([]);
  });
});

describe("feed", () => {
  it("contains every scene once and keeps a stable order", () => {
    const feed = buildFeed(seed, {});
    expect(new Set(feed).size).toBe(45);
    expect(buildFeed(seed, {})).toEqual(feed);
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
  it("makes initials", () => {
    expect(["Daniel Day-Lewis", "Mohanlal", "Shah Rukh Khan"].map(initials)).toEqual(["DD", "M", "SK"]);
  });
  it("gives added actors unique, URL-safe slugs", () => {
    const make = (name: string, existing = seed.actors) =>
      createActor({ name, region: "Other", tagline: "" }, existing);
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
  it("falls back to a search when no clip is chosen", () => {
    const scene = seed.scenes[3]!;
    expect(watchUrl({ ...scene, youtubeId: null })).toContain("results?search_query=Training%20Day%202001%20King");
    expect(watchUrl({ ...scene, youtubeId: id, startSeconds: 5 })).toBe(`https://www.youtube.com/watch?v=${id}&t=5s`);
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
