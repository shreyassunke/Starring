import { z } from "zod";
import { isOwnActor } from "./collection";
import { removeEntries } from "./logbook";
import { type Actor, type Collection, type Log, actorSchema, collectionSchema, logEntrySchema, sceneSchema } from "./schema";

/** Everything a person saves, apart from pictures. */
export type SavedData = { log: Log; additions: Collection };

export const NOTHING_SAVED: SavedData = { log: {}, additions: { actors: [], scenes: [] } };

/** Names the account a page believes it is writing to. */
export const USER_HEADER = "x-cinemax-user";

/** Longer than any note people write, short enough to store. */
export const MAX_NOTE = 10_000;

const id = z.string().min(1).max(100);
const ids = z.array(id).max(5000);
const longText = 20_000;
const savedLog = z.record(id, logEntrySchema.extend({ note: z.string().max(longText).optional() }));
const savedActor = actorSchema.refine((a) => JSON.stringify(a).length < longText);
const savedScene = sceneSchema.refine((s) => JSON.stringify(s).length < longText);

export const savedDataSchema: z.ZodType<SavedData> = z.object({
  log: savedLog,
  additions: z.object({ actors: z.array(savedActor), scenes: z.array(savedScene) }),
});

/** The body of `PATCH /api/me`. */
export const changesSchema = z.object({
  log: z.object({ put: savedLog, remove: ids }),
  actors: z.object({ put: z.array(savedActor), remove: ids }),
  scenes: z.object({ put: z.array(savedScene), remove: ids }),
});
export type Changes = z.infer<typeof changesSchema>;

export const userSchema = z.object({ id: z.string(), name: z.string(), email: z.string() });
export type User = z.infer<typeof userSchema>;

/** The body of `GET /api/me`. `photos` holds the version of each actor's picture. */
export type Me = { user: null } | (SavedData & { user: User; photos: Record<string, string> });
export const meSchema: z.ZodType<Me> = z.union([
  z.object({
    user: userSchema,
    log: z.record(z.string(), logEntrySchema),
    additions: collectionSchema,
    photos: z.record(z.string(), z.string()),
  }),
  z.object({ user: z.null() }),
]);

export function isEmpty({ log, additions }: SavedData): boolean {
  return !Object.keys(log).length && !additions.actors.length && !additions.scenes.length;
}

/**
 * What is left when someone deletes an actor. One they added goes for good, with their scenes and logbook
 * entries. Any other is only hidden, and keeps those in case the person restores them.
 */
export function withoutActor({ log, additions }: SavedData, actor: Actor): SavedData {
  const actors = additions.actors.filter((a) => a.id !== actor.id);
  if (!isOwnActor(actor.id)) return { log, additions: { ...additions, actors: [...actors, { ...actor, hidden: true }] } };
  const theirs = additions.scenes.filter((s) => s.actorId === actor.id);
  return {
    log: removeEntries(log, theirs.map((s) => s.id)),
    additions: { actors, scenes: additions.scenes.filter((s) => !theirs.includes(s)) },
  };
}

function diffList<T extends { id: string }>(from: T[], to: T[]) {
  const before = new Map(from.map((x) => [x.id, x]));
  const after = new Set(to.map((x) => x.id));
  return {
    put: to.filter((x) => before.get(x.id) !== x),
    remove: from.filter((x) => !after.has(x.id)).map((x) => x.id),
  };
}

/** What to send so that `from` becomes `to`, or null when nothing changed. Edits must make new objects. */
export function diffData(from: SavedData, to: SavedData): Changes | null {
  const changes: Changes = {
    log: {
      put: Object.fromEntries(
        Object.entries(to.log).flatMap(([k, entry]) => (entry && from.log[k] !== entry ? [[k, entry]] : [])),
      ),
      remove: Object.keys(from.log).filter((k) => !to.log[k]),
    },
    actors: diffList(from.additions.actors, to.additions.actors),
    scenes: diffList(from.additions.scenes, to.additions.scenes),
  };
  const none = Object.values(changes).every((c) => !Object.keys(c.put).length && !c.remove.length);
  return none ? null : changes;
}
