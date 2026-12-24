import { describe, expect, it } from "vitest";
import { NO_BIO, type Person } from "@/lib/catalogue";
import { actorSchema, sceneSchema } from "@/lib/schema";
import { readClipTitle } from "@/lib/clip-search";
import { type Candidate, type Video, clipProblems, matchUploads, rankCandidates } from "./clip-finder";
import { type Approval, type SharedFiles, approveClip, loadShared } from "./review";

const drishyam = { filmId: "Q1", film: "Drishyam", year: 2013 };
const black = { filmId: "Q2", film: "Black", year: 2005 };
const video = (over: Partial<Video> = {}): Video => ({
  title: "Drishyam Movie Scene | Mohanlal",
  description: "",
  channel: "Aashirvad Cinemas",
  seconds: 120,
  isPublic: true,
  embeddable: true,
  madeForKids: false,
  onlyIn: null,
  blockedIn: [],
  format: "horizontal",
  ...over,
});

describe("matching uploads to films", () => {
  const match = (title: string, films = [drishyam, black]) =>
    matchUploads([{ youtubeId: "aaaaaaaaaaa", title }], films, "Mohanlal").map((m) => m.film);

  it("finds the film a title names", () => {
    expect(match("Drishyam Movie Scene | Mohanlal | Jeethu Joseph")).toEqual(["Drishyam"]);
    expect(match("Malayalam Movie Scene | Mohanlal")).toEqual([]);
  });
  it("needs the actor or the year too when the film is one word", () => {
    expect(match("Men in Black - The Noisy Cricket")).toEqual([]);
    expect(match("Black (2005) - The Fountain")).toEqual(["Black"]);
  });
  it("doesn't take a sequel for the original", () => {
    const second = { filmId: "Q3", film: "Drishyam 2", year: 2021 };
    expect(match("Drishyam 2 | Mohanlal | The Interrogation", [drishyam, second])).toEqual(["Drishyam 2"]);
    expect(match("Drishyam 3 - Mohanlal's Entry")).toEqual([]);
    expect(match("#Drishyam | #Mohanlal | #Drishyam3")).toEqual([]);
  });
  it.each(["Trailer", "Original Soundtrack", "OST", "Title Track Video", "Interview"])("refuses a %s", (kind) =>
    expect(match(`Drishyam - ${kind} | Mohanlal`)).toEqual([]),
  );
});

describe("telling whether a title names an actor", () => {
  const names = (title: string, actorName: string) => readClipTitle(title)({ film: "Baahubali: The Beginning", year: 2015, actorName }).namesActor;

  it.each([
    ["Prabhas SPARKS Trouble for Tamannaah | Baahubali: The Beginning", "Tamannaah Bhatia", true],
    // Channels put the whole cast in the hashtags of every clip, whoever is in it.
    ["Watch full video | Baahubali The Beginning Scenes - #prabhas #tamannaahbhatia", "Tamannaah Bhatia", false],
    ["Baahubali The Beginning Scenes #Tamannaah #Bhatia", "Tamannaah Bhatia", false],
    ["Tamannaah Bhatia in Baahubali The Beginning #tamannaahbhatia #prabhas", "Tamannaah Bhatia", true],
    ["Baahubali: The Beginning | Anushka Sharma visits the set", "Anushka Shetty", false],
    ["Baahubali: The Beginning | Vijay at his best", "Vijay Sethupathi", false],
    ["Baahubali | Tamannaah's big moment", "Tamannaah Bhatia", false],
    ["Baahubali: The Beginning | Prabhas", "Tamannaah Bhatia", false],
  ])("%s: %s, %s", (title, actor, expected) => expect(names(title, actor)).toBe(expected));
});

describe("choosing what to review", () => {
  const found = (n: number, film = drishyam) => ({ ...film, youtubeId: `clip${String(n).padStart(7, "0")}`, foundBy: "YouTube" as const });
  const rank = (items: ReturnType<typeof found>[], videos: Record<string, Video>) =>
    rankCandidates(items, new Map(Object.entries(videos)), "Mohanlal").map((c) => c.youtubeId);

  it.each([
    ["private", { isPublic: false }],
    ["not embeddable", { embeddable: false }],
    ["made for kids", { madeForKids: true }],
    ["a whole film", { seconds: 7200 }],
  ])("drops a clip that is %s", (_, over) => {
    expect(rank([found(1)], { clip0000001: video(over) })).toEqual([]);
    expect(rank([found(1)], {})).toEqual([]);
  });
  it("prefers clips that play everywhere, and lists each once", () => {
    const videos = { clip0000001: video({ onlyIn: ["US"] }), clip0000002: video() };
    expect(rank([found(1), found(2), found(1)], videos)).toEqual(["clip0000002", "clip0000001"]);
  });
  it("mixes films, and keeps a few clips from each", () => {
    const items = [...Array.from({ length: 30 }, (_, i) => found(i)), found(99, black)];
    const videos = Object.fromEntries(items.map((i) => [i.youtubeId, video()]));
    const ranked = rank(items, videos);
    expect(ranked.slice(0, 2)).toEqual(["clip0000000", "clip0000099"]);
    expect(ranked).toHaveLength(9);
  });
});

describe("checking clips", () => {
  it("says what is wrong, and nothing when a clip is fine", () => {
    expect(clipProblems(video())).toEqual([]);
    expect(clipProblems(undefined)).toEqual(["removed from YouTube"]);
    expect(clipProblems(video({ embeddable: false, onlyIn: ["KR"], blockedIn: ["DE", "FR"], madeForKids: true }))).toEqual([
      "can’t be embedded",
      "made for kids, so tracking must be off",
      "plays only in 1 country",
      "blocked in 2 countries",
    ]);
  });
});

describe("approving a clip", () => {
  const candidate: Candidate = {
    ...drishyam,
    filmId: "Q13111257",
    youtubeId: "aaaaaaaaaaa",
    foundBy: "YouTube",
    videoTitle: "YouTube's own title",
    channel: "Aashirvad Cinemas",
    seconds: 120,
    namesActor: true,
    namesRole: false,
    isPromo: false,
    onlyIn: null,
    blockedIn: [],
    format: "horizontal",
  };
  const person: Person = {
    id: "Q2050534",
    slug: "mohanlal",
    name: "Mohanlal",
    regions: ["Malayalam"],
    tmdbId: null,
    portraitPath: "/commons/A.jpg",
    photo: { file: "A.jpg", author: "Someone", license: "CC0", licenseUrl: null, source: "https://commons.wikimedia.org/wiki/File:A.jpg" },
    bio: NO_BIO,
    films: [],
    awards: [],
    clips: [],
    pictures: [],
    checkedOn: "2026-12-23",
  };
  const newcomer: Person = { ...person, id: "Q55", slug: "tovino-thomas", name: "Tovino Thomas" };
  const approval: Approval = {
    youtubeId: candidate.youtubeId,
    actorSlug: "mohanlal",
    sceneId: null,
    title: "The confession that isn’t",
    why: "",
    tagline: "",
    startSeconds: 12,
    format: "horizontal",
  };
  const valid = (files: SharedFiles) => {
    files.actors.forEach((a) => actorSchema.parse(a));
    files.scenes.forEach((s) => sceneSchema.parse(s));
    expect(new Set(files.scenes.map((s) => s.id)).size).toBe(files.scenes.length);
  };

  it("adds one valid scene in our words, and nothing the second time", async () => {
    const before = await loadShared();
    const after = approveClip(before, candidate, person, approval);
    valid(after);
    expect(after.scenes).toHaveLength(before.scenes.length + 1);
    const scene = after.scenes.at(-1)!;
    expect(scene).toMatchObject({ actorId: "mohanlal", film: "Drishyam", year: 2013, title: approval.title, startSeconds: 12 });
    expect(after["scene-films"][scene.id]).toBe("Q13111257");
    expect(after.actors).toBe(before.actors);
    expect(JSON.stringify(after)).not.toContain(candidate.videoTitle);
    expect(approveClip(after, candidate, person, approval)).toBe(after);
  });
  it("gives a scene without a clip its clip, and leaves its words alone", async () => {
    const before = await loadShared();
    const original = { ...before.scenes[0]!, id: "s900", youtubeId: null };
    const files = { ...before, scenes: [original], "scene-films": { s900: candidate.filmId } };
    const after = approveClip(files, candidate, person, { ...approval, sceneId: "s900", title: "" });
    expect(after.scenes).toEqual([{ ...original, youtubeId: candidate.youtubeId, startSeconds: 12 }]);
    const other = { ...files, "scene-films": { s900: "Q999" } };
    expect(() => approveClip(other, candidate, person, { ...approval, sceneId: "s900" })).toThrow(/different film/);
  });
  it("brings in a new actor with a credited photo, once they have a tagline", async () => {
    const before = await loadShared();
    expect(() => approveClip(before, candidate, newcomer, approval)).toThrow(/tagline/);
    const after = approveClip(before, candidate, newcomer, { ...approval, tagline: "Quietly everywhere." });
    valid(after);
    expect(after.actors.at(-1)).toMatchObject({ id: "tovino-thomas", tagline: "Quietly everywhere.", portraitPath: "/commons/A.jpg" });
    expect(after["seed-people"]["tovino-thomas"]).toBe("Q55");
    expect(after["portrait-credits"]["tovino-thomas"]).toMatchObject({ author: "Someone", license: "CC0" });
  });
  it("needs a title for a new scene", async () => {
    const before = await loadShared();
    expect(() => approveClip(before, candidate, person, { ...approval, title: "" })).toThrow(/title/);
  });
});
