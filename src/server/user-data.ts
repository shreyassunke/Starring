import { randomUUID } from "node:crypto";
import { type Transaction, sql } from "kysely";
import type { Changes, SavedData } from "@/lib/saved-data";
import { type Actor, type Log, type LogEntry, type Marks, type Scene, actorSchema, filesUsedBy, sceneSchema } from "@/lib/schema";
import type { Database, Db } from "./db";

// Every query here names the user. Nothing else keeps one person's data from another.

/** Far more than anyone needs; stops one account from filling the database. */
const LIMITS = { actors: 500, scenes: 3000, logs: 5000, marks: 10_000, photos: 200 } as const;

export class TooMuchData extends Error {}

const actorRow = (userId: string, a: Actor) => ({
  user_id: userId,
  id: a.id,
  name: a.name,
  regions: a.regions,
  hue: Math.round(a.hue),
  tagline: a.tagline,
  tmdb_id: a.tmdbId,
  portrait_path: a.portraitPath,
  hidden: a.hidden ?? false,
  person_slug: a.personSlug ?? null,
});

const sceneRow = (userId: string, s: Scene) => ({
  user_id: userId,
  id: s.id,
  actor_id: s.actorId,
  film: s.film,
  year: s.year,
  title: s.title,
  why: s.why,
  youtube_id: s.youtubeId,
  start_seconds: s.startSeconds,
  format: s.format,
  media: s.media,
  thumbnail_id: s.thumbnailId,
  hidden: s.hidden,
});

const logRow = (userId: string, sceneId: string, entry: LogEntry) => ({
  user_id: userId,
  scene_id: sceneId,
  seen_at: new Date(entry.at),
  rating: entry.rating ?? null,
  note: entry.note ?? null,
});

const markRows = (userId: string, { likes, follows }: { likes: Marks; follows: Marks }) =>
  ([["like", likes], ["follow", follows]] as const).flatMap(([kind, marks]) =>
    Object.entries(marks).flatMap(([target_id, at]) => (at ? [{ user_id: userId, kind, target_id, at: new Date(at) }] : [])),
  );

const entriesOf = (log: Log) =>
  Object.entries(log).flatMap(([id, entry]) => (entry ? [[id, entry] as const] : []));

/** Everyone who has added an actor themselves. Only for `npm run actors:fill`, which then loads each person's data by name. */
export async function usersWithOwnActors(db: Db): Promise<string[]> {
  const rows = await db.selectFrom("actors").select("user_id").distinct().where("id", "like", "%-x").execute();
  return rows.map((r) => r.user_id);
}

export async function loadUserData(
  db: Db,
  userId: string,
): Promise<SavedData & { photos: Record<string, string> }> {
  const [actors, scenes, logs, marks, photos] = await Promise.all([
    db.selectFrom("actors").selectAll().where("user_id", "=", userId).orderBy("seq").execute(),
    db.selectFrom("scenes").selectAll().where("user_id", "=", userId).orderBy("seq").execute(),
    db.selectFrom("logs").selectAll().where("user_id", "=", userId).execute(),
    db.selectFrom("marks").selectAll().where("user_id", "=", userId).execute(),
    db.selectFrom("photos").select(["actor_id", "version"]).where("user_id", "=", userId).execute(),
  ]);
  const marked = (kind: "like" | "follow"): Marks =>
    Object.fromEntries(marks.filter((m) => m.kind === kind).map((m) => [m.target_id, m.at.getTime()]));
  return {
    likes: marked("like"),
    follows: marked("follow"),
    additions: {
      actors: actors.map((a) =>
        actorSchema.parse({ ...a, tmdbId: a.tmdb_id, portraitPath: a.portrait_path, hidden: a.hidden || undefined, personSlug: a.person_slug ?? undefined }),
      ),
      scenes: scenes.map((s) =>
        sceneSchema.parse({
          ...s,
          actorId: s.actor_id,
          youtubeId: s.youtube_id,
          startSeconds: s.start_seconds,
          thumbnailId: s.thumbnail_id,
        }),
      ),
    },
    log: Object.fromEntries(
      logs.map((l) => [
        l.scene_id,
        {
          seen: true,
          at: l.seen_at.getTime(),
          rating: l.rating ?? undefined,
          note: l.note ?? undefined,
        } satisfies LogEntry,
      ]),
    ),
    photos: Object.fromEntries(photos.map((p) => [p.actor_id, p.version])),
  };
}

async function checkLimits(tx: Transaction<Database>, userId: string) {
  for (const table of ["actors", "scenes", "logs", "marks", "photos"] as const) {
    const { count } = await tx
      .selectFrom(table)
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("user_id", "=", userId)
      .executeTakeFirstOrThrow();
    if (Number(count) > LIMITS[table]) throw new TooMuchData(`This account has too many ${table}.`);
  }
}

/** True for a row of `files` that no scene shows. */
export const unused = sql<boolean>`not exists (select 1 from scenes s where s.user_id = files.user_id
  and (s.media->>'fileId' = files.id or s.thumbnail_id = files.id))`;

/** The uploaded files these scenes show now. */
async function filesOf(tx: Transaction<Database>, userId: string, sceneIds: string[]): Promise<string[]> {
  if (!sceneIds.length) return [];
  const rows = await tx.selectFrom("scenes").select(["media", "thumbnail_id"]).where("user_id", "=", userId).where("id", "in", sceneIds).execute();
  return rows.flatMap(({ media, thumbnail_id }) => filesUsedBy({ media, thumbnailId: thumbnail_id }));
}

/** Part of the same transaction as the edit, so a file only goes once its replacement is saved. */
async function deleteUnused(tx: Transaction<Database>, userId: string, fileIds: string[]) {
  if (!fileIds.length) return;
  await tx
    .deleteFrom("files")
    .where("user_id", "=", userId)
    .where("id", "in", fileIds)
    .where(unused)
    .execute();
}

/** Saves edits. Sending the same ones twice changes nothing. */
export async function applyChanges(db: Db, userId: string, { log, actors, scenes, likes, follows }: Changes): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const files = await filesOf(tx, userId, [...scenes.remove, ...scenes.put.map((s) => s.id)]);
    if (log.remove.length) {
      await tx.deleteFrom("logs").where("user_id", "=", userId).where("scene_id", "in", log.remove).execute();
    }
    if (scenes.remove.length) {
      await tx.deleteFrom("scenes").where("user_id", "=", userId).where("id", "in", scenes.remove).execute();
    }
    if (actors.remove.length) {
      await tx.deleteFrom("actors").where("user_id", "=", userId).where("id", "in", actors.remove).execute();
      await tx.deleteFrom("photos").where("user_id", "=", userId).where("actor_id", "in", actors.remove).execute();
    }
    for (const actor of actors.put) {
      const { user_id, id, ...rest } = actorRow(userId, actor);
      await tx
        .insertInto("actors")
        .values({ user_id, id, ...rest })
        .onConflict((oc) => oc.columns(["user_id", "id"]).doUpdateSet(rest))
        .execute();
    }
    for (const scene of scenes.put) {
      const { user_id, id, ...rest } = sceneRow(userId, scene);
      await tx
        .insertInto("scenes")
        .values({ user_id, id, ...rest })
        .onConflict((oc) => oc.columns(["user_id", "id"]).doUpdateSet(rest))
        .execute();
    }
    for (const [sceneId, entry] of entriesOf(log.put)) {
      const { user_id, scene_id, ...rest } = logRow(userId, sceneId, entry);
      await tx
        .insertInto("logs")
        .values({ user_id, scene_id, ...rest })
        .onConflict((oc) => oc.columns(["user_id", "scene_id"]).doUpdateSet(rest))
        .execute();
    }
    for (const [kind, { remove }] of [["like", likes], ["follow", follows]] as const) {
      if (!remove.length) continue;
      await tx.deleteFrom("marks").where("user_id", "=", userId).where("kind", "=", kind).where("target_id", "in", remove).execute();
    }
    const marks = markRows(userId, { likes: likes.put, follows: follows.put });
    if (marks.length) {
      await tx
        .insertInto("marks")
        .values(marks)
        .onConflict((oc) => oc.columns(["user_id", "kind", "target_id"]).doUpdateSet((eb) => ({ at: eb.ref("excluded.at") })))
        .execute();
    }
    await deleteUnused(tx, userId, files);
    await checkLimits(tx, userId);
  });
}

/** Adds what was saved before logging in. Anything already in the account wins. */
export async function importData(db: Db, userId: string, { log, additions, likes, follows }: SavedData): Promise<void> {
  await db.transaction().execute(async (tx) => {
    for (const actor of additions.actors) {
      await tx.insertInto("actors").values(actorRow(userId, actor)).onConflict((oc) => oc.doNothing()).execute();
    }
    for (const scene of additions.scenes) {
      await tx.insertInto("scenes").values(sceneRow(userId, scene)).onConflict((oc) => oc.doNothing()).execute();
    }
    for (const [sceneId, entry] of entriesOf(log)) {
      await tx.insertInto("logs").values(logRow(userId, sceneId, entry)).onConflict((oc) => oc.doNothing()).execute();
    }
    const marks = markRows(userId, { likes, follows });
    if (marks.length) await tx.insertInto("marks").values(marks).onConflict((oc) => oc.doNothing()).execute();
    await checkLimits(tx, userId);
  });
}

export async function savePhoto(
  db: Db,
  userId: string,
  actorId: string,
  photo: { type: string; bytes: Uint8Array },
): Promise<string> {
  const version = randomUUID();
  await db.transaction().execute(async (tx) => {
    await tx
      .insertInto("photos")
      .values({ user_id: userId, actor_id: actorId, version, ...photo })
      .onConflict((oc) => oc.columns(["user_id", "actor_id"]).doUpdateSet({ version, ...photo }))
      .execute();
    await checkLimits(tx, userId);
  });
  return version;
}

export async function loadPhoto(db: Db, userId: string, actorId: string) {
  return db
    .selectFrom("photos")
    .select(["type", "bytes"])
    .where("user_id", "=", userId)
    .where("actor_id", "=", actorId)
    .executeTakeFirst();
}

export async function deletePhoto(db: Db, userId: string, actorId: string): Promise<void> {
  await db.deleteFrom("photos").where("user_id", "=", userId).where("actor_id", "=", actorId).execute();
}

/** The picture's real type, read from its first bytes rather than taken on trust. */
export function imageType(bytes: Uint8Array): string | null {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (text(0, 4) === "GIF8") return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (text(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (text(4, 12) === "ftypavif" || text(4, 12) === "ftypavis") return "image/avif";
  return null;
}
