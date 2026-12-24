import { type Actor, type Collection, type Log, type Marks, REGIONS, type Region, type Scene } from "./schema";

export function toggleSeen(log: Log, sceneId: string, now: number): Log {
  if (log[sceneId]) return removeEntries(log, [sceneId]);
  return { ...log, [sceneId]: { seen: true, at: now } };
}

/** Steps unrated → 1 → … → 5 → unrated. Only logged scenes can be rated. */
export function cycleRating(log: Log, sceneId: string): Log {
  const entry = log[sceneId];
  if (!entry) return log;
  const next = ((entry.rating ?? 0) + 1) % 6;
  return { ...log, [sceneId]: { ...entry, rating: next || undefined } };
}

export function setNote(log: Log, sceneId: string, note: string): Log {
  const entry = log[sceneId];
  if (!entry) return log;
  return { ...log, [sceneId]: { ...entry, note: note || undefined } };
}

export function removeEntries<T>(entries: Readonly<Partial<Record<string, T>>>, ids: string[]): Readonly<Partial<Record<string, T>>> {
  const gone = new Set(ids);
  return Object.fromEntries(Object.entries(entries).filter(([id]) => !gone.has(id)));
}

/** Likes or unlikes a scene, or follows or unfollows an actor. */
export function toggleMark(marks: Marks, id: string, now: number): Marks {
  return marks[id] ? removeEntries(marks, [id]) : { ...marks, [id]: now };
}

export type LoggedScene = { scene: Scene; actor: Actor; at: number; rating?: number; note?: string };

/** Logged scenes, newest first. */
export function loggedScenes({ actors, scenes }: Collection, log: Log): LoggedScene[] {
  const actorById = new Map(actors.map((a) => [a.id, a]));
  return scenes
    .flatMap((scene) => {
      const entry = log[scene.id];
      const actor = actorById.get(scene.actorId);
      return entry && actor
        ? [{ scene, actor, at: entry.at, rating: entry.rating, note: entry.note }]
        : [];
    })
    .sort((a, b) => b.at - a.at);
}

/** A scene counts towards every cinema its actor works in. */
export function logStats(logged: LoggedScene[]): {
  actors: number;
  average: number | null;
  regions: { region: Region; count: number }[];
} {
  const ratings = logged.flatMap((l) => (l.rating ? [l.rating] : []));
  return {
    actors: new Set(logged.map((l) => l.actor.id)).size,
    average: ratings.length ? ratings.reduce((t, r) => t + r, 0) / ratings.length : null,
    regions: REGIONS.map((region) => ({
      region,
      count: logged.filter((l) => l.actor.regions.includes(region)).length,
    })).filter((r) => r.count > 0),
  };
}

export function logbookText(logged: LoggedScene[]): string {
  const lines = logged.map(({ scene, actor, rating, note }) => {
    const score = rating ? ` ${rating}/5` : "";
    const comment = note?.trim() ? `\n  ${note.trim()}` : "";
    return `${actor.name} — ${scene.title} (${scene.film}, ${scene.year})${score}${comment}`;
  });
  return `My Starring logbook\n\n${lines.join("\n")}\n`;
}
