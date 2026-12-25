import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Film, FilmCredit } from "@/lib/catalogue";
import { findFilmDetails, findPictures, withTmdb } from "./tmdb";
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

describe("films of theirs that Wikidata leaves out", () => {
  const listed = (id: number, over: object = {}) => ({ id, media_type: "movie", title: `Film ${id}`, release_date: "2008-12-19", poster_path: `/${id}.jpg`, character: "Sai", ...over });
  const inCatalogue = (id: number, over: Partial<Film> = {}): Film => ({ id: `Q${id}`, title: `Film ${id}`, year: 2008, kind: "film", tmdbId: id, ...over });
  const idsWith = async (cast: object[], catalogue: Film[], own = [film({ tmdbId: 7 })]) => {
    answer({ "/person/1/combined_credits": { cast }, "/movie/7": {} });
    return (await withTmdb(own, 1, async () => catalogue)).map((f) => f.id);
  };

  it("are added when TMDB lists them and the catalogue has the film", async () => {
    answer({ "/person/1/combined_credits": { cast: [listed(7), listed(8), listed(9)] } });
    const find = vi.fn(async () => [inCatalogue(8)]);
    const films = await withTmdb([film({ tmdbId: 7 })], 1, find);
    expect(films.map((f) => f.id)).toEqual(["Q1", "Q8"]);
    expect(films[1]).toEqual({ ...inCatalogue(8), role: "Sai", posterPath: "/8.jpg" });
    // Only about the ones that are missing.
    expect(find).toHaveBeenCalledWith([8, 9]);
  });
  it("aren't added when they are there already, or are another kind or year", async () => {
    // Found by title, because the catalogue has no TMDB id for it.
    expect(await idsWith([listed(7), listed(8, { title: "Devi", release_date: "2016-10-07" })], [inCatalogue(8)], [film({ tmdbId: 7 }), film({ id: "Q2" })])).toEqual(["Q1", "Q2"]);
    expect(await idsWith([listed(7), listed(8)], [inCatalogue(8, { kind: "tv" })])).toEqual(["Q1"]);
    expect(await idsWith([listed(7), listed(8)], [inCatalogue(8, { year: 1990 })])).toEqual(["Q1"]);
    // Two films in the catalogue with one TMDB id.
    expect(await idsWith([listed(7), listed(8)], [inCatalogue(8), inCatalogue(8, { id: "Q80" })])).toEqual(["Q1", "Q8"]);
  });
  it("aren't added when they appear as themselves, uncredited or in old footage", async () => {
    const cast = [listed(7), ...["Self", "Himself - Host", "Cop (uncredited)", "Self (archive footage)"].map((character, i) => listed(20 + i, { character })), listed(30, { media_type: "tv", first_air_date: "2008-01-01", character: "" })];
    expect(await idsWith(cast, [...[20, 21, 22, 23].map((id) => inCatalogue(id)), inCatalogue(30, { kind: "tv" })])).toEqual(["Q1"]);
  });
  it("aren't added when TMDB agrees on none of their films, because it may mean someone else", async () => {
    expect(await idsWith([listed(8)], [inCatalogue(8)])).toEqual(["Q1"]);
  });
  it("leave the rest as they are when the catalogue can't be asked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer({ "/person/1/combined_credits": { cast: [listed(7), listed(8)] } });
    const films = await withTmdb([film({ tmdbId: 7 })], 1, async () => Promise.reject(new Error("down")));
    expect(films).toEqual([film({ tmdbId: 7, role: "Sai", posterPath: "/7.jpg" })]);
  });
});

describe("a film's details", () => {
  const heat = {
    id: 949, title: "Heat", original_title: "Heat", overview: "A thief and a detective.", tagline: "", release_date: "1995-12-15", runtime: 170,
    genres: [{ name: "Crime" }], production_countries: [{ name: "United States" }], original_language: "en", poster_path: "/p.jpg", backdrop_path: "/b.jpg",
    credits: {
      cast: [{ id: 2, name: "Bob", character: "Neil", profile_path: null, order: 1 }, { id: 1, name: "Al", character: "", profile_path: "/al.jpg", order: 0 }],
      crew: [{ name: "Michael Mann", job: "Director" }, { name: "Michael Mann", job: "Writer" }, { name: "Ann", job: "Screenplay" }, { name: "Ann", job: "Writer" }, { name: "Joe", job: "Driver" }],
    },
  };
  const heatFilm = { id: "Q1", title: "Heat", year: 1995, kind: "film" as const, tmdbId: 949 };

  it("are who made it, who is in it, and what is known about it", async () => {
    answer({ "/movie/949": heat });
    expect(await findFilmDetails(heatFilm, null)).toEqual({
      overview: "A thief and a detective.", tagline: null, originalTitle: null, madeBy: ["Michael Mann"], writers: ["Michael Mann", "Ann"],
      released: "1995-12-15", minutes: 170, seasons: null, episodes: null, genres: ["Crime"], countries: ["United States"], language: "English",
      posterPath: "/p.jpg", backdropPath: "/b.jpg", source: "https://www.themoviedb.org/movie/949",
      cast: [{ tmdbId: 1, name: "Al", role: null, portraitPath: "/al.jpg" }, { tmdbId: 2, name: "Bob", role: "Neil", portraitPath: null }],
    });
  });
  it("work for a series, which has creators, seasons and several roles a person", async () => {
    answer({
      "/tv/7": {
        id: 7, name: "Show", original_name: "Serie", first_air_date: "2008-01-20", number_of_seasons: 5, number_of_episodes: 62, original_language: "fr",
        created_by: [{ name: "Vince" }], aggregate_credits: { cast: [{ id: 3, name: "Cy", order: 0, roles: [{ character: "Walt" }, { character: "Twin" }] }], crew: [] },
      },
    });
    expect(await findFilmDetails({ id: "Q2", title: "Show", year: 2008, kind: "tv", tmdbId: 7 }, null)).toMatchObject({
      madeBy: ["Vince"], originalTitle: "Serie", language: "French", seasons: 5, episodes: 62, minutes: null, cast: [{ name: "Cy", role: "Walt, Twin" }],
    });
  });
  it("find a film without a TMDB id through someone in it", async () => {
    answer({ "/person/1/combined_credits": { cast: [{ id: 949, media_type: "movie", title: "Heat", release_date: "1995-12-15" }] }, "/movie/949": heat });
    expect(await findFilmDetails({ ...heatFilm, tmdbId: null }, 1)).toMatchObject({ minutes: 170 });
    expect(await findFilmDetails({ ...heatFilm, tmdbId: null }, null)).toBeNull();
  });
  it("are missing when TMDB fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answer({});
    expect(await findFilmDetails(heatFilm, null)).toBeNull();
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
