import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as searchActors } from "@/app/api/actors/route";
import { POST as review } from "@/app/api/review/route";
import ReviewPage from "@/app/review/page";
import type { FilmCredit } from "@/lib/catalogue";
import { findOfficialClips, withTmdb } from "./tmdb";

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

describe("TMDB", () => {
  const film: FilmCredit = { id: "Q1", title: "A", year: 2001, kind: "film", tmdbId: 5, role: "From Wikidata", posterPath: null };
  const series: FilmCredit = { ...film, id: "Q2", kind: "tv" };

  it("adds posters and characters, without mixing up films and series that share a number", async () => {
    vi.stubEnv("TMDB_API_KEY", "k");
    const cast = [{ id: 5, media_type: "movie", poster_path: "/a.jpg", character: "Hero" }];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ cast })));
    expect(await withTmdb([film, series], 7)).toEqual([{ ...film, role: "Hero", posterPath: "/a.jpg" }, series]);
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
    expect(await findOfficialClips(5, "k")).toEqual(["aaaaaaaaaaa"]);
  });
});
