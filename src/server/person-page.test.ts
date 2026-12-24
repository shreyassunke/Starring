import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilmCredit } from "@/lib/catalogue";
import { findPictures, withTmdb } from "./tmdb";
import { findPhotosOf } from "./wikidata";

const film = (over: Partial<FilmCredit>): FilmCredit => ({ id: "Q1", title: "Devi", year: 2016, kind: "film", tmdbId: null, role: null, posterPath: null, ...over });

/** Answers by the end of the address. Anything else fails. */
const answer = (replies: Record<string, object>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (address: URL | string) => {
      const url = new URL(address);
      const found = Object.entries(replies).find(([end]) => url.pathname.endsWith(end));
      return found ? Response.json(found[1]) : new Response("", { status: 500 });
    }),
  );
beforeEach(() => vi.stubEnv("TMDB_API_KEY", "k"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("posters", () => {
  const cast = [
    { id: 7, media_type: "movie", title: "Baahubali", release_date: "2015-07-10", poster_path: "/b.jpg", character: "Avanthika" },
    { id: 8, media_type: "movie", title: "Devi", release_date: "2017-01-02", poster_path: "/d.jpg", character: "Devi" },
  ];
  const posters = async (...films: FilmCredit[]) => (await withTmdb(films, 1)).map((f) => f.posterPath);

  it("finds them by TMDB's id, or by title and year for a film without one", async () => {
    answer({ "/person/1/combined_credits": { cast } });
    expect(await posters(film({ tmdbId: 7 }), film({}))).toEqual(["/b.jpg", "/d.jpg"]);
    expect(await posters(film({ year: 2009 }), film({ kind: "tv" }), film({ title: "Devi 2" }))).toEqual([null, null, null]);
  });
  it("asks about a film whose cast list leaves the actor out", async () => {
    answer({ "/person/1/combined_credits": { cast }, "/movie/9": { poster_path: "/s.jpg" } });
    expect(await posters(film({ tmdbId: 9 }), film({ id: "Q2", tmdbId: 10 }))).toEqual(["/s.jpg", null]);
  });
  it("shows the films without them when TMDB fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer({});
    expect(await posters(film({ tmdbId: 7 }))).toEqual([null]);
  });
});

describe("pictures", () => {
  const page = (index: number, title: string, meta: object, over: object = {}) => ({
    index,
    title: `File:${title}`,
    imageinfo: [{ descriptionurl: `https://commons.wikimedia.org/wiki/File:${title}`, thumburl: `https://upload.wikimedia.org/${title}`, thumbwidth: 500, thumbheight: 600, extmetadata: meta, ...over }],
  });
  const credit = { Artist: { value: "<a href='x'>Ann Lee</a>" }, LicenseShortName: { value: "CC BY 3.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by/3.0" } };

  it("takes photos from Commons in its order, with their credits, and leaves out any without", async () => {
    answer({ "/w/api.php": { query: { pages: [page(2, "B.jpg", credit), page(3, "C.jpg", { Artist: { value: "Ann" } }), page(1, "A b.jpg", credit)] } } });
    const photos = await findPhotosOf("Q151798");
    expect(photos.map((p) => p.src)).toEqual(["https://upload.wikimedia.org/A b.jpg", "https://upload.wikimedia.org/B.jpg"]);
    expect(photos[0]).toMatchObject({
      width: 500,
      height: 600,
      large: "https://commons.wikimedia.org/wiki/Special:FilePath/A%20b.jpg?width=1280",
      credit: { author: "Ann Lee", license: "CC BY 3.0", licenseUrl: "https://creativecommons.org/licenses/by/3.0" },
    });
  });
  it("has none when Commons finds nothing or fails", async () => {
    answer({ "/w/api.php": { batchcomplete: true } });
    expect(await findPhotosOf("Q1")).toEqual([]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer({});
    expect(await findPhotosOf("Q1")).toEqual([]);
  });
  it("takes portraits and stills from TMDB, each once", async () => {
    const image = (file_path: string, width = 1000) => ({ file_path, width, height: 1500 });
    answer({
      "/person/1/images": { profiles: [image("/a.jpg"), image("/b.jpg")] },
      "/person/1/tagged_images": { results: [{ ...image("/c.jpg"), image_type: "backdrop" }, { ...image("/p.jpg"), image_type: "poster" }, { ...image("/a.jpg"), image_type: "still" }] },
    });
    const pictures = await findPictures(1);
    expect(pictures.map((p) => p.src)).toEqual(["/a.jpg", "/b.jpg", "/c.jpg"].map((p) => `https://image.tmdb.org/t/p/w500${p}`));
    expect(pictures[0]).toMatchObject({ credit: null, source: "https://www.themoviedb.org/person/1" });
  });
});
