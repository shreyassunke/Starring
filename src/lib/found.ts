import { z } from "zod";
import { type ActorInput, isOwnActor } from "./collection";
import { type Actor, type Collection, type FoundClip, type Scene, foundClipSchema } from "./schema";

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

/** A found clip as a scene. The id is always the same, so it can't be added twice. YouTube's own title may not be kept. */
export function clipScene(actorId: string, { youtubeId, film, year, format }: FoundClip): Scene {
  return {
    id: `${PREFIX}${youtubeId}-${actorId}`.slice(0, 100),
    actorId,
    film,
    year,
    title: "Official clip",
    why: "",
    youtubeId,
    startSeconds: null,
    format,
    media: null,
    thumbnailId: null,
    hidden: false,
  };
}

/** The clips someone doesn't have yet, as scenes. One they removed is still in `scenes`, hidden, and stays away. */
function newScenes(scenes: Scene[], actorId: string, clips: FoundClip[]): Scene[] {
  const have = new Set(scenes.filter((s) => s.actorId === actorId).flatMap((s) => [s.id, s.youtubeId]));
  return clips.map((clip) => clipScene(actorId, clip)).filter((s) => !have.has(s.id) && !have.has(s.youtubeId));
}

/**
 * The collection with the clips found for a built-in or catalogue actor. They are the same for everyone, so
 * they are saved for a person only once that person logs or edits one.
 */
export function withSharedClips(collection: Collection, additions: Collection, actor: Actor, clips: FoundClip[]): Collection {
  if (additions.actors.some((a) => a.id === actor.id && a.hidden)) return collection;
  const shared = newScenes([...collection.scenes, ...additions.scenes], actor.id, clips);
  if (!shared.length) return collection;
  const known = collection.actors.some((a) => a.id === actor.id);
  return { actors: known ? collection.actors : [...collection.actors, actor], scenes: [...collection.scenes, ...shared] };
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
