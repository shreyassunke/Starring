import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getClip } from "../app/api/clips/[sceneId]/route";
import { type Candidate, pickClip } from "./clip-search";
import credits from "../../data/portrait-credits.json";
import sceneFilms from "../../data/scene-films.json";
import seedPeople from "../../data/seed-people.json";
import { NO_BIO, type Picture, ageOf, backdropPictures, dateInWords, countByKind, filmsWithScenes, firstFilms, groupByDecade, nameGap, oneList, scenesInFilm, searchHref, toActor, toQuery, withoutMinorsBody } from "./catalogue";
import { buildFeed, createActor, initials, mergeCollection, portraitUrl, regionsOf, searchActors, seed, withActorRestored, withScene } from "./collection";
import { clipScene, filmScenes, incompleteActors, slugsToAsk, withActorEdited, withFollowed, withFound, withSharedClips } from "./found";
import { createLocalStore } from "./local-store";
import { cycleRating, loggedScenes, logbookText, logStats, setNote, toggleSeen } from "./logbook";
import { fitPhoto, photoProblem } from "./photo";
import { type SavedData, withoutActor } from "./saved-data";
import { type Collection, type Log, type Marks, actorSchema, collectionSchema, logSchema } from "./schema";
import { parseYouTubeUrl } from "./youtube";

describe("seed collection", () => {
  it("has unique ids, no orphan scenes, and no clip twice", () => {
    const actorIds = new Set(seed.actors.map((a) => a.id));
    expect(actorIds.size).toBe(seed.actors.length);
    expect(new Set(seed.scenes.map((s) => s.id)).size).toBe(seed.scenes.length);
    const clips = seed.scenes.flatMap((s) => s.youtubeId ?? []);
    expect(new Set(clips).size).toBe(clips.length);
    expect(seed.scenes.filter((s) => !actorIds.has(s.actorId))).toEqual([]);
  });
});

describe("catalogue", () => {
  const person = { slug: "tovino-thomas", name: "Tovino Thomas", regions: ["Malayalam" as const], tmdbId: null, portraitPath: "/commons/Tovino & co.jpg" };
  const scene = { ...seed.scenes[0]!, id: "c1", actorId: person.slug };
  const nothing = { actors: [], scenes: [] };

  it("knows every built-in actor and scene", () => {
    expect(Object.keys(seedPeople).sort()).toEqual(seed.actors.map((a) => a.id).sort());
    expect(Object.keys(sceneFilms).sort()).toEqual(seed.scenes.map((s) => s.id).sort());
    for (const id of [...Object.values(seedPeople), ...Object.values(sceneFilms)]) expect(id).toMatch(/^Q\d+$/);
  });
  it("turns what was typed into a search and its address", () => {
    expect(toQuery("  Uma & co ")).toBe("Uma & co");
    expect(toQuery("a".repeat(150))).toHaveLength(100);
    expect(searchHref("Uma & co")).toBe("/search?q=Uma+%26+co");
    expect(searchHref(toQuery("   "))).toBe("/search");
  });
  it("keeps a logged scene of a catalogue actor in the logbook", () => {
    const saved = withScene(nothing, scene, toActor(person));
    const logged = loggedScenes(mergeCollection(seed, saved), { c1: { seen: true, at: 1 } });
    expect(logged.map((l) => l.actor.name)).toEqual(["Tovino Thomas"]);
  });
  it("saves an actor once, and never a built-in one", () => {
    const twice = withScene(withScene(nothing, scene, toActor(person)), { ...scene, id: "c2" }, toActor(person));
    expect(twice.actors).toHaveLength(1);
    expect(withScene(nothing, scene, seed.actors[0]).actors).toEqual([]);
  });
  it("never lists a built-in actor twice, and shows the built-in one", () => {
    const saved = { ...seed.actors[0]!, name: "Old name" };
    expect(mergeCollection(seed, { actors: [saved], scenes: [] }).actors).toEqual(seed.actors);
  });
  describe("one list of actors", () => {
    const own = (name: string, regions: ("Telugu" | "Hindi")[] = ["Telugu"]) => createActor({ name, regions, tagline: "" }, []);
    const found = (name: string, slug: string) => ({ ...person, name, slug, regions: ["Telugu" as const, "Tamil" as const] });
    const names = (list: { name: string }[]) => list.map((a) => a.name);

    it("holds the collection, then the catalogue", () => {
      expect(names(oneList(seed.actors, seed.actors, [person]))).toEqual([...names(seed.actors), "Tovino Thomas"]);
    });
    it.each([
      ["Kajal Agarwal", "Kajal Aggarwal"],
      ["Tamanah Bhatia", "Tamannaah Bhatia"],
      ["Illeana D'Cruz", "Ileana D’Cruz"],
      ["Anushka Shetty", "Anushka Shetty"],
    ])("lists the %s someone added once, not beside the catalogue's %s", (added, name) => {
      const mine = own(added);
      expect(oneList([mine], [mine], [found(name, "a")])).toEqual([mine]);
      // The search matched only the catalogue's spelling.
      expect(oneList([], [mine], [found(name, "a")])).toEqual([mine]);
    });
    it("shows a built-in actor once, as the collection has them, when only the catalogue forgives the spelling", () => {
      const [actor] = seed.actors;
      const same = { ...person, name: "Another spelling", slug: actor!.id };
      expect(oneList([], seed.actors, [same])).toEqual([actor]);
      expect(oneList([actor!], seed.actors, [same])).toEqual([actor]);
    });
    it("keeps different people apart", () => {
      const mine = own("Pooja Bhatt");
      expect(names(oneList([mine], [mine], [found("Pooja Hegde", "a")]))).toEqual(["Pooja Bhatt", "Pooja Hegde"]);
      const inHindi = own("Vijay", ["Hindi"]);
      expect(oneList([inHindi], [inHindi], [found("Vijay", "a")])).toHaveLength(2);
      // Two people in the catalogue can share a name.
      const saved = toActor(found("Vijay", "vijay"));
      expect(oneList([saved], [saved], [found("Vijay", "vijay"), found("Vijay", "vijay-2")]).map((a) => a.id)).toEqual(["vijay", "vijay-2"]);
    });
  });
  it("shows photos from Wikimedia Commons", () => {
    expect(portraitUrl(toActor(person))).toBe(
      "https://commons.wikimedia.org/wiki/Special:FilePath/Tovino%20%26%20co.jpg?width=500",
    );
    expect(portraitUrl(toActor({ ...person, portraitPath: null }))).toBeNull();
  });
  it("groups films by decade, newest first, with unreleased and undated ones apart", () => {
    const films = [["A", 1999], ["B", 2001], ["C", null], ["D", 2027], ["E", 2009]] as const;
    const groups = groupByDecade(films.map(([title, year]) => ({ title, year, scenes: title === "A" ? [scene] : [] })), 2026);
    const titles = (g: typeof groups) => g.map(({ heading, films }) => `${heading}: ${films.map((f) => f.title).join()}`);
    expect(titles(groups)).toEqual(["Upcoming: D", "2000s: E,B", "1990s: A", "Undated: C"]);
    // Films with scenes are always shown, and don't count.
    expect(titles(firstFilms(groups, 2))).toEqual(["Upcoming: D", "2000s: E", "1990s: A"]);
  });
  it("finds a film's scenes, built-in and a person's own", () => {
    const own = { ...scene, film: "Dont Look Now!", year: 1974 };
    const all = [...seed.scenes, own];
    expect(scenesInFilm(all, { id: "Q640450", title: "Anything", year: null }).map((s) => s.id)).toEqual(
      expect.arrayContaining(["s2", "s12"]),
    );
    expect(scenesInFilm(all, { id: "Q1", title: "Don’t Look Now", year: 1973 })).toEqual([own]);
    expect(scenesInFilm(all, { id: "Q1", title: "Don’t Look Now", year: 2005 })).toEqual([]);
  });
});

describe("facts and clips for an actor someone added", () => {
  const kajal = createActor({ name: "Kajal Agarwal", regions: ["Telugu"], tagline: "Mine" }, []);
  const person = { slug: "kajal-aggarwal", name: "Kajal Aggarwal", regions: ["Tamil" as const], tmdbId: null, portraitPath: null };
  const clip = { youtubeId: "aaaaaaaaaaa", film: "Magadheera", year: 2009, format: "horizontal" as const };
  const found = { person: { slug: "kajal-aggarwal", portraitPath: "/commons/K.jpg" }, clips: [clip] };
  const saved = { actors: [kajal], scenes: [] };

  it("links them and adds the clips, leaving what the person wrote alone", () => {
    const { actors, scenes } = withFound(saved, kajal, found);
    expect(actors).toEqual([{ ...kajal, personSlug: "kajal-aggarwal", portraitPath: "/commons/K.jpg" }]);
    expect(scenes).toMatchObject([{ actorId: kajal.id, film: "Magadheera", year: 2009, youtubeId: "aaaaaaaaaaa", why: "" }]);
    expect(collectionSchema.safeParse({ actors, scenes }).success).toBe(true);
  });
  it("never stores a TMDB headshot", () => {
    const tmdb = { ...found, person: { ...found.person, portraitPath: "/tmdb.jpg" } };
    expect(withFound(saved, kajal, tmdb).actors[0]?.portraitPath).toBeNull();
  });
  it("adds nothing twice, even a clip the person had added or removed themselves", () => {
    const once = withFound(saved, kajal, found);
    expect(withFound(once, kajal, found).scenes).toEqual(once.scenes);
    const removed = { ...once, scenes: once.scenes.map((s) => ({ ...s, hidden: true })) };
    expect(withFound(removed, kajal, found).scenes).toEqual(removed.scenes);
    const own = { ...clipScene(kajal.id, clip), id: "c1", title: "My favourite" };
    expect(withFound({ ...saved, scenes: [own] }, kajal, found).scenes).toEqual([own]);
  });
  it("changes nothing for an actor deleted or renamed meanwhile", () => {
    expect(withFound({ actors: [], scenes: [] }, kajal, found)).toEqual({ actors: [], scenes: [] });
    const renamed = { ...saved, actors: [{ ...kajal, name: "Someone Else" }] };
    expect(withFound(renamed, kajal, found)).toEqual(renamed);
  });
  it("forgets what it found under a wrong name, but not what the person did", () => {
    const once = withFound(saved, kajal, found);
    const input = { name: "Kajol", regions: kajal.regions, tagline: "Mine" };
    const renamed = withActorEdited(once, kajal.id, input);
    expect(renamed).toMatchObject({ actors: [{ name: "Kajol", portraitPath: null }], scenes: [] });
    expect(incompleteActors(renamed)).toHaveLength(1);
    expect(withActorEdited(once, kajal.id, { ...input, name: kajal.name, tagline: "New" })).toMatchObject({
      actors: [{ tagline: "New", personSlug: "kajal-aggarwal" }],
      scenes: once.scenes,
    });
    const removed = { ...once, scenes: [{ ...once.scenes[0]!, hidden: true }, { ...clipScene(kajal.id, clip), id: "c1" }] };
    expect(withActorEdited(removed, kajal.id, input).scenes).toEqual(removed.scenes);
    const catalogue = { actors: [{ ...toActor(person), portraitPath: "/commons/K.jpg" }], scenes: [clipScene(person.slug, clip)] };
    expect(withActorEdited(catalogue, person.slug, input)).toMatchObject({ actors: [{ portraitPath: "/commons/K.jpg" }], scenes: catalogue.scenes });
  });
  it("shows a catalogue actor's clips without saving them, and never one the person removed", () => {
    const actor = toActor(person);
    const nothing = { actors: [], scenes: [] };
    const seen = withSharedClips(seed, nothing, actor, [clip]);
    expect(seen.actors.at(-1)).toEqual(actor);
    expect(seen.scenes.at(-1)).toEqual(clipScene(actor.id, clip));
    const removed = { actors: [actor], scenes: [{ ...clipScene(actor.id, clip), hidden: true }] };
    expect(withSharedClips(mergeCollection(seed, removed), removed, actor, [clip]).scenes).toEqual(seed.scenes);
    const deleted = { actors: [{ ...actor, hidden: true as const }], scenes: [] };
    expect(withSharedClips(seed, deleted, actor, [clip])).toBe(seed);
  });
  it("numbers the clips of one film", () => {
    const second = { ...clip, youtubeId: "bbbbbbbbbbb" };
    const { scenes } = withSharedClips(seed, { actors: [], scenes: [] }, toActor(person), [clip, second]);
    expect(scenes.slice(-2).map((s) => s.title)).toEqual(["Official clip", "Official clip 2"]);
  });
  it("gives an added actor newer finds, and drops an old one that no longer passes unless the person changed it", () => {
    const better = { ...clip, youtubeId: "bbbbbbbbbbb" };
    const mine = withFound(saved, kajal, found);
    const shown = (additions: typeof mine, clips: (typeof clip)[]) =>
      withSharedClips(mergeCollection(seed, additions), additions, kajal, clips).scenes.filter((s) => s.actorId === kajal.id).map((s) => s.youtubeId);
    expect(shown(mine, [better])).toEqual(["bbbbbbbbbbb"]);
    expect(shown(mine, [])).toEqual([clip.youtubeId]);
    const edited = { ...mine, scenes: mine.scenes.map((s) => ({ ...s, thumbnailId: "t1" })) };
    expect(shown(edited, [better])).toEqual([clip.youtubeId, "bbbbbbbbbbb"]);
    const replaced = { ...mine, scenes: mine.scenes.map((s) => ({ ...s, youtubeId: "ownchoice11" })) };
    expect(shown(replaced, [better])).toEqual(["ownchoice11", "bbbbbbbbbbb"]);
    const log = { [mine.scenes[0]!.id]: { seen: true as const, at: 1 } };
    const logged = withSharedClips(mergeCollection(seed, mine), mine, kajal, [better], log).scenes.filter((s) => s.actorId === kajal.id);
    expect(logged.map((s) => s.youtubeId)).toEqual([clip.youtubeId, "bbbbbbbbbbb"]);
  });
  it("bring every clip of a followed actor into the feed, whether built in, in the catalogue or added", () => {
    const added = { ...kajal, personSlug: person.slug };
    const additions = { actors: [added], scenes: [] };
    const streep = { ...person, slug: "meryl-streep", name: "Meryl Streep", clips: [{ ...clip, youtubeId: "ccccccccccc" }] };
    const tovino = { ...person, slug: "tovino-thomas", name: "Tovino Thomas", clips: [{ ...clip, youtubeId: "ddddddddddd" }] };
    const follows = { [added.id]: 3, "meryl-streep": 1, "tovino-thomas": 2 };
    const collection = mergeCollection(seed, additions);
    expect(slugsToAsk(collection, follows)).toEqual(["kajal-aggarwal", "tovino-thomas", "meryl-streep"]);
    const { scenes, actors } = withFollowed(collection, additions, follows, [streep, tovino, { ...person, clips: [clip] }]);
    expect(scenes.slice(seed.scenes.length).map((s) => [s.actorId, s.youtubeId]).sort()).toEqual([
      [added.id, "aaaaaaaaaaa"],
      ["meryl-streep", "ccccccccccc"],
      ["tovino-thomas", "ddddddddddd"],
    ]);
    expect(new Set(actors.map((a) => a.id)).size).toBe(seed.actors.length + 2);
  });
  it("asks about nobody it couldn't know", () => {
    expect(slugsToAsk(mergeCollection(seed, saved), { [kajal.id]: 1, "gone-x": 2 })).toEqual([]);
  });
  it("knows who still needs them", () => {
    const linked = withFound(saved, kajal, { ...found, clips: [] });
    const complete = withFound(saved, kajal, found);
    expect(incompleteActors(saved)).toEqual([kajal]);
    expect(incompleteActors(linked)).toHaveLength(1);
    expect(incompleteActors(complete)).toEqual([]);
    expect(incompleteActors({ actors: [toActor(person)], scenes: [] })).toEqual([]);
  });
  it("lists a linked actor once, however their name is spelled", () => {
    const odd = { ...kajal, name: "Kajol A.", personSlug: "kajal-aggarwal" };
    expect(oneList([odd], [odd], [person])).toEqual([odd]);
  });
  it.each([
    ["Kajal Agarwal", "Kajal Aggarwal", 0],
    ["Illeana D'Cruz", "Ileana D’Cruz", 0],
    ["Kajal Agrawal", "Kajal Aggarwal", 2],
    ["Srileela", "Sreeleela", 1],
    ["Vijay", "Ajay", null],
    ["Vijay Kumar", "Ajay Kumar", null],
    ["Anil Kapoor", "Amit Kapoor", null],
  ])("compares %s with %s", (a, b, gap) => expect(nameGap(a, b)).toBe(gap));
});

describe("a filmography with its scenes", () => {
  const scene = (id: string, film: string, year: number) => ({ ...seed.scenes[0]!, id, film, year });
  const film = (id: string, title: string, year: number, kind: "film" | "tv" = "film") => ({ id, title, year, kind, tmdbId: null, role: null, posterPath: null });
  const show = (films: ReturnType<typeof film>[], scenes: ReturnType<typeof scene>[]) =>
    filmsWithScenes(films, scenes).map((f) => [f.id, f.kind, f.title, f.scenes.map((s) => s.id).join()]);

  it("puts each scene under its film or series, however the title is written", () => {
    const films = [film("Q1", "Devi", 2016), film("Q2", "Jee Karda", 2023, "tv"), film("Q3", "Devi", 1970), film("Q4", "Sketch", 2018)];
    expect(show(films, [scene("a", "Devi", 2016), scene("b", "Jee Karda", 2023), scene("c", "devi!", 2017)])).toEqual([
      ["Q1", "film", "Devi", "a,c"],
      ["Q2", "tv", "Jee Karda", "b"],
      ["Q3", "film", "Devi", ""],
      ["Q4", "film", "Sketch", ""],
    ]);
  });
  it("uses the film a built-in scene is linked to, whatever its title", () => {
    const [id, filmId] = Object.entries(sceneFilms)[0]!;
    expect(show([film(filmId, "Another title", 1900)], [scene(id, "Its title", 2000)])).toEqual([[filmId, "film", "Another title", id]]);
  });
  it("counts films and series apart, and leaves out what there is none of", () => {
    const count = (...kinds: ("film" | "tv")[]) => countByKind(kinds.map((kind) => ({ kind })));
    expect(count("film", "tv", "film")).toEqual(["2 films", "1 TV series"]);
    expect(count("film")).toEqual(["1 film"]);
    expect(count("tv", "tv")).toEqual(["2 TV series"]);
    expect(count()).toEqual([]);
  });
  it("makes an entry for a film the catalogue doesn't have, so that no scene is lost", () => {
    expect(show([], [scene("a", "Home Movie", 2020), scene("b", "Home movie", 2020), scene("c", "Home Movie", 1980)])).toEqual([
      [null, "film", "Home Movie", "a,b"],
      [null, "film", "Home Movie", "c"],
    ]);
  });
});

describe("the scenes on a film's page", () => {
  const film = { id: "Q1", title: "Magadheera", year: 2009 };
  const clip = (youtubeId: string, title = "Magadheera") => ({ youtubeId, film: title, year: 2009, format: "horizontal" as const });
  const someone = (slug: string, name: string, clips: ReturnType<typeof clip>[]) => ({
    slug, name, regions: ["Telugu" as const], tmdbId: null, portraitPath: null, role: null, clips,
  });
  const ram = someone("ram-charan", "Ram Charan", [clip("aaaaaaaaaaa"), clip("bbbbbbbbbbb", "Another Film")]);
  const kajal = someone("kajal-aggarwal", "Kajal Aggarwal", [clip("aaaaaaaaaaa"), clip("ccccccccccc")]);
  const nothing = { actors: [], scenes: [] };
  const show = (additions: Collection, cast = [ram, kajal]) => {
    const { scenes, actors } = filmScenes(mergeCollection(seed, additions), additions, film, cast);
    expect(scenes.every((s) => actors.some((a) => a.id === s.actorId))).toBe(true);
    return scenes.map((s) => `${s.actorId} ${s.youtubeId}`);
  };

  it("are the clips found for everyone in it, each once", () => {
    expect(show(nothing)).toEqual(["ram-charan aaaaaaaaaaa", "kajal-aggarwal ccccccccccc"]);
  });
  it("start with a person's own, and leave out a clip they chose or removed themselves", () => {
    const own = { ...clipScene("ram-charan", clip("aaaaaaaaaaa")), id: "c1" };
    const saved = { actors: [toActor(ram)], scenes: [own] };
    expect(show(saved)).toEqual(["ram-charan aaaaaaaaaaa", "kajal-aggarwal ccccccccccc"]);
    const removed = { actors: [toActor(ram)], scenes: [{ ...clipScene("ram-charan", clip("aaaaaaaaaaa")), hidden: true }] };
    expect(show(removed)).toEqual(["kajal-aggarwal ccccccccccc"]);
  });
  it("leave out an actor the person deleted", () => {
    expect(show({ actors: [{ ...toActor(ram), hidden: true }], scenes: [] })).toEqual(["kajal-aggarwal aaaaaaaaaaa", "kajal-aggarwal ccccccccccc"]);
  });
  it("belong to the actor a person added, when that is who it is", () => {
    const mine = { ...createActor({ name: "Kajal", regions: ["Telugu"], tagline: "" }, []), personSlug: "kajal-aggarwal" };
    expect(show({ actors: [mine], scenes: [] }, [kajal])).toEqual([`${mine.id} aaaaaaaaaaa`, `${mine.id} ccccccccccc`]);
  });
});

describe("deleting an actor", () => {
  const mine = createActor({ name: "Kajal", regions: ["Telugu"], tagline: "" }, []);
  const theirs = seed.scenes[0]!;
  const builtIn = seed.actors.find((a) => a.id === theirs.actorId)!;
  const extra = { ...theirs, id: "c2" };
  const data: SavedData = {
    log: { c1: { seen: true, at: 1 }, c2: { seen: true, at: 2 }, [theirs.id]: { seen: true, at: 3 } },
    additions: { actors: [mine], scenes: [{ ...theirs, id: "c1", actorId: mine.id }, extra] },
    likes: { c1: 1, c2: 2 },
    follows: { [mine.id]: 1, [builtIn.id]: 2 },
  };

  it("takes everything of an actor someone added, and nothing else", () => {
    const { c1, ...log } = data.log;
    expect(c1).toBeDefined();
    expect(withoutActor(data, mine)).toEqual({
      log,
      additions: { actors: [], scenes: [extra] },
      likes: { c2: 2 },
      follows: { [builtIn.id]: 2 },
    });
  });
  it("hides any other actor with their scenes, until they are restored", () => {
    const after = withoutActor(data, builtIn);
    const { actors, scenes } = mergeCollection(seed, after.additions);
    expect(actors.some((a) => a.id === builtIn.id)).toBe(false);
    expect(scenes.some((s) => s.actorId === builtIn.id)).toBe(false);
    expect(actors).toHaveLength(seed.actors.length);
    expect(loggedScenes({ actors, scenes }, after.log).map((l) => l.scene.id)).toEqual(["c1"]);

    const restored = withActorRestored(after.additions, builtIn.id);
    expect(mergeCollection(seed, restored)).toEqual(mergeCollection(seed, data.additions));
    expect(after.log).toEqual(data.log);
  });
  it("brings back an actor someone adds a scene to", () => {
    const actor = toActor({ slug: "a-b", name: "A B", regions: ["Tamil"], tmdbId: null, portraitPath: null });
    const { additions } = withoutActor(data, actor);
    const scene = { ...theirs, id: "c3", actorId: actor.id };
    expect(mergeCollection(seed, withScene(additions, scene, actor)).actors).toContainEqual(actor);
  });
});

describe("bios", () => {
  const fact = (value: string | null) => (value ? { value, source: "https://example.org" } : null);
  const age = (born: string | null, died: string | null, today: string) => ageOf({ ...NO_BIO, born: fact(born), died: fact(died) }, today);

  it("works out an age, which stops at death", () => {
    expect(age("1960-05-21", null, "2026-05-20")).toBe(65);
    expect(age("1960-05-21", null, "2026-05-21")).toBe(66);
    expect(age("1979-04-04", "2008-01-22", "2026-01-01")).toBe(28);
  });
  it("gives no age unless the dates are known to the day", () => {
    expect(age(null, null, "2026-01-01")).toBeNull();
    expect(age("1960", null, "2026-01-01")).toBeNull();
    expect(age("1920-04-01", "1997", "2026-01-01")).toBeNull();
  });
  it("hides the height of someone who died before 18", () => {
    const bio = { ...NO_BIO, height: { value: 150, source: "https://example.org" }, born: fact("1950-05-01") };
    expect(withoutMinorsBody(bio, "2026-01-01").height).toEqual(bio.height);
    expect(withoutMinorsBody({ ...bio, died: fact("1962-05-01") }, "2026-01-01").height).toBeNull();
  });
  it("writes dates as precisely as they are known", () => {
    expect(["1960-05-21", "1960-05", "1960"].map(dateInWords)).toEqual(["21 May 1960", "May 1960", "1960"]);
  });
});

describe("portraits", () => {
  it("has a full credit for every seed actor's photo, and the file for those kept here", () => {
    const pictured = seed.actors.filter((a) => a.portraitPath);
    expect(Object.keys(credits).sort()).toEqual(pictured.map((a) => a.id).sort());
    for (const { portraitPath } of pictured) {
      if (portraitPath?.startsWith("/portraits/")) expect(existsSync(`public${portraitPath}`)).toBe(true);
    }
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
    expect(new Set(feed)).toEqual(new Set(seed.scenes));
    expect(buildFeed(seed, {})).toEqual(feed);
  });
  it("comes in a new order for each shuffle, and keeps it while scenes load", () => {
    const ids = (shuffle: number, scenes = seed.scenes) => buildFeed({ ...seed, scenes }, { shuffle }).map((s) => s.id);
    expect(ids(7)).toEqual(ids(7));
    const half = new Set(seed.scenes.filter((_, i) => i % 2).map((s) => s.id));
    expect(ids(7, seed.scenes.filter((s) => half.has(s.id)))).toEqual(ids(7).filter((id) => half.has(id)));
    // Every clip gets its turn at the front, and none has it much more often than another.
    const clips = seed.scenes.filter((s) => s.youtubeId).length;
    const firsts = Map.groupBy(Array.from({ length: 2600 }, (_, i) => ids(i)[0]), (id) => id);
    expect(firsts.size).toBe(clips);
    expect(Math.max(...[...firsts.values()].map((times) => times.length))).toBeLessThan((2600 / clips) * 1.6);
  });
  it("puts scenes that have a clip first", () => {
    const feed = buildFeed(seed, { shuffle: 7 });
    const clips = feed.filter((s) => s.youtubeId);
    expect(clips.length).toBeGreaterThan(0);
    expect(feed.slice(0, clips.length)).toEqual(clips);
  });
  it("orders an actor's feed by year", () => {
    const years = buildFeed(seed, { actorId: "meryl-streep" }).map((s) => s.year);
    expect(years.length).toBeGreaterThan(2);
    expect(years).toEqual(years.toSorted((a, b) => a - b));
  });
  it("filters by region", () => {
    const actorIds = new Set(buildFeed(seed, { region: "Malayalam" }).map((s) => s.actorId));
    expect([...actorIds]).toEqual(expect.arrayContaining(["mohanlal", "fahadh-faasil"]));
    for (const a of seed.actors.filter((a) => actorIds.has(a.id))) expect(a.regions).toContain("Malayalam");
  });
  it("brings the actors someone follows forward, and leaves nobody out", () => {
    const places = (follows: Marks) => buildFeed(seed, { follows }).flatMap((s, i) => (s.youtubeId && s.actorId === last ? [i] : []));
    const last = buildFeed(seed, {}).findLast((s) => s.youtubeId)!.actorId;
    expect(Math.max(...places({ [last]: 1 }))).toBeLessThan(Math.max(...places({})));
    expect(new Set(buildFeed(seed, { follows: { [last]: 1 } }))).toEqual(new Set(seed.scenes));
  });
  it("shows only the actors someone follows, in one cinema if they choose", () => {
    const follows = { mohanlal: 1, "meryl-streep": 2 };
    const actorIds = (region?: "Malayalam") => new Set(buildFeed(seed, { view: "following", follows, region }).map((s) => s.actorId));
    expect(actorIds()).toEqual(new Set(["mohanlal", "meryl-streep"]));
    expect(actorIds("Malayalam")).toEqual(new Set(["mohanlal"]));
    expect(buildFeed(seed, { view: "following" })).toEqual([]);
  });
  it("shows what someone likes, newest first", () => {
    const [a, b, c] = seed.scenes.map((s) => s.id);
    const likes = { [a!]: 2, [b!]: 3, [c!]: 1, gone: 9 };
    expect(buildFeed(seed, { view: "liked", likes }).map((s) => s.id)).toEqual([b, a, c]);
  });
});

describe("pictures behind an actor's name", () => {
  const tmdb = (n: number): Picture => ({ src: `https://i/w500/${n}.jpg`, large: `https://i/w1280/${n}.jpg`, width: 2, height: 3, source: "https://t", credit: null });
  const commons = (file: string): Picture => ({
    ...tmdb(0),
    large: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=1280`,
    credit: { author: "A", license: "CC0", licenseUrl: null },
  });
  const portraits = [1, 2, 3, 4].map(tmdb);

  it("are TMDB's portraits when there are enough, since other photos may be of a group or a place", () => {
    expect(backdropPictures([...portraits, commons("Crowd.jpg")], null)).toEqual(portraits);
  });
  it("take in the other photos when there are few portraits", () => {
    expect(backdropPictures([tmdb(1), commons("Crowd.jpg")], null)).toEqual([tmdb(1), commons("Crowd.jpg")]);
  });
  it("leave out the portrait already shown beside the name", () => {
    expect(backdropPictures([tmdb(1), tmdb(2)], "/2.jpg")).toEqual([tmdb(1)]);
    expect(backdropPictures([commons("At Work (2).jpg"), tmdb(1)], "/commons/At_Work_(2).jpg")).toEqual([tmdb(1)]);
  });
});

describe("actors", () => {
  it("searches names and film titles within a region", () => {
    expect(searchActors(seed, { query: "doubt" }).map((a) => a.id)).toEqual(
      expect.arrayContaining(["meryl-streep", "viola-davis"]),
    );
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
