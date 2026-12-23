"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createActor, seed } from "./collection";
import { createLocalStore } from "./local-store";
import { cycleRating, removeEntries, setNote, toggleSeen } from "./logbook";
import {
  type Actor,
  type Clip,
  type Collection,
  type Log,
  type Region,
  type Scene,
  clipResponseSchema,
  collectionSchema,
  logSchema,
} from "./schema";

const NO_LOG: Log = {};
const NO_ADDITIONS: Collection = { actors: [], scenes: [] };

// The app used to be called Marquee; the old keys keep earlier logbooks.
const logStore = createLocalStore<Log>("cinemax.log.v1", logSchema, NO_LOG, "marquee.log.v1");
const additionsStore = createLocalStore(
  "cinemax.custom.v1",
  collectionSchema,
  NO_ADDITIONS,
  "marquee.custom.v1",
);

const logActions = {
  toggleSeen: (sceneId: string) => logStore.update((l) => toggleSeen(l, sceneId, Date.now())),
  cycleRating: (sceneId: string) => logStore.update((l) => cycleRating(l, sceneId)),
  setNote: (sceneId: string, note: string) => logStore.update((l) => setNote(l, sceneId, note)),
};

/** The viewer's logbook. Swap the store for Supabase here; callers don't change. */
export function useLogbook() {
  const log = useSyncExternalStore(logStore.subscribe, logStore.get, logStore.getServer);
  return { log, ...logActions };
}

const collectionActions = {
  addActor(input: { name: string; region: Region; tagline: string }): Actor {
    const actor = createActor(input, [...seed.actors, ...additionsStore.get().actors]);
    additionsStore.update((c) => ({ ...c, actors: [...c.actors, actor] }));
    return actor;
  },
  addScene(input: Omit<Scene, "id">): Scene {
    const scene = { ...input, id: `c${Date.now().toString(36)}` };
    additionsStore.update((c) => ({ ...c, scenes: [...c.scenes, scene] }));
    return scene;
  },
  removeScene(sceneId: string) {
    additionsStore.update((c) => ({ ...c, scenes: c.scenes.filter((s) => s.id !== sceneId) }));
    logStore.update((l) => removeEntries(l, [sceneId]));
  },
  removeActor(actorId: string) {
    const { scenes } = additionsStore.get();
    const orphaned = scenes.filter((s) => s.actorId === actorId).map((s) => s.id);
    additionsStore.update((c) => ({
      actors: c.actors.filter((a) => a.id !== actorId),
      scenes: c.scenes.filter((s) => s.actorId !== actorId),
    }));
    logStore.update((l) => removeEntries(l, orphaned));
  },
};

/** The seed collection plus whatever this browser has added. */
export function useCollection() {
  const additions = useSyncExternalStore(
    additionsStore.subscribe,
    additionsStore.get,
    additionsStore.getServer,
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

const never = () => () => {};

/** False on the server and during hydration, when saved data isn't readable yet. */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false);
}
