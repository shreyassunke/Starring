import actorsJson from "../../data/actors.json";
import scenesJson from "../../data/scenes.json";
import { type Actor, type Collection, type Region, type Scene, collectionSchema } from "./schema";

export const seed: Collection = collectionSchema.parse({ actors: actorsJson, scenes: scenesJson });

export function scenesOf(scenes: Scene[], actorId: string): Scene[] {
  return scenes.filter((s) => s.actorId === actorId).sort((a, b) => a.year - b.year);
}

export const hasContent = (s: Scene) => !!(s.youtubeId || s.media);

/** The seed plus what the viewer added. A saved scene with a seed scene's id stands in for it. */
export function mergeCollection(base: Collection, additions: Collection): Collection {
  const replaced = new Set(additions.scenes.map((s) => s.id));
  return {
    actors: [...base.actors, ...additions.actors],
    scenes: [...base.scenes.filter((s) => !replaced.has(s.id)), ...additions.scenes].filter((s) => !s.hidden),
  };
}

/** Regions that have at least one actor, in the order they first appear. */
export function regionsOf(actors: Actor[]): Region[] {
  return [...new Set(actors.flatMap((a) => a.regions))];
}

/** A stable shuffle: the main feed mixes actors, but keeps its order between visits. */
function shuffleKey(id: string): number {
  return [...id].reduce((h, c) => (h * 131 + c.charCodeAt(0)) % 9973, 3);
}

/** An actor's feed runs by year. The main feed is shuffled, with scenes that have a clip first. */
export function buildFeed(
  { actors, scenes }: Collection,
  scope: { actorId?: string; region?: Region },
): Scene[] {
  if (scope.actorId) return scenesOf(scenes, scope.actorId);
  const { region } = scope;
  const inRegion = new Set(actors.filter((a) => !region || a.regions.includes(region)).map((a) => a.id));
  return scenes
    .filter((s) => inRegion.has(s.actorId))
    .sort(
      (a, b) =>
        Number(!hasContent(a)) - Number(!hasContent(b)) || shuffleKey(a.id) - shuffleKey(b.id),
    );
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

function hueFor(name: string): number {
  return [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
}

/** The "-x" suffix keeps added actors from ever colliding with a future seed slug. */
function slugFor(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "actor";
  let slug = `${base}-x`;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}-x`;
  return slug;
}

/** Photos kept in `public/portraits`, or else on TMDB. */
export function portraitUrl({ portraitPath }: Pick<Actor, "portraitPath">): string | null {
  if (!portraitPath) return null;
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
