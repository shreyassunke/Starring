import actorsJson from "../../data/actors.json";
import scenesJson from "../../data/scenes.json";
import { type Actor, type Collection, type Marks, type Region, type Scene, collectionSchema } from "./schema";

export const seed: Collection = collectionSchema.parse({ actors: actorsJson, scenes: scenesJson });

export function scenesOf(scenes: Scene[], actorId: string): Scene[] {
  return scenes.filter((s) => s.actorId === actorId).sort((a, b) => a.year - b.year);
}

export const hasContent = (s: Scene) => !!(s.youtubeId || s.media);

/**
 * The seed plus what the viewer added, without what they deleted. A saved scene with a seed scene's id
 * stands in for it. For actors the seed wins: someone may have saved an actor who joined the seed later.
 */
export function mergeCollection(base: Collection, additions: Collection): Collection {
  const replaced = new Set(additions.scenes.map((s) => s.id));
  const builtIn = new Set(base.actors.map((a) => a.id));
  const deleted = new Set(additions.actors.filter((a) => a.hidden).map((a) => a.id));
  return {
    actors: [...base.actors, ...additions.actors.filter((a) => !builtIn.has(a.id))].filter((a) => !deleted.has(a.id)),
    scenes: [...base.scenes.filter((s) => !replaced.has(s.id)), ...additions.scenes].filter(
      (s) => !s.hidden && !deleted.has(s.actorId),
    ),
  };
}

/**
 * Adds a scene to what someone has saved. An actor from the catalogue is saved with it: without
 * them, the feed and logbook wouldn't know whose scene it is. One the person had deleted comes back.
 */
export function withScene(additions: Collection, scene: Scene, actor: Actor | undefined): Collection {
  const known = !actor || [...seed.actors, ...additions.actors].some((a) => a.id === actor.id);
  const { actors } = withActorRestored(additions, scene.actorId);
  return { actors: known ? actors : [...actors, actor], scenes: [...additions.scenes, scene] };
}

export function withActorRestored(additions: Collection, actorId: string): Collection {
  return { ...additions, actors: additions.actors.map((a) => (a.id === actorId && a.hidden ? { ...a, hidden: undefined } : a)) };
}

/** Regions that have at least one actor, in the order they first appear. */
export function regionsOf(actors: Actor[]): Region[] {
  return [...new Set(actors.flatMap((a) => a.regions))];
}

/**
 * A scene's place in one shuffle, from 0 to 1. It depends on nothing but the scene and the shuffle's number, so scenes
 * that load late slot in without moving the others.
 */
function shuffleKey(id: string, shuffle: number): number {
  let h = Math.imul(shuffle ^ 0x9e3779b9, 0x85ebca6b);
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  // Without this mixing, ids that are alike would stay together in every shuffle.
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

/** A number that gives `buildFeed` another order. */
export const newShuffle = () => Math.floor(Math.random() * 2 ** 31);

/** Everything, or only the actors someone follows, or only the scenes they like. */
export type FeedView = "all" | "following" | "liked";

/**
 * An actor's feed runs by year, and liked scenes newest like first. The others are shuffled, with scenes that have a
 * clip first: each number for `shuffle` gives another order. In the main feed, the scenes of followed actors all fall in
 * its first third.
 */
export function buildFeed(
  { actors, scenes }: Collection,
  scope: { actorId?: string; region?: Region; view?: FeedView; likes?: Marks; follows?: Marks; shuffle?: number },
): Scene[] {
  if (scope.actorId) return scenesOf(scenes, scope.actorId);
  const { region, view = "all", likes = {}, follows = {}, shuffle = 0 } = scope;
  const inRegion = new Set(actors.filter((a) => !region || a.regions.includes(region)).map((a) => a.id));
  const shown = scenes.filter((s) => inRegion.has(s.actorId));
  if (view === "liked") return shown.filter((s) => likes[s.id]).sort((a, b) => likes[b.id]! - likes[a.id]!);
  const place = (s: Scene) => shuffleKey(s.id, shuffle) / (follows[s.actorId] ? 3 : 1);
  return shown
    .filter((s) => view === "all" || follows[s.actorId])
    .sort((a, b) => Number(!hasContent(a)) - Number(!hasContent(b)) || place(a) - place(b));
}

export function searchActors(
  { actors, scenes }: Collection,
  { region, query }: { region?: Region; query: string },
): Actor[] {
  const q = query.trim().toLowerCase();
  return actors.filter(
    (a) =>
      (!region || a.regions.includes(region)) &&
      (!q ||
        a.name.toLowerCase().includes(q) ||
        scenes.some((s) => s.actorId === a.id && s.film.toLowerCase().includes(q))),
  );
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picked.map((w) => [...(w ?? "")][0] ?? "").join("").toUpperCase();
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function hueFor(name: string): number {
  return [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
}

/** A name in the letters a web address allows. */
export function slugBase(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "actor"
  );
}

/** Whether someone added this actor themselves, rather than finding them in the seed or the catalogue. */
export const isOwnActor = (actorId: string) => actorId.endsWith("-x");

/** The "-x" suffix keeps added actors from ever colliding with the seed or the catalogue. */
function slugFor(name: string, taken: ReadonlySet<string>): string {
  const base = slugBase(name);
  let slug = `${base}-x`;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}-x`;
  return slug;
}

const COMMONS = "/commons/";

/** Photos kept in `public/portraits`, on Wikimedia Commons, or else on TMDB. */
export function portraitUrl({ portraitPath }: Pick<Actor, "portraitPath">): string | null {
  if (!portraitPath) return null;
  if (portraitPath.startsWith(COMMONS)) {
    return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(portraitPath.slice(COMMONS.length))}?width=500`;
  }
  return portraitPath.startsWith("/portraits/")
    ? portraitPath
    : `https://image.tmdb.org/t/p/w500${portraitPath}`;
}

/** What a person enters about an actor. */
export type ActorInput = Pick<Actor, "name" | "regions" | "tagline">;

export function createActor(
  input: ActorInput,
  existing: Actor[],
): Actor {
  const name = input.name.trim();
  return {
    id: slugFor(name, new Set(existing.map((a) => a.id))),
    name,
    regions: input.regions,
    hue: hueFor(name),
    tagline: input.tagline.trim(),
    tmdbId: null,
    portraitPath: null,
  };
}
