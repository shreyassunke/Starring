import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { Kysely, PGliteDialect, sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { toActor } from "@/lib/catalogue";
import { createActor, mergeCollection, seed, withScene } from "@/lib/collection";
import { loggedScenes } from "@/lib/logbook";
import { NOTHING_SAVED, type SavedData, changesSchema, diffData, savedDataSchema, withoutActor } from "@/lib/saved-data";
import { createAuth } from "./auth";
import type { Database, Db } from "./db";
import { MAX_FILE, PART_SIZE } from "@/lib/file-parts";
import { fileType, findFile, finishFile, readFileBytes, savePart, startFile } from "./files";
import { migrate } from "./migrate";
import {
  applyChanges,
  deletePhoto,
  imageType,
  importData,
  loadPhoto,
  loadUserData,
  savePhoto,
} from "./user-data";

let db: Db;
let auth: ReturnType<typeof createAuth>;
let ann: string;
let bob: string;
let run = 0;
const headers = new Headers({ host: "localhost:3000" });

const signUp = async (email: string) =>
  (await auth.api.signUpEmail({ headers, body: { name: "Test", email, password: "test-password" } })).user.id;

const actor = {
  ...createActor({ name: "Kajal", regions: ["Telugu", "Tamil"], tagline: "It’s \"great\"" }, []),
  personSlug: "kajal-aggarwal",
};
const scene = { ...seed.scenes[0]!, id: "c1", actorId: actor.id };
const data: SavedData = {
  log: { c1: { seen: true, at: 1_700_000_000_123, rating: 4, note: "Wow" }, s0: { seen: true, at: 5 } },
  additions: { actors: [actor], scenes: [scene] },
  likes: { c1: 1_700_000_000_456 },
  follows: { [actor.id]: 7, "tom-hanks": 8 },
};
const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 0, 255]);

/** Saves through the same steps as the app: compare, send as JSON, check, store. */
async function save(userId: string, from: SavedData, to: SavedData) {
  const changes = diffData(from, to);
  if (changes) await applyChanges(db, userId, changesSchema.parse(JSON.parse(JSON.stringify(changes))));
}
const load = async (userId: string) => {
  const { photos, ...saved } = await loadUserData(db, userId);
  return { photos, saved };
};

beforeAll(async () => {
  db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite: new PGlite({ extensions: { pg_trgm } }) }) });
  await migrate(db);
  auth = createAuth(db, "a-secret-used-only-by-these-tests");
}, 60_000);
beforeEach(async () => {
  run++;
  [ann, bob] = [await signUp(`ann${run}@example.com`), await signUp(`bob${run}@example.com`)];
});
afterAll(() => db.destroy());

describe("accounts", () => {
  it("runs each migration once", async () => {
    expect(await migrate(db)).toEqual([]);
  });
  it("logs in only with the right password, and never stores it readably", async () => {
    const email = `ann${run}@example.com`;
    const good = await auth.api.signInEmail({ headers, body: { email, password: "test-password" } });
    expect(good.user.id).toBe(ann);
    await expect(auth.api.signInEmail({ headers, body: { email, password: "wrong-password" } })).rejects.toThrow();
    const { rows } = await db.executeQuery<{ password: string }>({
      ...db.selectFrom("account" as never).selectAll().compile(),
    });
    expect(JSON.stringify(rows)).not.toContain("test-password");
  });
  it("refuses a second account for one email, and short passwords", async () => {
    await expect(signUp(`ann${run}@example.com`)).rejects.toThrow();
    await expect(
      auth.api.signUpEmail({ headers, body: { name: "T", email: `short${run}@example.com`, password: "short" } }),
    ).rejects.toThrow();
  });
});

describe("saved data", () => {
  it("comes back exactly as saved", async () => {
    await save(ann, NOTHING_SAVED, data);
    expect((await load(ann)).saved).toEqual(data);
  });
  it("saves edits and removals, and repeating them changes nothing", async () => {
    await save(ann, NOTHING_SAVED, data);
    const edited: SavedData = {
      likes: { s0: 3 },
      follows: { [actor.id]: 7 },
      log: { c1: { seen: true, at: 9 } },
      additions: { actors: [{ ...actor, name: "New", regions: ["Hindi"] }], scenes: [scene] },
    };
    await save(ann, data, edited);
    await save(ann, data, edited);
    expect((await load(ann)).saved).toEqual(edited);
    await savePhoto(db, ann, actor.id, { type: "image/gif", bytes: gif });
    await save(ann, edited, NOTHING_SAVED);
    expect(await load(ann)).toEqual({ saved: NOTHING_SAVED, photos: {} });
  });
  it("keeps a logged scene of a catalogue actor in the logbook", async () => {
    const person = { slug: "tovino-thomas", name: "Tovino Thomas", regions: ["Malayalam" as const], tmdbId: null, portraitPath: "/commons/A.jpg" };
    const own = { ...scene, id: "c9", actorId: person.slug };
    await save(ann, NOTHING_SAVED, {
      ...NOTHING_SAVED,
      log: { c9: { seen: true, at: 1 } },
      additions: withScene(NOTHING_SAVED.additions, own, toActor(person)),
    });
    const { log, additions } = (await load(ann)).saved;
    expect(loggedScenes(mergeCollection(seed, additions), log).map((l) => l.actor.name)).toEqual(["Tovino Thomas"]);
  });
  it("remembers which actors were deleted, for that person only", async () => {
    const deleted = withoutActor(NOTHING_SAVED, seed.actors[0]!);
    await save(ann, NOTHING_SAVED, deleted);
    expect((await load(ann)).saved).toEqual(deleted);
    expect((await load(bob)).saved).toEqual(NOTHING_SAVED);
  });
  it("keeps the order things were added in", async () => {
    const actors = ["B", "A", "C"].map((name) => ({ ...actor, id: name, name }));
    await importData(db, ann, { ...NOTHING_SAVED, additions: { actors, scenes: [] } });
    expect((await load(ann)).saved.additions.actors.map((a) => a.id)).toEqual(["B", "A", "C"]);
  });
  it("moves a guest's data in without replacing what the account has", async () => {
    const mine: SavedData = { ...NOTHING_SAVED, log: { s0: { seen: true, at: 1, note: "Mine" } }, likes: { c1: 1, s0: 2 } };
    await save(ann, NOTHING_SAVED, mine);
    const guest = savedDataSchema.parse(JSON.parse(JSON.stringify(data)));
    await importData(db, ann, guest);
    await importData(db, ann, guest);
    expect((await load(ann)).saved).toEqual({ ...data, log: { ...data.log, ...mine.log }, likes: mine.likes });
  });
  it("still takes what a page opened before there were likes and follows sends", async () => {
    await save(ann, NOTHING_SAVED, data);
    const nothing = { put: [], remove: [] };
    await applyChanges(db, ann, changesSchema.parse({ log: { put: {}, remove: [] }, actors: nothing, scenes: nothing }));
    await importData(db, ann, savedDataSchema.parse({ log: {}, additions: { actors: [], scenes: [] } }));
    expect((await load(ann)).saved).toEqual(data);
  });
  it("finds nothing to send when nothing changed", () => {
    expect(diffData(data, data)).toBeNull();
    expect(diffData(data, { ...data, log: { ...data.log } })).toBeNull();
  });
  it("refuses more than an account may hold, keeping what was there", async () => {
    await save(ann, NOTHING_SAVED, data);
    const actors = Array.from({ length: 501 }, (_, i) => ({ ...actor, id: `a${i}` }));
    await expect(importData(db, ann, { ...NOTHING_SAVED, additions: { actors, scenes: [] } })).rejects.toThrow(/too many/);
    expect((await load(ann)).saved).toEqual(data);
  }, 30_000);
});

describe("privacy", () => {
  it("keeps two people's data apart, even with the same ids", async () => {
    await save(ann, NOTHING_SAVED, data);
    await savePhoto(db, ann, actor.id, { type: "image/gif", bytes: gif });
    expect(await load(bob)).toEqual({ saved: NOTHING_SAVED, photos: {} });
    expect(await loadPhoto(db, bob, actor.id)).toBeUndefined();

    const before = await load(ann);
    const bobs: SavedData = { likes: { c1: 5 }, follows: { [actor.id]: 6 }, log: { c1: { seen: true, at: 2 } }, additions: { actors: [{ ...actor, name: "Bob’s" }], scenes: [scene] } };
    await save(bob, NOTHING_SAVED, bobs);
    await deletePhoto(db, bob, actor.id);
    await save(bob, bobs, NOTHING_SAVED);
    expect(await load(ann)).toEqual(before);
  });
  it("deletes everything with the account, and nobody else's", async () => {
    for (const id of [ann, bob]) {
      await save(id, NOTHING_SAVED, data);
      await savePhoto(db, id, actor.id, { type: "image/gif", bytes: gif });
    }
    await db.deleteFrom("user" as never).where("id" as never, "=", ann as never).execute();
    expect(await load(ann)).toEqual({ saved: NOTHING_SAVED, photos: {} });
    expect((await load(bob)).saved).toEqual(data);
  });
});

describe("pictures", () => {
  it("stores the exact bytes and replaces the old one", async () => {
    const first = await savePhoto(db, ann, "x", { type: "image/png", bytes: new Uint8Array([1]) });
    const second = await savePhoto(db, ann, "x", { type: "image/gif", bytes: gif });
    expect(second).not.toBe(first);
    const photo = await loadPhoto(db, ann, "x");
    expect([photo?.type, ...(photo?.bytes ?? [])]).toEqual(["image/gif", ...gif]);
  });
  it("recognizes pictures by their contents", () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(imageType(gif)).toBe("image/gif");
    expect(imageType(bytes("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(imageType(bytes("<svg onload=alert(1)>"))).toBeNull();
    expect(imageType(new Uint8Array())).toBeNull();
  });
});

describe("uploaded files", () => {
  const mp4 = (size: number, fill = 7) => {
    const bytes = new Uint8Array(size).fill(fill);
    bytes.set([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")]);
    return bytes;
  };
  const upload = async (userId: string, id: string, bytes: Uint8Array) => {
    await startFile(db, userId, id, bytes.length);
    for (let part = 0; part * PART_SIZE < bytes.length; part++) {
      expect(await savePart(db, userId, id, part, bytes.slice(part * PART_SIZE, (part + 1) * PART_SIZE))).toBe(true);
    }
    return finishFile(db, userId, id);
  };
  const showing = (fileId: string): SavedData => ({
    ...NOTHING_SAVED,
    log: {},
    additions: { actors: [], scenes: [{ ...scene, youtubeId: null, format: "vertical", media: { kind: "upload", type: "video", fileId } }] },
  });

  it("puts the parts back together, a range at a time", async () => {
    const bytes = mp4(PART_SIZE + 10);
    expect(await upload(ann, "f1", bytes)).toBe(true);
    expect(await findFile(db, ann, "f1")).toEqual({ type: "video/mp4", size: bytes.length });
    expect(await readFileBytes(db, ann, "f1", 2, 7)).toEqual(bytes.slice(2, 8));
    expect(await readFileBytes(db, ann, "f1", PART_SIZE, PART_SIZE + 9)).toEqual(bytes.slice(PART_SIZE));
    expect(await startFile(db, ann, "f1", bytes.length)).toBe(true);
  });
  it("won't finish with a part missing, or keep something that isn't a video or picture", async () => {
    await startFile(db, ann, "f1", PART_SIZE + 10);
    expect(await savePart(db, ann, "f1", 1, new Uint8Array(11))).toBe(false);
    expect(await savePart(db, ann, "f1", 2, new Uint8Array(10))).toBe(false);
    expect(await savePart(db, ann, "f1", 1, new Uint8Array(10))).toBe(true);
    expect(await finishFile(db, ann, "f1")).toBe(false);
    expect(await findFile(db, ann, "f1")).toBeNull();
    expect(await upload(ann, "f2", new TextEncoder().encode("<html><script>alert(1)</script>"))).toBe(false);
  });
  it("keeps the old file until its replacement is saved, then deletes it", async () => {
    await upload(ann, "old", mp4(20));
    await save(ann, NOTHING_SAVED, showing("old"));
    await upload(ann, "new", mp4(20));
    expect(await findFile(db, ann, "old")).not.toBeNull();
    await save(ann, showing("old"), showing("new"));
    expect((await load(ann)).saved).toEqual(showing("new"));
    expect(await findFile(db, ann, "old")).toBeNull();
    await save(ann, showing("old"), showing("new"));
    expect(await findFile(db, ann, "new")).not.toBeNull();
    await save(ann, showing("new"), NOTHING_SAVED);
    expect(await findFile(db, ann, "new")).toBeNull();
  });
  it("keeps a scene's thumbnail until it is changed or removed", async () => {
    const withThumb = (thumbnailId: string | null): SavedData => ({ ...NOTHING_SAVED, additions: { actors: [], scenes: [{ ...scene, thumbnailId }] } });
    await upload(ann, "t1", gif);
    await save(ann, NOTHING_SAVED, withThumb("t1"));
    expect((await load(ann)).saved).toEqual(withThumb("t1"));
    await sql`update files set created_at = now() - interval '2 days'`.execute(db);
    await upload(ann, "t2", gif);
    expect(await findFile(db, ann, "t1")).not.toBeNull();
    await save(ann, withThumb("t1"), withThumb("t2"));
    expect(await findFile(db, ann, "t1")).toBeNull();
    await save(ann, withThumb("t2"), withThumb(null));
    expect(await findFile(db, ann, "t2")).toBeNull();
  });
  it("keeps the old file when saving the replacement fails", async () => {
    await upload(ann, "old", mp4(20));
    await save(ann, NOTHING_SAVED, showing("old"));
    const scenes = Array.from({ length: 3001 }, (_, i) => ({ ...scene, id: `n${i}` }));
    const tooMuch = { ...NOTHING_SAVED, additions: { actors: [], scenes: [...showing("new").additions.scenes, ...scenes] } };
    await expect(save(ann, showing("old"), tooMuch)).rejects.toThrow(/too many/);
    expect((await load(ann)).saved).toEqual(showing("old"));
    expect(await findFile(db, ann, "old")).not.toBeNull();
  }, 60_000);
  it("keeps people's files apart and within limits", async () => {
    await upload(ann, "f1", mp4(20));
    expect(await findFile(db, bob, "f1")).toBeNull();
    expect(await savePart(db, bob, "f1", 0, mp4(20))).toBe(false);
    await expect(readFileBytes(db, bob, "f1", 0, 5)).rejects.toThrow();
    await expect(startFile(db, ann, "f2", MAX_FILE + 1)).rejects.toThrow(/too big/);
    for (const id of ["a", "b"]) await startFile(db, ann, id, MAX_FILE);
    await expect(startFile(db, ann, "c", MAX_FILE)).rejects.toThrow(/make room/);
  });
  it("tells files by their contents", () => {
    expect(fileType(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))).toBe("video/webm");
    expect(fileType(new TextEncoder().encode("1234ftypqt  "))).toBe("video/mp4");
    expect(fileType(new TextEncoder().encode("1234ftypheic"))).toBeNull();
  });
});
