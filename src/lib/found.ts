import { z } from "zod";
import { type Film, type FilmPerson, type FollowedPeople, MOST_FOLLOWED, oneList, scenesInFilm, toActor } from "./catalogue";
import { type ActorInput, isOwnActor } from "./collection";
import { type Actor, type Collection, type FoundClip, type Marks, type Scene, foundClipSchema } from "./schema";

/** What the app finds by itself for an actor: who they are in the catalogue, and clips of them. */

/** The body of `POST /api/actors/lookup`. `person` is null when nobody by that name was found. */
export const foundSchema = z.object({
  person: z.object({ slug: z.string(), portraitPath: z.string().startsWith("/").nullable() }).nullable(),
  clips: z.array(foundClipSchema),
  /** The person was found, but YouTube couldn't be asked about clips. */
  clipsFailed: z.boolean(),
});
export type Found = z.infer<typeof foundSchema>;

const PREFIX = "y-";
/** Whether the app found this scene, rather than a person choosing it. */
export const isFoundScene = (sceneId: string) => sceneId.startsWith(PREFIX);

/**
 * A found clip as a scene. The id is always the same, so it can't be added twice. YouTube's own title may not be kept,
 * so clips of one film are told apart by number.
 */
export function clipScene(actorId: string, { youtubeId, film, year, format }: FoundClip, number = 1): Scene {
  return {
    id: `${PREFIX}${youtubeId}-${actorId}`.slice(0, 100),
    actorId,
    film,
    year,
    title: number > 1 ? `Official clip ${number}` : "Official clip",
    why: "",
    youtubeId,
    startSeconds: null,
    format,
    media: null,
    thumbnailId: null,
    hidden: false,
  };
}

/** Scenes that matter to a person, by id. */
type Kept = Readonly<Partial<Record<string, unknown>>>;

/** The clips someone doesn't have yet, as scenes. One they removed is still in `scenes`, hidden, and stays away. */
function newScenes(scenes: Scene[], actorId: string, clips: FoundClip[]): Scene[] {
  const theirs = scenes.filter((s) => s.actorId === actorId);
  const have = new Set(theirs.flatMap((s) => [s.id, s.youtubeId]));
  const titles = new Set(theirs.map((s) => `${s.film} ${s.title}`));
  return clips.flatMap((clip) => {
    if (have.has(clip.youtubeId) || have.has(clipScene(actorId, clip).id)) return [];
    let number = 1;
    while (titles.has(`${clip.film} ${clipScene(actorId, clip, number).title}`)) number++;
    const scene = clipScene(actorId, clip, number);
    titles.add(`${scene.film} ${scene.title}`);
    return [scene];
  });
}

/**
 * The collection with the clips the catalogue has for an actor. They are the same for everyone, so they are saved for
 * a person only once that person logs, likes or edits one. A clip saved earlier for an actor someone added isn't shown
 * when it is no longer among the finds, unless the person changed it or it is in `kept`: what they logged and liked.
 */
export function withSharedClips(collection: Collection, additions: Collection, actor: Actor, clips: FoundClip[], kept: Kept = {}): Collection {
  if (additions.actors.some((a) => a.id === actor.id && a.hidden)) return collection;
  const current = new Set(clips.map((c) => c.youtubeId));
  // The id holds the video the app found, so a different one is the person's own choice.
  const isAsFound = (s: Scene) => !!s.youtubeId && s.id.startsWith(`${PREFIX}${s.youtubeId}-`) && !s.media && !s.thumbnailId;
  const outdated = (s: Scene) => current.size > 0 && s.actorId === actor.id && isAsFound(s) && !kept[s.id] && !current.has(s.youtubeId ?? "");
  const scenes = collection.scenes.filter((s) => !outdated(s));
  const shared = newScenes([...scenes, ...additions.scenes.filter((s) => !outdated(s))], actor.id, clips);
  if (!shared.length && scenes.length === collection.scenes.length) return collection;
  const known = collection.actors.some((a) => a.id === actor.id);
  return { actors: known ? collection.actors : [...collection.actors, actor], scenes: [...scenes, ...shared] };
}

/** The catalogue's names for the actors someone follows, latest first. The feed asks it for their clips. */
export function slugsToAsk({ actors }: Collection, follows: Marks): string[] {
  const linked = new Map(actors.map((a) => [a.id, a.personSlug]));
  return Object.entries(follows)
    .sort(([, a = 0], [, b = 0]) => b - a)
    .flatMap(([id]) => linked.get(id) ?? (isOwnActor(id) ? [] : id))
    .slice(0, MOST_FOLLOWED);
}

/** The collection with every clip the catalogue has for the actors someone follows. */
export function withFollowed(collection: Collection, additions: Collection, follows: Marks, people: FollowedPeople["people"], kept: Kept = {}): Collection {
  return people.reduce((known, person) => {
    const actor = known.actors.find((a) => follows[a.id] && (a.id === person.slug || a.personSlug === person.slug));
    return withSharedClips(known, additions, actor ?? toActor(person), person.clips, kept);
  }, collection);
}

/**
 * Everything to watch from a film: what the viewer has, then the clips found for the people in it. A clip that shows
 * several of them is there once, and not at all when the viewer removed it or deleted the actor.
 */
export function filmScenes(collection: Collection, additions: Collection, film: Pick<Film, "id" | "title" | "year">, cast: FilmPerson[], kept: Kept = {}): Collection {
  const all = cast.reduce((known, person) => {
    const [actor] = oneList([], known.actors, [person]);
    return actor ? withSharedClips(known, additions, actor, person.clips, kept) : known;
  }, collection);
  const saved = new Set(collection.scenes.map((s) => s.id));
  const have = new Set(additions.scenes.filter((s) => s.hidden).map((s) => s.youtubeId));
  const scenes = scenesInFilm(all.scenes, film).filter((scene) => {
    const isNew = saved.has(scene.id) || !have.has(scene.youtubeId);
    have.add(scene.youtubeId);
    return isNew;
  });
  return { actors: all.actors, scenes };
}

/**
 * Saves what someone changed about an actor. For one they added, a new name may mean someone else, so what was found
 * under the old one goes, to be looked up again. Found scenes the person removed or put work into stay.
 */
export function withActorEdited(additions: Collection, actorId: string, input: ActorInput): Collection {
  const renamed = isOwnActor(actorId) && additions.actors.some((a) => a.id === actorId && a.name !== input.name);
  return {
    actors: additions.actors.map((a) =>
      a.id === actorId ? { ...a, ...input, ...(renamed && { personSlug: undefined, portraitPath: null }) } : a,
    ),
    scenes: renamed
      ? additions.scenes.filter((s) => s.actorId !== actorId || !isFoundScene(s.id) || s.hidden || s.media || s.thumbnailId)
      : additions.scenes,
  };
}

/**
 * Links an actor someone added to who they are in the catalogue, and adds their clips. Nothing the person
 * entered changes, and a clip they already have or removed isn't added. `actor` is who was looked up: if they
 * have been deleted or renamed since, the answer is no use.
 */
export function withFound(
  additions: Collection,
  actor: Actor,
  { person, clips }: { person: NonNullable<Found["person"]>; clips: FoundClip[] },
): Collection {
  if (!additions.actors.some((a) => a.id === actor.id && a.name === actor.name)) return additions;
  // TMDB's pictures may only be looked up when shown.
  const portraitPath = person.portraitPath?.startsWith("/commons/") ? person.portraitPath : null;
  return {
    actors: additions.actors.map((a) =>
      a.id === actor.id ? { ...a, personSlug: person.slug, portraitPath: a.portraitPath ?? portraitPath } : a,
    ),
    scenes: [...additions.scenes, ...newScenes(additions.scenes, actor.id, clips)],
  };
}

/** Actors someone added who aren't linked to the catalogue yet, or have no found clips. */
export function incompleteActors({ actors, scenes }: Collection): Actor[] {
  const haveClips = new Set(scenes.filter((s) => isFoundScene(s.id)).map((s) => s.actorId));
  return actors.filter((a) => isOwnActor(a.id) && !(a.personSlug && haveClips.has(a.id)));
}
