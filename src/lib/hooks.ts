"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { accountStore } from "./account-store";
import { type ActorInput, createActor, isOwnActor, mergeCollection, seed, withActorRestored, withScene } from "./collection";
import { isFoundScene, withActorEdited } from "./found";
import { cycleRating, removeEntries, setNote, toggleMark, toggleSeen } from "./logbook";
import { NOTHING_SAVED, withoutActor } from "./saved-data";
import {
  type Actor,
  type Clip,
  type Collection,
  type Scene,
  clipResponseSchema,
} from "./schema";

const logActions = {
  toggleSeen: (sceneId: string) => accountStore.updateLog((l) => toggleSeen(l, sceneId, Date.now())),
  cycleRating: (sceneId: string) => accountStore.updateLog((l) => cycleRating(l, sceneId)),
  setNote: (sceneId: string, note: string) => accountStore.updateLog((l) => setNote(l, sceneId, note)),
};

const nothing = () => null;

/** Who is logged in, and whether their changes are reaching the account. */
export function useAccount() {
  const { subscribe } = accountStore;
  const account = useSyncExternalStore(subscribe, accountStore.getAccount, accountStore.getServerAccount);
  const problem = useSyncExternalStore(subscribe, accountStore.getProblem, nothing);
  const notice = useSyncExternalStore(subscribe, accountStore.getNotice, nothing);
  return { account, problem, notice, readyToLeave: accountStore.readyToLeave };
}

/** The viewer's logbook. */
export function useLogbook() {
  const log = useSyncExternalStore(accountStore.subscribe, accountStore.getLog, () => NOTHING_SAVED.log);
  return { log, ...logActions };
}

const markActions = {
  toggleLike: (sceneId: string) => accountStore.updateLikes((l) => toggleMark(l, sceneId, Date.now())),
  toggleFollow: (actorId: string) => accountStore.updateFollows((f) => toggleMark(f, actorId, Date.now())),
};

/** The scenes the viewer likes and the actors they follow. */
export function useMarks() {
  const likes = useSyncExternalStore(accountStore.subscribe, accountStore.getLikes, () => NOTHING_SAVED.likes);
  const follows = useSyncExternalStore(accountStore.subscribe, accountStore.getFollows, () => NOTHING_SAVED.follows);
  return { likes, follows, ...markActions };
}

/** Every scene the viewer logged or likes, which found clips must not drop. */
export function useKept() {
  const { log } = useLogbook();
  const { likes } = useMarks();
  return useMemo(() => ({ ...log, ...likes }), [log, likes]);
}

/** `actor` is saved too when the scene and they are new to the person's data. */
function putScene(scene: Scene, actor?: Actor) {
  accountStore.updateAdditions((c) =>
    c.scenes.some((s) => s.id === scene.id)
      ? { ...c, scenes: c.scenes.map((s) => (s.id === scene.id ? scene : s)) }
      : withScene(c, scene, actor),
  );
}

function dropScenes(ids: string[]) {
  accountStore.updateAdditions((c) => ({ ...c, scenes: c.scenes.filter((s) => !ids.includes(s.id)) }));
}

const collectionActions = {
  addActor(input: ActorInput): Actor {
    const actor = createActor(input, [...seed.actors, ...accountStore.getAdditions().actors]);
    accountStore.updateAdditions((c) => ({ ...c, actors: [...c.actors, actor] }));
    return actor;
  },
  /** The id stays, so links, scenes and the picture still belong to the actor after a rename. */
  updateActor(actorId: string, input: ActorInput) {
    accountStore.updateAdditions((c) => withActorEdited(c, actorId, input));
  },
  /** `actor` is whose scene it is. They are saved too if they come from the catalogue. */
  addScene(input: Omit<Scene, "id" | "hidden" | "thumbnailId">, actor?: Actor): Scene {
    const scene = { ...input, thumbnailId: null, hidden: false, id: `c${Date.now().toString(36)}` };
    accountStore.updateAdditions((c) => withScene(c, scene, actor));
    return scene;
  },
  /** Saves a clip the app found, before the person logs or likes it. The logbook wouldn't know the scene otherwise. */
  keepScene(scene: Scene, actor: Actor) {
    if (isFoundScene(scene.id) && !accountStore.getAdditions().scenes.some((s) => s.id === scene.id)) putScene(scene, actor);
  },
  /** Changes how a scene of `actor` plays or looks. If that can't be saved, the old version comes back and this throws. */
  async changeScene(scene: Scene, changes: Partial<Omit<Scene, "id">>, actor: Actor): Promise<void> {
    const before = accountStore.getAdditions().scenes.find((s) => s.id === scene.id);
    putScene({ ...scene, ...changes }, actor);
    if (await accountStore.saveNow()) return;
    if (before) putScene(before);
    else dropScenes([scene.id]);
    throw new Error("That couldn’t be saved, so nothing has changed.");
  },
  /** A seed scene can't be deleted, only hidden for this viewer. A found one is hidden too, or it would be found again. */
  removeScene(scene: Scene, actor: Actor) {
    const original = seed.scenes.find((s) => s.id === scene.id);
    if (original) putScene({ ...original, hidden: true });
    else if (isFoundScene(scene.id)) putScene({ ...scene, media: null, thumbnailId: null, hidden: true }, actor);
    else dropScenes([scene.id]);
    accountStore.updateLog((l) => removeEntries(l, [scene.id]));
    accountStore.updateLikes((l) => removeEntries(l, [scene.id]));
  },
  /** Undoes every change to these seed scenes. */
  restoreScenes(sceneIds: string[]) {
    dropScenes(sceneIds.filter((id) => seed.scenes.some((s) => s.id === id)));
  },
  /** Throws an Error worth showing, with the actor still there, if that fails. */
  async deleteActor(actor: Actor): Promise<void> {
    await accountStore.updateOnceSaved((data) => withoutActor(data, actor));
    if (isOwnActor(actor.id)) accountStore.removePhoto(actor.id).catch(() => {});
  },
  restoreActor(actorId: string) {
    accountStore.updateAdditions((c) => withActorRestored(c, actorId));
  },
};

/** The seed collection plus whatever the viewer has added, without what they deleted. */
export function useCollection() {
  const additions = useSyncExternalStore(
    accountStore.subscribe,
    accountStore.getAdditions,
    () => NOTHING_SAVED.additions,
  );
  const collection = useMemo<Collection>(() => mergeCollection(seed, additions), [additions]);
  return { collection, additions, ...collectionActions };
}

/** The picture the viewer chose for an actor, if any, and the means to change it. */
export function usePhoto(actorId: string) {
  const photo = useSyncExternalStore(
    accountStore.subscribe,
    () => accountStore.getPhoto(actorId),
    () => undefined,
  );
  return { photo, savePhoto: accountStore.savePhoto, removePhoto: accountStore.removePhoto };
}

/** The address of an uploaded file. */
export function useFile(fileId: string | null): string | undefined {
  return useSyncExternalStore(
    accountStore.subscribe,
    () => (fileId ? accountStore.getFile(fileId) : undefined),
    () => undefined,
  );
}

async function lookUpClip(sceneId: string, signal: AbortSignal): Promise<Clip | null> {
  const res = await fetch(`/api/clips/${encodeURIComponent(sceneId)}`, { signal });
  return res.ok ? clipResponseSchema.parse(await res.json()).clip : null;
}

/**
 * The clip to play for a scene: its chosen one or, if that is missing or won't play,
 * whatever `/api/clips` finds. It only asks once the reel is `near`.
 */
export function useClip(scene: Scene, near: boolean) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  // undefined until the lookup has answered
  const [found, setFound] = useState<Clip | null>();

  const usable = (id: string | null | undefined): id is string => !!id && !failed.includes(id);
  const chosen = usable(scene.youtubeId)
    ? { youtubeId: scene.youtubeId, startSeconds: scene.startSeconds }
    : null;
  const shouldLookUp = near && !chosen && found === undefined;

  useEffect(() => {
    if (!shouldLookUp) return;
    const controller = new AbortController();
    lookUpClip(scene.id, controller.signal)
      .catch(() => null)
      .then((clip) => {
        if (!controller.signal.aborted) setFound(clip);
      });
    return () => controller.abort();
  }, [shouldLookUp, scene.id]);

  return {
    clip: chosen ?? (found && usable(found.youtubeId) ? found : null),
    searching: !chosen && found === undefined,
    reportUnavailable: (youtubeId: string) => setFailed((ids) => [...ids, youtubeId]),
  };
}

const PHONE = "(width < 760px)";
function onPhoneChange(listener: () => void) {
  const query = matchMedia(PHONE);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
/** Whether the screen has the phone's layout, for what CSS alone can't decide. False on the server and during hydration. */
export const useIsPhone = () => useSyncExternalStore(onPhoneChange, () => matchMedia(PHONE).matches, () => false);

/** False until saved data has loaded, including on the server and during hydration. */
export function useHydrated(): boolean {
  return useAccount().account.status !== "loading";
}
