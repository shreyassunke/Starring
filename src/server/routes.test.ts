import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as clipsOfActors } from "@/app/api/actors/clips/route";
import { GET as searchActors } from "@/app/api/actors/route";
import { GET as searchFilms } from "@/app/api/films/route";
import { POST as review } from "@/app/api/review/route";
import ReviewPage from "@/app/review/page";
import type { FilmCredit } from "@/lib/catalogue";
import { findOfficialClips, withPortraits, withPosters, withTmdb } from "./tmdb";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the review page", () => {
  const post = (headers: Record<string, string>) =>
    review(new Request("http://localhost/api/review", { method: "POST", headers, body: '{"action":"skip"}' }));

  it("doesn't exist on the public site, and nor does its route", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await post({ "content-type": "application/json", "sec-fetch-site": "same-origin" })).status).toBe(404);
    await expect(ReviewPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })).rejects.toThrow(/404/);
  });
  it("refuses other websites, and nonsense", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await post({ "content-type": "application/json", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ "content-type": "text/plain", "sec-fetch-site": "same-origin" })).status).toBe(403);
    expect((await post({ "content-type": "application/json", "sec-fetch-site": "same-origin" })).status).toBe(400);
  });
});

describe("GET /api/actors", () => {
  it.each([`q=${"a".repeat(101)}`, "region=Nowhere", "after=1;drop"])("refuses %s before searching", async (query) => {
    expect((await searchActors(new Request(`http://localhost/api/actors?${query}`))).status).toBe(400);
  });
});

describe("GET /api/films", () => {
  it("refuses a search that is too long", async () => {
    expect((await searchFilms(new Request(`http://localhost/api/films?q=${"a".repeat(101)}`))).status).toBe(400);
  });
});

describe("GET /api/actors/clips", () => {
  it.each(["", `slug=${"a".repeat(101)}`, Array.from({ length: 101 }, (_, i) => `slug=a${i}`).join("&")])("refuses %.20s before searching", async (query) => {
    expect((await clipsOfActors(new Request(`http://localhost/api/actors/clips?${query}`))).status).toBe(400);
  });
});

describe("TMDB", () => {
  const film: FilmCredit = { id: "Q1", title: "A", year: 2001, kind: "film", tmdbId: 5, role: "From Wikidata", posterPath: null };
  const series: FilmCredit = { ...film, id: "Q2", kind: "tv" };

  it("adds posters and characters, without mixing up films and series that share a number", async () => {
    vi.stubEnv("TMDB_API_KEY", "k");
    const cast = [{ id: 5, media_type: "movie", poster_path: "/a.jpg", character: "Hero" }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ cast })));
    expect(await withTmdb([film, series], 7)).toEqual([{ ...film, role: "Hero", posterPath: "/a.jpg" }, series]);
  });
  it("adds posters to the films a search finds, and keeps the rest when one is missing", async () => {
    vi.stubEnv("TMDB_API_KEY", "k");
    const answer = vi.fn(async (url: URL) =>
      url.pathname === "/3/tv/5" ? Response.json({ poster_path: "/tv.jpg" }) : new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", answer);
    const unknown = { ...film, id: "Q3", tmdbId: null };
    expect(await withPosters([film, series, unknown])).toEqual([film, { ...series, posterPath: "/tv.jpg" }, unknown]);
    expect(answer).toHaveBeenCalledTimes(2);
  });
  it("leaves the filmography as it is with no key", async () => {
    vi.stubEnv("TMDB_API_KEY", "");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await withTmdb([film], 7)).toEqual([film]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    ["refuses", async () => new Response("", { status: 500 })],
    ["changes its format", async () => Response.json({ nope: true })],
    ["can't be reached", async () => Promise.reject(new Error("offline"))],
  ])("leaves the filmography as it is when TMDB %s", async (_, answer) => {
    vi.stubEnv("TMDB_API_KEY", "secret-key");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(answer));
    expect(await withTmdb([film], 7)).toEqual([film]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-key");
  });
  it("takes only official clips on YouTube", async () => {
    const clip = { key: "aaaaaaaaaaa", site: "YouTube", type: "Clip", official: true };
    const results = [clip, { ...clip, type: "Trailer" }, { ...clip, official: false }, { ...clip, site: "Vimeo" }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ results })));
    expect(await findOfficialClips({ kind: "film", tmdbId: 5 }, "k")).toEqual(["aaaaaaaaaaa"]);
  });
  it("looks for a series' clips among series, because films use the same numbers", async () => {
    const fetch = vi.fn<(url: URL) => Promise<Response>>(async () => Response.json({ results: [] }));
    vi.stubGlobal("fetch", fetch);
    await findOfficialClips({ kind: "tv", tmdbId: 5 }, "k");
    expect(fetch.mock.calls[0]?.[0].pathname).toBe("/3/tv/5/videos");
  });

  describe("headshots", () => {
    const withPhoto = { name: "A", tmdbId: 1, portraitPath: "/commons/A.jpg" };
    const without = { name: "B", tmdbId: 2, portraitPath: null };
    const unknown = { name: "C", tmdbId: null, portraitPath: null };

    it("fills in only the ones that are missing", async () => {
      vi.stubEnv("TMDB_API_KEY", "k");
      const fetch = vi.fn<(url: URL) => Promise<Response>>(async () => Response.json({ profile_path: "/b.jpg" }));
      vi.stubGlobal("fetch", fetch);
      expect(await withPortraits([withPhoto, without, unknown])).toEqual([withPhoto, { ...without, portraitPath: "/b.jpg" }, unknown]);
      expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual(["/3/person/2"]);
    });
    it("leaves people as they are when TMDB is off, fails or has no picture", async () => {
      vi.stubEnv("TMDB_API_KEY", "");
      expect(await withPortraits([without])).toEqual([without]);
      vi.stubEnv("TMDB_API_KEY", "k");
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
      expect(await withPortraits([without])).toEqual([without]);
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ profile_path: null })));
      expect(await withPortraits([without])).toEqual([without]);
    });
  });
});
