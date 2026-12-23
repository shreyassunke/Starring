"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { accountStore } from "./account-store";
import { type ActorInput, createActor, seed } from "./collection";
import { cycleRating, removeEntries, setNote, toggleSeen } from "./logbook";
import { NOTHING_SAVED } from "./saved-data";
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

const collectionActions = {
  addActor(input: ActorInput): Actor {
    const actor = createActor(input, [...seed.actors, ...accountStore.getAdditions().actors]);
    accountStore.updateAdditions((c) => ({ ...c, actors: [...c.actors, actor] }));
    return actor;
  },
  /** The id stays, so links, scenes and the picture still belong to the actor after a rename. */
  updateActor(actorId: string, input: ActorInput) {
    accountStore.updateAdditions((c) => ({
      ...c,
      actors: c.actors.map((a) => (a.id === actorId ? { ...a, ...input } : a)),
    }));
  },
  addScene(input: Omit<Scene, "id">): Scene {
    const scene = { ...input, id: `c${Date.now().toString(36)}` };
    accountStore.updateAdditions((c) => ({ ...c, scenes: [...c.scenes, scene] }));
    return scene;
  },
  removeScene(sceneId: string) {
    accountStore.updateAdditions((c) => ({ ...c, scenes: c.scenes.filter((s) => s.id !== sceneId) }));
    accountStore.updateLog((l) => removeEntries(l, [sceneId]));
  },
  removeActor(actorId: string) {
    const { scenes } = accountStore.getAdditions();
    const orphaned = scenes.filter((s) => s.actorId === actorId).map((s) => s.id);
    accountStore.updateAdditions((c) => ({
      actors: c.actors.filter((a) => a.id !== actorId),
      scenes: c.scenes.filter((s) => s.actorId !== actorId),
    }));
    accountStore.updateLog((l) => removeEntries(l, orphaned));
    accountStore.removePhoto(actorId).catch(() => {});
  },
};

/** The seed collection plus whatever the viewer has added. */
export function useCollection() {
  const additions = useSyncExternalStore(
    accountStore.subscribe,
    accountStore.getAdditions,
    () => NOTHING_SAVED.additions,
  );
  const collection = useMemo<Collection>(
    () => ({
      actors: [...seed.actors, ...additions.actors],
      scenes: [...seed.scenes, ...additions.scenes],
    }),
    [additions],
  );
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

/** False until saved data has loaded, including on the server and during hydration. */
export function useHydrated(): boolean {
  return useAccount().account.status !== "loading";
}
