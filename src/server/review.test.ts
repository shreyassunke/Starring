import { describe, expect, it } from "vitest";
import { NO_BIO, type Person } from "@/lib/catalogue";
import { actorSchema, sceneSchema } from "@/lib/schema";
import { readClipTitle } from "@/lib/clip-search";
import blockedClips from "../../data/blocked-clips.json";
import { type Candidate, type ClipTarget, type Video, clipProblems, clipsAmong, findVideosOf, indexUploads, matchUploads, rankCandidates } from "./clip-finder";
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

describe("telling films and people apart", () => {
  const found = (title: string, film: string, year: number, actorName: string) =>
    matchUploads([{ youtubeId: "aaaaaaaaaaa", title }], [{ filmId: "Q1", film, year }], actorName).length > 0;
  const names = (title: string, film: string, year: number, actorName: string) => readClipTitle(title)({ film, year, actorName }).namesActor;

  it("doesn't take a remake for the original, but allows for a late release", () => {
    expect(found("Pride & Prejudice (2005) - The Dance | Keira Knightley", "Pride and Prejudice", 1980, "Elizabeth Garvie")).toBe(false);
    expect(found("Scary Movie (2026) 4K - The Fight | Regina Hall", "Scary Movie", 2000, "Regina Hall")).toBe(false);
    expect(found("Americana (2025) 4K - Halsey Gets Away", "Americana", 2023, "Halsey")).toBe(true);
    expect(found("Pride & Prejudice (2005 Movie) - The Dance", "Pride & Prejudice", 2005, "Keira Knightley")).toBe(true);
  });
  it("knows a second part from a third", () => {
    expect(found("Halloween III | The Mask Factory", "Halloween II", 1981, "Jamie Lee Curtis")).toBe(false);
    expect(found("Halloween II | The Hospital", "Halloween II", 1981, "Jamie Lee Curtis")).toBe(true);
  });
  it("wants the year of a film named after what every title says", () => {
    expect(found("Drishyam Climax Scene | Mohanlal", "Scene", 2026, "Mohanlal")).toBe(false);
    expect(found("Kaala Climax Scene | Rajinikanth", "Climax", 2026, "Rajinikanth")).toBe(false);
    expect(found("Climax (2026) | Rajinikanth", "Climax", 2026, "Rajinikanth")).toBe(true);
  });
  it("doesn't take a film's title for the actor of the same name", () => {
    expect(found("ANEMONE - Official Clip", "Anémone", 1968, "Anémone")).toBe(false);
    expect(names("I'll be with you till the end | Cold War", "Be with You", 2004, "You")).toBe(false);
    expect(names("Being John Malkovich | The Portal", "Being John Malkovich", 1999, "John Malkovich")).toBe(true);
  });
  it("wants more than a first name when only one word names the film", () => {
    expect(names("Welcome to the Peacock Throne | Victoria & Abdul", "The Peacock", 2023, "Victoria Carling")).toBe(false);
    expect(names("Renata and Gordon Fight in the Car", "The inn", 1983, "Renata Berger")).toBe(false);
    expect(names("The Peacock (2023) | Victoria | The Throne", "The Peacock", 2023, "Victoria Carling")).toBe(true);
    expect(names("The Peacock | Victoria Carling", "The Peacock", 2023, "Victoria Carling")).toBe(true);
  });
  it.each([
    // Titles where the word is somebody's name, or an ordinary word.
    ["The Chase | Kabir | Attam Dinesh", "Attam", "Attam Dinesh", false],
    ["Attam | The Audition | Attam Dinesh", "Attam", "Attam Dinesh", true],
    ["Vennela Kishore Comedy | Rangam Movie Scenes", "Vennela", "Vennela Kishore", false],
    ["The Chase | Rangam Movie Scene | Allu Arjun, Prakash Raj", "Arjun", "Prakash Raj", false],
    ["The Mind Game Begins | Rangam | Shriya Saran", "Game", "Shriya Saran", false],
    ["The Best Servant | Rangam Movie Scenes | Suman", "Thee", "Suman", false],
    ["Rebel Star Prabhas at His Best", "Rebel", "Prabhas", false],
    ["Comedy King Brahmanandam", "King", "Brahmanandam", false],
    ["Naran Climax Scene | Mohanlal | Sidhique", "Mohanlal", "Sidhique", false],
    // Titles where it is the film.
    ["The Chase - Miruthan | Lakshmi Menon", "Miruthan", "Lakshmi Menon", true],
    ["Naayak Best Action Scene | Ram Charan", "Naayak", "Ram Charan", true],
    ["Funny scene from Bharosa | Asha Parekh", "Bharosa", "Asha Parekh", true],
    ["Chori Chori | The Train | Raj Kapoor", "Chori Chori", "Raj Kapoor", true],
    ["Mirzapur S1 Finale | Ali Fazal", "Mirzapur", "Ali Fazal", true],
    ["Climax Scene Of LUCK | Imran Khan", "Luck", "Imran Khan", true],
    ["Rambha Entry Scene From Ganesh Telugu Movie HD || Rambha", "Ganesh", "Rambha", true],
    ["Rebel - Movie CLIP - The Fight", "Rebel", "Prabhas", false],
    ["Rebel - Movie CLIP - Prabhas Fights", "Rebel", "Prabhas", true],
    ["Asha at Work #Charulatha #shorts | Priyamani", "Charulatha", "Priyamani", true],
  ])("reads \"%s\" for the film %s, with %s: %s", (title, film, actor, expected) => expect(found(title, film, 1999, actor)).toBe(expected));
  it("wants more than one word said twice", () => {
    expect(found("Investigation Scene | Joseph Movie | Joju George", "Movie Movie", 1978, "George Burns")).toBe(false);
  });
  it("doesn't take a character, a film's title or someone's surname for an actor's first name", () => {
    expect(names("The Tower Scene | Richard III", "Richard III", 2008, "Richard Brake")).toBe(false);
    expect(names("Halloween Ends - Laurie Kills Michael", "Halloween Ends", 2022, "Michael O'Leary")).toBe(false);
    expect(names("First Dates ft. Simone Ashley | Picture This", "Picture This", 2008, "Ashley Tisdale")).toBe(false);
    expect(names("Chinna Mappilai 4K | Prabhu | Revathi", "Chinna Mappilai", 1993, "Prabhu Ganesan")).toBe(true);
    expect(names("Trouble for Tamannaah | Babli Bouncer", "Babli Bouncer", 2022, "Tamannaah Bhatia")).toBe(true);
  });
});

describe("matching uploads for thousands of actors", () => {
  const films = [
    drishyam,
    { filmId: "Q3", film: "Drishyam 2", year: 2021 },
    black,
    { filmId: "Q4", film: "Marakkar", year: 1999 },
    { filmId: "Q5", film: "Marakkar: Lion of the Sea", year: 2021 },
    { filmId: "Q6", film: "Baashha", year: 1995 },
    { filmId: "Q7", film: "2.0", year: 2018 },
    { filmId: "Q8", film: "The Sea", year: 2005 },
    { filmId: "Q9", film: "The Sea", year: 2013 },
  ];

  it("finds exactly what reading every title finds", () => {
    // Titles in our own words, because YouTube's may not be kept. Always the same 6,000.
    const parts = ["Drishyam", "drishyam2", "Drishyam 3", "#Drishyam", "Black", "Men in Black", "2005", "2013", "Marakkar", "Lion of the Sea", "The Sea", "Baasha", "2 0", "2018", "1995", "Mohanlal", "#mohanlal", "Mohan Lal's best", "Kajal Aggarwal", "#kajalagarwal", "Kajal", "Trailer", "Movie Scene", "|", "Song"];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const uploads = Array.from({ length: 6000 }, (_, i) => ({ youtubeId: `u${i}`, title: Array.from({ length: 1 + next(5) }, () => parts[next(parts.length)]).join(" ") }));
    const index = indexUploads(uploads);
    let found = 0;
    for (const actor of ["Mohanlal", "Kajal Aggarwal", "Nobody Known"]) {
      for (const list of [films, films.toReversed(), films.slice(3, 6)]) {
        const slow = matchUploads(uploads, list, actor);
        expect(index.match(list, actor)).toEqual(slow);
        found += slow.length;
      }
    }
    expect(found).toBeGreaterThan(5000);
  });

  const clip = (youtubeId: string, film = "Drishyam", year = 2013) => ({ youtubeId, film, year, format: "horizontal" as const });
  const target = (clips: ClipTarget["clips"] = [], name = "Mohanlal"): ClipTarget => ({
    slug: "mohanlal",
    name,
    clips,
    films: [drishyam, black].map((f) => ({ id: f.filmId, title: f.film, year: f.year, role: "Georgekutty", kind: "film", tmdbId: 1 })),
  });
  const look = (who: ClipTarget, titles: Record<string, string>, official: Record<string, string[]> = {}) =>
    findVideosOf(who, { index: indexUploads(Object.entries(titles).map(([youtubeId, title]) => ({ youtubeId, title }))), official: new Map(Object.entries(official)) });
  const settle = (who: ClipTarget, videos: Record<string, Video | null>, titles: Record<string, string> = {}, official: Record<string, string[]> = {}) =>
    clipsAmong(look(who, titles, official), new Map(Object.entries(videos)), who.name);

  it("gives each of a film's cast only the clips that name them", () => {
    const titles = { aaaaaaaaaaa: "Drishyam 2013 | Mohanlal", bbbbbbbbbbb: "Drishyam 2013 | Meena" };
    const videos = { aaaaaaaaaaa: video({ title: titles.aaaaaaaaaaa }), bbbbbbbbbbb: video({ title: titles.bbbbbbbbbbb }), ccccccccccc: video({ title: "The Confession", description: "Georgekutty (Mohanlal) explains." }) };
    expect(settle(target(), videos, titles, { Q1: ["ccccccccccc"] })).toEqual([clip("ccccccccccc"), clip("aaaaaaaaaaa")]);
    expect(settle(target([], "Meena"), videos, titles, { Q1: ["ccccccccccc"] })).toEqual([clip("bbbbbbbbbbb")]);
  });
  it("keeps a saved clip that no list has any more, even of a film since renamed", () => {
    const saved = [clip("aaaaaaaaaaa"), clip("bbbbbbbbbbb", "Drushyam", 2013)];
    expect(settle(target(saved), { aaaaaaaaaaa: video(), bbbbbbbbbbb: video({ title: "Drushyam Scene | Mohanlal" }) })).toEqual(saved);
  });
  it("drops a saved clip whose title names another version of the film, unless TMDB lists it", () => {
    const remake = { aaaaaaaaaaa: video({ title: "Drishyam (2022) - The Confession | Mohanlal" }) };
    expect(settle(target([clip("aaaaaaaaaaa")]), remake)).toEqual([]);
    expect(settle(target([clip("aaaaaaaaaaa")]), remake, {}, { Q1: ["aaaaaaaaaaa"] })).toEqual([clip("aaaaaaaaaaa")]);
  });
  it("drops a saved clip that is gone, and stops when nobody could ask", () => {
    const saved = [clip("aaaaaaaaaaa"), clip("bbbbbbbbbbb")];
    expect(settle(target(saved), { aaaaaaaaaaa: null, bbbbbbbbbbb: video() })).toEqual([clip("bbbbbbbbbbb")]);
    expect(settle(target(saved), { aaaaaaaaaaa: video({ isPublic: false }), bbbbbbbbbbb: video() })).toEqual([clip("bbbbbbbbbbb")]);
    expect(() => settle(target(saved), { bbbbbbbbbbb: video() })).toThrow("hasn't been asked about aaaaaaaaaaa");
  });
  it("never saves a clip a person ruled out, saved before or found again", () => {
    const blocked = Object.keys(blockedClips)[0]!;
    expect(settle(target([clip(blocked)]), { [blocked]: video() }, { [blocked]: "Drishyam 2013 | Mohanlal" })).toEqual([]);
  });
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
