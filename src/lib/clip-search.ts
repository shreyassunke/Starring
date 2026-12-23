import { z } from "zod";
import type { Clip, Scene } from "./schema";

const API = "https://www.googleapis.com/youtube/v3";
const WEEK = 60 * 60 * 24 * 7;

/**
 * Studios, streamers, distributors and labels whose uploads may be played.
 * Matched by handle, which is unique on YouTube; channel names are not.
 */
const TRUSTED_HANDLES = new Set([
  "@movieclips",
  "@20thcenturystudios",
  "@aashirvadcinemasofficial",
  "@apinternational",
  "@ashutoshgowarikerproductions",
  "@ayngaraninternational",
  "@bhavanastudios",
  "@britishfilminstitute",
  "@dcofficial",
  "@filmigaane",
  "@focusfeatures",
  "@hbo",
  "@hbomax",
  "@madmanfilms",
  "@millenniumcinemas",
  "@millenniummovieclips",
  "@miramax",
  "@mubi",
  "@mxbyprimevideo",
  "@netflixindiaofficial",
  "@paramountmovies",
  "@primevideoin",
  "@pyramidtalkies",
  "@rajshritamil",
  "@redchilliesentertainment",
  "@shemaroo",
  "@utvmotionpictures",
  "@yrf",
]);

const NOT_A_SCENE =
  /\b(trailer|teaser|promo|making|behind the scenes|interview|reaction|review|deleted|audio|jukebox|full movie)\b/i;

const FILLER = new Set(["the", "and", "his", "her", "with", "you", "your", "scene", "from", "into"]);

export type Candidate = { youtubeId: string; title: string; handle: string };

/** Lowercase words without accents. Doubled letters collapse, so "Baashha" matches "Baasha". */
function words(text: string): string[] {
  return (
    text
      .replace(/&#?\w+;/g, "'")
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/['’]s?\b/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((w) => w.replace(/(\p{L})\1+/gu, "$1"));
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

async function get<T>(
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

/** Searches YouTube for a scene. Costs 101 of the 10,000 free daily quota units, cached for a week. */
export async function findClip(scene: Scene, actorName: string, key: string): Promise<Clip | null> {
  const { items } = await get(
    "search",
    {
      part: "snippet",
      type: "video",
      videoEmbeddable: "true",
      maxResults: "50",
      q: `${scene.film} ${scene.year} ${scene.title.replace(/["“”]/g, "")} ${actorName}`,
    },
    searchSchema,
    key,
  );
  if (items.length === 0) return null;

  const channelIds = [...new Set(items.map((i) => i.snippet.channelId))].sort();
  const channels = await get(
    "channels",
    { part: "snippet", maxResults: "50", id: channelIds.join(",") },
    channelsSchema,
    key,
  );
  const handles = new Map(channels.items.map((c) => [c.id, c.snippet.customUrl]));
  return pickClip(
    scene,
    items.map((i) => ({
      youtubeId: i.id.videoId,
      title: i.snippet.title,
      handle: handles.get(i.snippet.channelId) ?? "",
    })),
  );
}
