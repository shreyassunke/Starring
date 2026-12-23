import { z } from "zod";
import { askYouTube, isNotAScene, readClipTitle } from "@/lib/clip-search";

/** What the scene tools ask YouTube. Listing uploads and checking videos cost 1 unit per 50, out of 10,000 a day. */

export type Upload = { youtubeId: string; title: string };
export type WantedFilm = { filmId: string; film: string; year: number };

/** A clip that may show one of an actor's scenes, for a person to judge. */
export const candidateSchema = z.object({
  youtubeId: z.string().regex(/^[\w-]{11}$/),
  filmId: z.string(),
  film: z.string(),
  year: z.number().int(),
  foundBy: z.enum(["TMDB", "YouTube"]),
  /** YouTube's words, shown only while reviewing and deleted within 30 days. */
  videoTitle: z.string(),
  channel: z.string(),
  seconds: z.number(),
  namesActor: z.boolean(),
  /** Two-letter country codes. Null means it plays everywhere. */
  onlyIn: z.array(z.string()).nullable(),
  blockedIn: z.array(z.string()),
});
export type Candidate = z.infer<typeof candidateSchema>;

export type Video = {
  title: string;
  channel: string;
  seconds: number;
  isPublic: boolean;
  embeddable: boolean;
  madeForKids: boolean;
  onlyIn: string[] | null;
  blockedIn: string[];
};

const channelSchema = z.object({
  items: z.array(z.object({ contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string() }) }) })).default([]),
});
const uploadsSchema = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(z.object({ snippet: z.object({ title: z.string(), resourceId: z.object({ videoId: z.string() }) }) })),
});
const videosSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      snippet: z.object({ title: z.string(), channelTitle: z.string() }),
      contentDetails: z.object({
        duration: z.string(),
        regionRestriction: z.object({ allowed: z.array(z.string()).optional(), blocked: z.array(z.string()).optional() }).optional(),
      }),
      status: z.object({ privacyStatus: z.string(), embeddable: z.boolean(), madeForKids: z.boolean().default(false) }),
    }),
  ),
});

/** A channel's newest uploads, at most `pages` × 50. Empty if the channel is gone. */
export async function listUploads(handle: string, key: string, pages: number): Promise<Upload[]> {
  const { items } = await askYouTube("channels", { part: "contentDetails", forHandle: handle }, channelSchema, key);
  const playlistId = items[0]?.contentDetails.relatedPlaylists.uploads;
  if (!playlistId) return [];
  const uploads: Upload[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < pages; page++) {
    const answer = await askYouTube(
      "playlistItems",
      { part: "snippet", playlistId, maxResults: "50", ...(pageToken && { pageToken }) },
      uploadsSchema,
      key,
    );
    uploads.push(...answer.items.map(({ snippet }) => ({ youtubeId: snippet.resourceId.videoId, title: snippet.title })));
    pageToken = answer.nextPageToken;
    if (!pageToken) break;
  }
  return uploads;
}

/** Reads "PT1H2M3S". */
function secondsIn(duration: string): number {
  const m = duration.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  const [days, hours, minutes, seconds] = [1, 2, 3, 4].map((i) => Number(m?.[i] ?? 0)) as [number, number, number, number];
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
}

/** What YouTube knows about each video. Removed ones are missing. */
export async function loadVideos(ids: string[], key: string): Promise<Map<string, Video>> {
  const found = new Map<string, Video>();
  for (let i = 0; i < ids.length; i += 50) {
    const { items } = await askYouTube(
      "videos",
      { part: "snippet,contentDetails,status", maxResults: "50", id: ids.slice(i, i + 50).join(",") },
      videosSchema,
      key,
    );
    for (const { id, snippet, contentDetails, status } of items) {
      found.set(id, {
        title: snippet.title,
        channel: snippet.channelTitle,
        seconds: secondsIn(contentDetails.duration),
        isPublic: status.privacyStatus !== "private",
        embeddable: status.embeddable,
        madeForKids: status.madeForKids,
        onlyIn: contentDetails.regionRestriction?.allowed ?? null,
        blockedIn: contentDetails.regionRestriction?.blocked ?? [],
      });
    }
  }
  return found;
}

/**
 * Uploads whose titles name one of the films, and aren't trailers and the like. `others` are the
 * actor's remaining films, so that a clip of one of those isn't taken for one of these.
 */
export function matchUploads(uploads: Upload[], films: WantedFilm[], actorName: string, others: WantedFilm[] = []): (WantedFilm & Upload)[] {
  return uploads.flatMap((upload) => {
    if (isNotAScene(upload.title)) return [];
    const read = readClipTitle(upload.title);
    const named = (list: WantedFilm[]) => list.filter(({ film, year }) => read({ film, year, actorName }).namesFilm);
    const matches = named(films);
    if (!matches.length) return [];
    // A clip of "Marakkar: Lion of the Sea" also names "Marakkar". The longest title is the right one.
    const best = [...matches, ...named(others)].sort((a, b) => b.film.length - a.film.length)[0];
    return best && films.includes(best) ? [{ ...best, ...upload }] : [];
  });
}

const LONGEST_SCENE = 15 * 60;
/** We want 4 or 5 scenes for each actor, so nobody needs to watch 90 clips of one film. */
const MOST_PER_FILM = 8;
const isSong = (title: string) => /\b(song|lyrical|lyrics?)\b/i.test(title);

/**
 * Drops what can't be shown. A film's best clips name the actor, play everywhere and aren't songs.
 * Films take turns, so that a reviewer can stop early and still have seen a mix.
 */
export function rankCandidates(
  found: (WantedFilm & { youtubeId: string; foundBy: Candidate["foundBy"] })[],
  videos: Map<string, Video>,
  actorName: string,
): Candidate[] {
  const seen = new Set<string>();
  const score = (c: Candidate) => Number(c.namesActor) * 4 + Number(!c.onlyIn) * 2 - Number(isSong(c.videoTitle)) * 8;
  const usable = found
    .flatMap(({ youtubeId, foundBy, filmId, film, year }): Candidate[] => {
      const video = videos.get(youtubeId);
      if (!video || seen.has(youtubeId)) return [];
      seen.add(youtubeId);
      const { title, channel, seconds, onlyIn, blockedIn } = video;
      if (!video.isPublic || !video.embeddable || video.madeForKids) return [];
      if (seconds < 10 || seconds > LONGEST_SCENE || isNotAScene(title)) return [];
      const { namesActor } = readClipTitle(title)({ film, year, actorName });
      return [{ youtubeId, filmId, film, year, foundBy, videoTitle: title, channel, seconds, namesActor, onlyIn, blockedIn }];
    })
    .sort((a, b) => score(b) - score(a));
  const byFilm = Map.groupBy(usable, (c) => c.filmId);
  const order = [...new Set(found.map((f) => f.filmId))];
  return Array.from({ length: MOST_PER_FILM }, (_, turn) => order.flatMap((id) => byFilm.get(id)?.[turn] ?? [])).flat();
}

/** Why a scene's clip needs attention, in words for whoever looks after the collection. */
export function clipProblems(video: Video | undefined): string[] {
  if (!video) return ["removed from YouTube"];
  return [
    ...(video.isPublic ? [] : ["private"]),
    ...(video.embeddable ? [] : ["can’t be embedded"]),
    ...(video.madeForKids ? ["made for kids, so tracking must be off"] : []),
    ...(video.onlyIn ? [`plays only in ${video.onlyIn.length} ${video.onlyIn.length === 1 ? "country" : "countries"}`] : []),
    ...(video.blockedIn.length ? [`blocked in ${video.blockedIn.length} ${video.blockedIn.length === 1 ? "country" : "countries"}`] : []),
  ];
}
