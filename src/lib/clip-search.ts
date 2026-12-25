import { z } from "zod";
import type { Clip, Scene } from "./schema";

const API = "https://www.googleapis.com/youtube/v3";
const WEEK = 60 * 60 * 24 * 7;

/**
 * Studios, streamers, distributors and labels whose uploads may be played.
 * Matched by handle, which is unique on YouTube; channel names are not.
 */
export const TRUSTED_HANDLES: ReadonlySet<string> = new Set([
  "@movieclips",
  "@20thcenturystudios",
  "@aashirvadcinemasofficial",
  "@apinternational",
  "@ashutoshgowarikerproductions",
  "@ayngaraninternational",
  "@bhavanastudios",
  "@britishfilminstitute",
  "@cjenmmovie",
  "@dcofficial",
  "@focusfeatures",
  "@geethaarts",
  "@goldminestelefilms",
  "@hbo",
  "@hbomax",
  "@lycaproductions",
  "@madmanfilms",
  "@matineenow",
  "@millenniumcinemas",
  "@millenniummovieclips",
  "@miramax",
  "@mubi",
  "@mxbyprimevideo",
  "@mythrimoviemakers",
  "@netflixindiaofficial",
  "@netflixjp",
  "@netflixkorea",
  "@paramountmovies",
  "@primevideoin",
  "@pyramidtalkies",
  "@rajshritamil",
  "@redchilliesentertainment",
  "@saregamamovies",
  "@shemaroo",
  "@showboxmovie",
  "@sribalajimovies",
  "@sunnxt",
  "@sureshproductions",
  "@utvmotionpictures",
  "@yrf",
]);

const NOT_A_SCENE =
  /\b(trailer|teaser|promo|making|behind the scenes|interview|reaction|review|deleted|audio|soundtrack|ost|title track|jukebox|full movie)\b/i;

const FILLER = new Set(["the", "and", "his", "her", "with", "you", "your", "scene", "from", "into"]);

/** Films are called these too, but channels write them in the title of any clip. One is named after a star. */
const IN_ANY_TITLE = new Set(["scene", "scenes", "climax", "comedy", "action", "love", "romance", "super", "mass", "movie", "film", "clip", "fight", "family", "mohanlal"]);

const ARTICLES = new Set(["the", "a", "an"]);

/** A shorter title is likelier to be an ordinary word, such as "Game", or a name, such as "Raja". */
const TELLING = 6;
/** What channels write beside a film's name, as in "Best scene from Jeet Hindi Movie". */
const BESIDE_A_FILM = new Set(words("movie film clip clips scene scenes iconic classic climax comedy action emotional romantic fight best full official dubbed hd 4k telugu tamil hindi malayalam kannada korean japanese फिल्म"));
const BEFORE_A_FILM = new Set(["from", "in", "of"]);

/** Whether an upload's title rules it out, such as a trailer. */
export const isNotAScene = (title: string) => NOT_A_SCENE.test(title);

const known = new Map<string, string[]>();
/** The same few films and actors are compared with a hundred thousand titles. */
function knownWords(text: string): string[] {
  const found = known.get(text) ?? words(text);
  known.set(text, found);
  return found;
}

export type FilmNames = { film: string; year: number; actorName: string };

/**
 * Reads an upload's title. The answer says whether it names a film, and whether it names the actor.
 * A film with a one-word title, such as "Black", also needs the year, or the actor and, if it is short, a place in the
 * title where a film's name goes: that word alone is in too many titles. "Drishyam 3" doesn't name "Drishyam", and "(2005)" doesn't name a film from 1980.
 *
 * `isAnother` is true when it has the film's words but can't be taken to mean that film.
 *
 * Hashtags help tell which film it is, but never say that the actor is in the clip: channels put the whole cast in the
 * hashtags of every clip.
 */
export function readClipTitle(title: string): (names: FilmNames) => { namesFilm: boolean; namesActor: boolean; isAnother: boolean } {
  const inOrder = words(title);
  const found = new Set(inOrder);
  const untagged = title.replace(/#\S+/g, " ");
  const outsideTags = new Set(words(untagged));
  const parts = title.split(/[|#:;,!?()[\]"“”•–—]|\s-+|-+\s/).map(words);
  const years = [...title.matchAll(/\(((?:19|20)\d\d)\b[^)]*\)/g)].map((m) => Number(m[1]));
  return ({ film, year, actorName }) => {
    const wanted = knownWords(film);
    if (!wanted.length || !wanted.every((w) => found.has(w))) return { namesFilm: false, namesActor: false, isAnother: false };
    const name = knownWords(actorName);
    // Every clip of "Eve" says "Eve", whoever is in it.
    const isInTitle = name.length === 1 && wanted.includes(name[0] ?? "");
    // Hashtags run a name together.
    const isNamed = !isInTitle && (name.every((w) => found.has(w)) || found.has(name.join("")));
    const last = wanted.at(-1) ?? "";
    const isSequel = inOrder.some(
      (w, i) => (inOrder[i - 1] === last && /^[2-9]$/.test(w)) || (w.startsWith(last) && /^[2-9]$/.test(w.slice(last.length))),
    );
    // Channels often give the year a film reached them, but a remake is further away than that.
    const isRemake = years.length > 0 && !years.some((y) => Math.abs(y - year) <= 2);
    const [word = ""] = wanted;
    // "Rebel" is a part of the title or stands beside "Movie" or the like. In "Rebel Star Prabhas" it is only a word. When
    // the actor is called that too, only a part of the title that says nothing else is the film.
    const isFilm = parts.some((part) => {
      const at = part.indexOf(word);
      if (at < 0 || part.every((w) => w === word)) return at === 0;
      if (name.includes(word)) return false;
      const [before, after] = [part[at - 1], part[at + 1]];
      return word.length >= TELLING || ((!before || BEFORE_A_FILM.has(before)) && (!after || BESIDE_A_FILM.has(after)));
    });
    const namesFilm = !isSequel && !isRemake && (new Set(wanted).size > 1 || (isNamed && isFilm && !IN_ANY_TITLE.has(word) && !ARTICLES.has(word)) || found.has(String(year)));
    // "The Peacock" and a Victoria can both be in a title about something else.
    const isClear = wanted.filter((w) => !ARTICLES.has(w)).length > 1 || found.has(String(year));
    const fullName = !isInTitle && name.every((w) => outsideTags.has(w));
    return { namesFilm, isAnother: !namesFilm, namesActor: fullName || (namesFilm && isClear && !wanted.includes(name[0] ?? "") && usesFirstName(untagged, name)) };
  };
}

/**
 * Whether a title calls someone by their first name alone, as in "Trouble for Tamannaah". Only a long name is telling
 * enough, and one beside another capital may be someone else: "Anushka Sharma" isn't Anushka Shetty, and "Simone Ashley"
 * isn't Ashley Tisdale.
 */
function usesFirstName(title: string, [first = "", ...rest]: string[]): boolean {
  if (first.length < 6 || !rest.length) return false;
  const inOrder = title.match(/[\p{L}\p{M}\p{N}'’]+|[^\s]/gu) ?? [];
  return inOrder.some((word, i) => words(word)[0] === first && ![inOrder[i - 1], inOrder[i + 1]].some((beside) => /^\p{Lu}/u.test(beside ?? "")));
}

export type Candidate = { youtubeId: string; title: string; handle: string };

/** The words that `readClipTitle` compares. */
export const wordsToMatch = knownWords;

/** Lowercase words without accents. Doubled letters collapse, so "Baashha" matches "Baasha", but not those of "II" and "III". */
function words(text: string): string[] {
  return (
    text
      .replace(/&#?\w+;/g, "'")
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/['’]s?\b/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((w) => (/^i+$/.test(w) ? w : w.replace(/(\p{L})\1+/gu, "$1")));
}

/**
 * The best trusted candidate. Its title has to name the film and share a word with the
 * scene's title, because a wrong scene is worse than no clip.
 */
export function pickClip(
  scene: Pick<Scene, "film" | "title" | "youtubeId">,
  candidates: Candidate[],
): Clip | null {
  const film = words(scene.film);
  const topic = words(scene.title).filter((w) => w.length > 2 && !FILLER.has(w) && !film.includes(w));
  let best: { score: number; youtubeId: string } | null = null;
  for (const { youtubeId, title, handle } of candidates) {
    if (youtubeId === scene.youtubeId) continue;
    if (!TRUSTED_HANDLES.has(handle.toLowerCase()) || NOT_A_SCENE.test(title)) continue;
    const found = new Set(words(title));
    if (!film.every((w) => found.has(w))) continue;
    const score = topic.filter((w) => found.has(w)).length;
    if (score > (best?.score ?? 0)) best = { score, youtubeId };
  }
  return best && { youtubeId: best.youtubeId, startSeconds: null };
}

const searchSchema = z.object({
  items: z.array(
    z.object({
      id: z.object({ videoId: z.string() }),
      snippet: z.object({ title: z.string(), channelId: z.string() }),
    }),
  ),
});

const channelsSchema = z.object({
  items: z
    .array(z.object({ id: z.string(), snippet: z.object({ customUrl: z.string().default("") }) }))
    .default([]),
});

/** Asks the YouTube Data API. */
export async function askYouTube<T>(
  path: string,
  params: Record<string, string>,
  schema: z.ZodType<T>,
  key: string,
): Promise<T> {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
    // A header rather than ?key=, so the key can't end up in a logged URL.
    headers: { "X-Goog-Api-Key": key },
    signal: AbortSignal.timeout(8000),
    next: { revalidate: WEEK },
  });
  if (!res.ok) throw new Error(`YouTube Data API ${path} answered ${res.status}`);
  return schema.parse(await res.json());
}

/** What YouTube finds, and the channel each video is from. One of the 100 searches it allows a day. */
export async function searchYouTube(q: string, key: string): Promise<Candidate[]> {
  const { items } = await askYouTube(
    "search",
    { part: "snippet", type: "video", videoEmbeddable: "true", maxResults: "50", q },
    searchSchema,
    key,
  );
  if (!items.length) return [];
  const channelIds = [...new Set(items.map((i) => i.snippet.channelId))].sort();
  const channels = await askYouTube(
    "channels",
    { part: "snippet", maxResults: "50", id: channelIds.join(",") },
    channelsSchema,
    key,
  );
  const handles = new Map(channels.items.map((c) => [c.id, c.snippet.customUrl]));
  return items.map((i) => ({ youtubeId: i.id.videoId, title: i.snippet.title, handle: handles.get(i.snippet.channelId) ?? "" }));
}

/** Searches YouTube for a scene. YouTube allows 100 searches a day, counted apart from other requests, so answers are kept for a week. */
export async function findClip(scene: Scene, actorName: string, key: string): Promise<Clip | null> {
  const q = `${scene.film} ${scene.year} ${scene.title.replace(/["“”]/g, "")} ${actorName}`;
  return pickClip(scene, await searchYouTube(q, key));
}
