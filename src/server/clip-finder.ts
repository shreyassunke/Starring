import { z } from "zod";
import blockedClips from "../../data/blocked-clips.json";
import type { FilmCredit, Person } from "@/lib/catalogue";
import { TRUSTED_HANDLES, askYouTube, isNotAScene, readClipTitle, searchYouTube, wordsToMatch } from "@/lib/clip-search";
import { FORMATS, type FoundClip } from "@/lib/schema";
import { findOfficialClips } from "./tmdb";

/** What the scene tools ask YouTube. Listing uploads and checking videos cost 1 unit per 50, out of 10,000 a day. */

export type Upload = { youtubeId: string; title: string };
/** `role` is who the actor plays in it, when anyone knows. */
export type WantedFilm = { filmId: string; film: string; year: number; role?: string | null };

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
  /** The description says who they play in it, which only a scene's does. */
  namesRole: z.boolean().default(false),
  /** The description says it is an interview, or from before the film came out. */
  isPromo: z.boolean().default(false),
  /** Two-letter country codes. Null means it plays everywhere. */
  onlyIn: z.array(z.string()).nullable(),
  blockedIn: z.array(z.string()),
  format: z.enum(FORMATS).default("horizontal"),
});
export type Candidate = z.infer<typeof candidateSchema>;

export const videoSchema = z.object({
  title: z.string(),
  /** Only how it opens, which is enough for what a video is about. After that come links to trailers and other videos. */
  description: z.string(),
  channel: z.string(),
  seconds: z.number(),
  isPublic: z.boolean(),
  embeddable: z.boolean(),
  madeForKids: z.boolean(),
  onlyIn: z.array(z.string()).nullable(),
  blockedIn: z.array(z.string()),
  format: z.enum(FORMATS),
});
export type Video = z.infer<typeof videoSchema>;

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
      snippet: z.object({ title: z.string(), channelTitle: z.string(), description: z.string().default("") }),
      contentDetails: z.object({
        duration: z.string(),
        regionRestriction: z.object({ allowed: z.array(z.string()).optional(), blocked: z.array(z.string()).optional() }).optional(),
      }),
      status: z.object({ privacyStatus: z.string(), embeddable: z.boolean(), madeForKids: z.boolean().default(false) }),
      /** How big its player would be, given the height we ask about. */
      player: z.object({ embedWidth: z.coerce.number().optional(), embedHeight: z.coerce.number().optional() }).default({}),
    }),
  ),
});

const OPENING = 300;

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
      { part: "snippet,contentDetails,status,player", maxHeight: "720", maxResults: "50", id: ids.slice(i, i + 50).join(",") },
      videosSchema,
      key,
    );
    for (const { id, snippet, contentDetails, status, player } of items) {
      found.set(id, {
        title: snippet.title,
        description: snippet.description.slice(0, OPENING),
        channel: snippet.channelTitle,
        seconds: secondsIn(contentDetails.duration),
        isPublic: status.privacyStatus !== "private",
        embeddable: status.embeddable,
        madeForKids: status.madeForKids,
        onlyIn: contentDetails.regionRestriction?.allowed ?? null,
        blockedIn: contentDetails.regionRestriction?.blocked ?? [],
        format: (player.embedHeight ?? 0) > (player.embedWidth ?? 0) ? "vertical" : "horizontal",
      });
    }
  }
  return found;
}

const readTitles = new WeakMap<Upload, ReturnType<typeof readClipTitle>>();

/**
 * Uploads whose titles name one of the films, and aren't trailers and the like. `others` are the
 * actor's remaining films, so that a clip of one of those isn't taken for one of these.
 */
export function matchUploads(uploads: Upload[], films: WantedFilm[], actorName: string, others: WantedFilm[] = []): (WantedFilm & Upload)[] {
  return uploads.flatMap((upload) => {
    const film = filmNamedBy(upload, films, actorName, others);
    return film ? [{ ...film, ...upload }] : [];
  });
}

function filmNamedBy(upload: Upload, films: WantedFilm[], actorName: string, others: WantedFilm[] = []): WantedFilm | null {
  if (isNotAScene(upload.title)) return null;
  // Splitting a hundred thousand titles into words takes seconds, so it is done once and not for each actor.
  const read = readTitles.get(upload) ?? readClipTitle(upload.title);
  readTitles.set(upload, read);
  const named = (list: WantedFilm[]) => list.filter(({ film, year }) => read({ film, year, actorName }).namesFilm);
  const matches = named(films);
  if (!matches.length) return null;
  // A clip of "Marakkar: Lion of the Sea" also names "Marakkar". The longest title is the right one.
  const best = [...matches, ...named(others)].sort((a, b) => b.film.length - a.film.length)[0];
  return best && films.includes(best) ? best : null;
}

/**
 * Finds what `matchUploads` finds, for thousands of actors. It looks up each film's words once and shares the answer
 * with the whole cast, where `matchUploads` reads every title for every actor.
 */
export function indexUploads(uploads: Upload[]) {
  const byWord = new Map<string, number[]>();
  for (const [at, { title }] of uploads.entries()) {
    if (isNotAScene(title)) continue;
    for (const word of new Set(wordsToMatch(title))) {
      const titles = byWord.get(word);
      if (titles) titles.push(at);
      else byWord.set(word, [at]);
    }
  }
  /** The titles with every one of these words. */
  const withAll = (words: string[]): number[] => {
    const lists = words.map((word) => byWord.get(word) ?? []).sort((a, b) => a.length - b.length);
    return (lists[0] ?? []).filter((at) => lists.slice(1).every((list) => includesSorted(list, at)));
  };
  const known = new Map<string, number[]>();
  const once = (words: string[]) => {
    const key = words.join(" ");
    const found = known.get(key) ?? withAll(words);
    known.set(key, found);
    return found;
  };
  return {
    match(films: WantedFilm[], actorName: string): (WantedFilm & Upload)[] {
      const name = wordsToMatch(actorName);
      const namingActor = [...new Set([...withAll(name), ...withAll([name.join("")])])];
      const plausible = new Map<number, WantedFilm[]>();
      for (const film of films) {
        const words = wordsToMatch(film.film);
        const [word] = words;
        if (!word) continue;
        // One word is in too many titles, so `readClipTitle` wants the year or the actor beside it.
        const titles = words.length > 1 ? once(words) : new Set([...once([word, String(film.year)]), ...namingActor.filter((at) => includesSorted(byWord.get(word) ?? [], at))]);
        for (const at of titles) {
          const others = plausible.get(at);
          if (others) others.push(film);
          else plausible.set(at, [film]);
        }
      }
      return [...plausible]
        .sort(([a], [b]) => a - b)
        .flatMap(([at, likely]) => {
          const film = filmNamedBy(uploads[at]!, likely, actorName);
          return film ? [{ ...film, ...uploads[at]! }] : [];
        });
    },
  };
}
export type UploadIndex = ReturnType<typeof indexUploads>;

function includesSorted(list: number[], wanted: number): boolean {
  let [from, to] = [0, list.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (list[middle]! < wanted) from = middle + 1;
    else to = middle;
  }
  return list[from] === wanted;
}

const LONGEST_SCENE = 15 * 60;
/** We want 4 or 5 scenes for each actor, so nobody needs to watch 90 clips of one film. */
const MOST_PER_FILM = 8;
const PROMO = /\b(coming (?:soon|to|on|only)|premi(?:er|èr)es?|arriving|releas(?:es|ing) on|discuss(?:es|ing)?|interview|in conversation)\b/i;
/** Words in a cast list that don't name a character. */
const NOT_A_NAME = /^(himself|herself|themselves|special|guest|appearance|uncredited|voice|young|doctor|police|officer|inspector|captain|mother|father|sister|brother|dancer|cameo)$/i;

/** Whether a description names both the actor and who they play, as in "Lavanya (Tamannaah Bhatia)". */
function saysRole(opening: string, role: string | null | undefined, actorName: string): boolean {
  const names = (role?.match(/[\p{L}\p{M}]{4,}/gu) ?? []).filter((w) => !NOT_A_NAME.test(w));
  const text = opening.toLowerCase();
  return text.includes(actorName.toLowerCase()) && names.some((n) => new RegExp(`(?<!\\p{L})${n.toLowerCase()}(?!\\p{L})`, "u").test(text));
}
const isSong = (title: string) => /\b(song|lyrical|lyrics?)\b/i.test(title);

/** A video that may be from one of an actor's films, before YouTube is asked about it. */
export type FoundVideo = WantedFilm & { youtubeId: string; foundBy: Candidate["foundBy"] };

/**
 * Drops what can't be shown. A film's best clips name the actor, play everywhere and aren't songs.
 * Films take turns, so that a reviewer can stop early and still have seen a mix.
 */
export function rankCandidates(
  found: FoundVideo[],
  videos: ReadonlyMap<string, Video | null>,
  actorName: string,
): Candidate[] {
  const seen = new Set<string>();
  const score = (c: Candidate) =>
    Number(c.namesActor || c.namesRole) * 4 + Number(!c.onlyIn) * 2 + Number(/\bscenes?\b/i.test(c.videoTitle)) - Number(isSong(c.videoTitle)) * 8;
  const usable = found
    .flatMap(({ youtubeId, foundBy, filmId, film, year, role }): Candidate[] => {
      const video = videos.get(youtubeId);
      if (!video || seen.has(youtubeId)) return [];
      const { title, channel, seconds, onlyIn, blockedIn, format } = video;
      const { namesActor, isAnother } = readClipTitle(title)({ film, year, actorName });
      // One saved for the wrong film may still be found for the right one. TMDB knows better than a title.
      if (isAnother && foundBy === "YouTube") return [];
      seen.add(youtubeId);
      if (!video.isPublic || !video.embeddable || video.madeForKids) return [];
      if (seconds < 10 || seconds > LONGEST_SCENE || isNotAScene(title)) return [];
      const opening = video.description;
      const [namesRole, isPromo] = [saysRole(opening, role, actorName), PROMO.test(opening)];
      return [{ youtubeId, filmId, film, year, foundBy, videoTitle: title, channel, seconds, namesActor, namesRole, isPromo, onlyIn, blockedIn, format }];
    })
    .sort((a, b) => score(b) - score(a));
  const byFilm = Map.groupBy(usable, (c) => c.filmId);
  const order = [...new Set(found.map((f) => f.filmId))];
  return Array.from({ length: MOST_PER_FILM }, (_, turn) => order.flatMap((id) => byFilm.get(id)?.[turn] ?? [])).flat();
}

/** TMDB is asked film by film, so only about the best known. Uploads are matched to every film. */
const MOST_ASKED = 40;

type Keys = { youtube: string; tmdb?: string };

const dated = (films: Pick<FilmCredit, "id" | "title" | "year" | "role">[]) =>
  films.flatMap((f): WantedFilm[] => (f.year ? [{ filmId: f.id, film: f.title, year: f.year, role: f.role }] : []));

/**
 * Likely clips of `films`, from TMDB's lists of official videos and from `uploads`. Films keep the order given.
 * `skip` holds clips that were judged already.
 */
export async function findCandidates(
  person: Person,
  films: FilmCredit[],
  { uploads, keys, skip = new Set() }: { uploads: Upload[]; keys: Keys; skip?: ReadonlySet<string | null | undefined> },
): Promise<Candidate[]> {
  const wanted = dated(films);
  const chosen = new Set(films);
  const fromTmdb = await Promise.all(
    films.slice(0, MOST_ASKED).map(async (film) => {
      const [named] = dated([film]);
      if (!keys.tmdb || !film.tmdbId || !named) return [];
      try {
        const ids = await findOfficialClips({ kind: film.kind, tmdbId: film.tmdbId }, keys.tmdb);
        return ids.map((youtubeId) => ({ ...named, youtubeId, foundBy: "TMDB" as const }));
      } catch (error) {
        console.error(`TMDB has no videos for ${film.title}:`, error instanceof Error ? error.message : "failed");
        return [];
      }
    }),
  );
  const others = dated(person.films.filter((f) => !chosen.has(f)));
  const fromChannels = matchUploads(uploads, wanted, person.name, others).map((m) => ({ ...m, foundBy: "YouTube" as const }));
  const rankOf = new Map(films.map((f, i) => [f.id, i]));
  const found = [...fromTmdb.flat(), ...fromChannels]
    .filter((c) => !skip.has(c.youtubeId))
    .sort((a, b) => (rankOf.get(a.filmId) ?? 0) - (rankOf.get(b.filmId) ?? 0));
  const videos = await loadVideos([...new Set(found.map((c) => c.youtubeId))], keys.youtube);
  return rankCandidates(found, videos, person.name);
}

/** Uploads about someone, from the channels whose clips we may play. */
export async function searchTrusted(actorName: string, key: string): Promise<Upload[]> {
  const found = await searchYouTube(`${actorName} movie scene`, key);
  return found.filter((c) => TRUSTED_HANDLES.has(c.handle.toLowerCase())).map(({ youtubeId, title }) => ({ youtubeId, title }));
}

/** Whether a person ruled a clip out for everyone. */
export const isBlocked = (youtubeId: string) => youtubeId in blockedClips;

const MOST_CLIPS = 24;
const MOST_FROM_A_FILM = 4;
/** Channels of songs or interviews, by the name YouTube shows. Their titles seldom say so, and TMDB or a saved clip may still lead to them. */
const NOT_FILM_CHANNELS = new Set(["Shemaroo Filmi Gaane", "BFI"]);
/** Mostly speeches and events. Their scenes say so. */
const SAYS_SCENE = new Set(["Mythri Movie Makers"]);
/** In seconds. Anything shorter is usually an advert. */
const SHORTEST = 20;
/** Titles that name a film and an actor without being from the film. */
const ABOUT_A_FILM = /\b(talks?|appearances?|launch|event|watch now|streaming|coming soon|in (?:cinemas|theat(?:er|re)s)|lyric(?:s|al)?|stop motion|bts|poster|announcement|gets? candid|fans?|debates?|discuss(?:es)?|unfiltered|music video|bloopers|premiere|(?:press|success|thank you|thanksgiving|blockbuster|laughter)[\s-]*(?:conference|meet)|(?:success|blockbuster|mass) celebrations?|celebrations at|celebrating \d+|special (?:video|edit)|promos|promotional|team .* visit(?:s|ed)|hook step|tribute to|featurette|podcast|recap|q ?& ?a|is now playing|tv spot|first look|in conversation|(?:cast|audio) commentary|cast of|film festival|get to know|inside the (?:episode|series)|inside episode|on (?:his|her|their|being|playing|working|using|bringing|becoming)|in (?:his|her|their) own words|quiz|who said it|guess (?:that|the) (?:line|scene)|meet\W{0,2}n\W{0,2}greet|from director|action star|behind-the-scenes|on the sets? of|reacts? to|recommends|message from|hand-?picked|reminisces?|screen test|photoshoot|red carpet|public reactions?|mashup|compilation|top \d+)\b|\bspeech\b.*\b(?:meet|celebrations?|vijayotsavam|utsav|yuvagarjana|party|jathara)\b|\b(?:movie|film)\b(?: full| hd)*[\s|-]*part\s*\d|(?:^|\|)\s*\d+ years? of\b|& more\b|(?:&|w\/)(?: the)? cast\b|\bcast\s*(?:\||$)|\(video\)|(?:^|[\s|,(])@\w/i;

/**
 * The clips good enough to show with nobody checking them: a few from each film, films taking turns, best-known film
 * first. The title must name the actor, or the description who they play, because a film's other clips may not have
 * them in it. They must play in every country. `data/blocked-clips.json` lists those a person ruled out, and why.
 */
export function clipsToTrust(candidates: Candidate[]): FoundClip[] {
  const fromFilm = new Map<string, number>();
  const usable = candidates.filter((c) => {
    if (!c.namesActor && !c.namesRole) return false;
    if (c.isPromo || c.onlyIn || c.seconds < SHORTEST || ABOUT_A_FILM.test(c.videoTitle) || isSong(c.videoTitle) || NOT_FILM_CHANNELS.has(c.channel) || (SAYS_SCENE.has(c.channel) && !/\bscenes?\b/i.test(c.videoTitle)) || isBlocked(c.youtubeId)) return false;
    const before = fromFilm.get(c.filmId) ?? 0;
    fromFilm.set(c.filmId, before + 1);
    return before < MOST_FROM_A_FILM;
  });
  return usable.slice(0, MOST_CLIPS).map(({ youtubeId, film, year, format }) => ({ youtubeId, film, year, format }));
}

/** Someone whose clips are being looked for along with everyone else's. Films come best known first. */
export type ClipTarget = {
  slug: string;
  name: string;
  films: Pick<FilmCredit, "id" | "title" | "year" | "role" | "kind" | "tmdbId">[];
  /** The clips saved for them now. */
  clips: FoundClip[];
};

/** Every video that may be a clip of someone: TMDB's, by film id, then the channels', then what is saved already. */
export function findVideosOf({ name, films, clips }: ClipTarget, { index, official }: { index: UploadIndex; official: ReadonlyMap<string, string[]> }): FoundVideo[] {
  const wanted = dated(films);
  const rankOf = new Map(wanted.map((f, i) => [f.filmId, i]));
  const saved = clips.map((clip): FoundVideo => {
    const film = wanted.find((f) => f.film === clip.film && f.year === clip.year);
    // A film that has been renamed or left out since still has its clip.
    return { ...(film ?? { filmId: `${clip.film} (${clip.year})`, film: clip.film, year: clip.year }), youtubeId: clip.youtubeId, foundBy: "YouTube" };
  });
  return [
    ...wanted.flatMap((film) => (official.get(film.filmId) ?? []).map((youtubeId): FoundVideo => ({ ...film, youtubeId, foundBy: "TMDB" }))),
    ...index.match(wanted, name).map(({ filmId, film, year, role, youtubeId }): FoundVideo => ({ filmId, film, year, role, youtubeId, foundBy: "YouTube" })),
    ...saved,
  ].sort((a, b) => (rankOf.get(a.filmId) ?? Infinity) - (rankOf.get(b.filmId) ?? Infinity) || 0);
}

/**
 * The clips to save for them. `videos` has null for one that is gone. One nobody has asked about is a mistake, not a
 * video that is gone, so it stops the run before a good clip is dropped.
 */
export function clipsAmong(found: FoundVideo[], videos: ReadonlyMap<string, Video | null>, name: string): FoundClip[] {
  const unchecked = found.find((f) => !videos.has(f.youtubeId));
  if (unchecked) throw new Error(`YouTube hasn't been asked about ${unchecked.youtubeId} (${unchecked.film}, ${name}).`);
  return clipsToTrust(rankCandidates(found, videos, name));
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
