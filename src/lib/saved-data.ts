import { z } from "zod";
import { isOwnActor } from "./collection";
import { removeEntries } from "./logbook";
import { type Actor, type Collection, type Log, type Marks, actorSchema, collectionSchema, logEntrySchema, marksSchema, sceneSchema } from "./schema";

/** Everything a person saves, apart from pictures. */
export type SavedData = {
  log: Log;
  additions: Collection;
  /** Scenes. */
  likes: Marks;
  /** Actors. */
  follows: Marks;
};

export const NOTHING_SAVED: SavedData = { log: {}, additions: { actors: [], scenes: [] }, likes: {}, follows: {} };

/** Names the account a page believes it is writing to. */
export const USER_HEADER = "x-cinemax-user";

/** Longer than any note people write, short enough to store. */
export const MAX_NOTE = 10_000;

const id = z.string().min(1).max(100);
const ids = z.array(id).max(5000);
const longText = 20_000;
const savedLog = z.record(id, logEntrySchema.extend({ note: z.string().max(longText).optional() }));
const savedMarks = z.record(id, z.number().positive()).refine((marks) => Object.keys(marks).length <= 5000);
const savedActor = actorSchema.refine((a) => JSON.stringify(a).length < longText);
const savedScene = sceneSchema.refine((s) => JSON.stringify(s).length < longText);

export const savedDataSchema: z.ZodType<SavedData> = z.object({
  log: savedLog,
  additions: z.object({ actors: z.array(savedActor), scenes: z.array(savedScene) }),
  // A page opened before there were likes and follows sends neither. The same goes for the two below.
  likes: savedMarks.default({}),
  follows: savedMarks.default({}),
});

const markChanges = z.object({ put: savedMarks, remove: ids }).default({ put: {}, remove: [] });

/** The body of `PATCH /api/me`. */
export const changesSchema = z.object({
  log: z.object({ put: savedLog, remove: ids }),
  actors: z.object({ put: z.array(savedActor), remove: ids }),
  scenes: z.object({ put: z.array(savedScene), remove: ids }),
  likes: markChanges,
  follows: markChanges,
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
    likes: marksSchema.default({}),
    follows: marksSchema.default({}),
    photos: z.record(z.string(), z.string()),
  }),
  z.object({ user: z.null() }),
]);

export function isEmpty({ log, additions, likes, follows }: SavedData): boolean {
  return ![log, likes, follows].some((entries) => Object.keys(entries).length) && !additions.actors.length && !additions.scenes.length;
}

/**
 * What is left when someone deletes an actor. One they added goes for good, with their scenes and what was logged,
 * liked and followed. Any other is only hidden, and keeps those in case the person restores them.
 */
export function withoutActor(data: SavedData, actor: Actor): SavedData {
  const { log, additions, likes, follows } = data;
  const actors = additions.actors.filter((a) => a.id !== actor.id);
  if (!isOwnActor(actor.id)) return { ...data, additions: { ...additions, actors: [...actors, { ...actor, hidden: true }] } };
  const theirs = additions.scenes.filter((s) => s.actorId === actor.id).map((s) => s.id);
  return {
    log: removeEntries(log, theirs),
    additions: { actors, scenes: additions.scenes.filter((s) => s.actorId !== actor.id) },
    likes: removeEntries(likes, theirs),
    follows: removeEntries(follows, [actor.id]),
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

function diffEntries<T>(from: Readonly<Partial<Record<string, T>>>, to: Readonly<Partial<Record<string, T>>>) {
  const put: Record<string, T> = {};
  for (const [k, entry] of Object.entries(to)) if (entry !== undefined && from[k] !== entry) put[k] = entry;
  return { put, remove: Object.keys(from).filter((k) => to[k] === undefined) };
}

/** What to send so that `from` becomes `to`, or null when nothing changed. Edits must make new objects. */
export function diffData(from: SavedData, to: SavedData): Changes | null {
  const changes: Changes = {
    log: diffEntries(from.log, to.log),
    actors: diffList(from.additions.actors, to.additions.actors),
    scenes: diffList(from.additions.scenes, to.additions.scenes),
    likes: diffEntries(from.likes, to.likes),
    follows: diffEntries(from.follows, to.follows),
  };
  const none = Object.values(changes).every((c) => !Object.keys(c.put).length && !c.remove.length);
  return none ? null : changes;
}
