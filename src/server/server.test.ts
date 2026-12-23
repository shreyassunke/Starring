import { PGlite } from "@electric-sql/pglite";
import { Kysely, PGliteDialect } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createActor, seed } from "@/lib/collection";
import { NOTHING_SAVED, type SavedData, changesSchema, diffData, savedDataSchema } from "@/lib/saved-data";
import { createAuth } from "./auth";
import type { Database, Db } from "./db";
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

const actor = createActor({ name: "Kajal", regions: ["Telugu", "Tamil"], tagline: "It’s \"great\"" }, []);
const scene = { ...seed.scenes[0]!, id: "c1", actorId: actor.id };
const data: SavedData = {
  log: { c1: { seen: true, at: 1_700_000_000_123, rating: 4, note: "Wow" }, s0: { seen: true, at: 5 } },
  additions: { actors: [actor], scenes: [scene] },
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
  db = new Kysely<Database>({ dialect: new PGliteDialect({ pglite: new PGlite() }) });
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
  it("keeps the order things were added in", async () => {
    const actors = ["B", "A", "C"].map((name) => ({ ...actor, id: name, name }));
    await importData(db, ann, { log: {}, additions: { actors, scenes: [] } });
    expect((await load(ann)).saved.additions.actors.map((a) => a.id)).toEqual(["B", "A", "C"]);
  });
  it("moves a guest's data in without replacing what the account has", async () => {
    const mine: SavedData = { log: { s0: { seen: true, at: 1, note: "Mine" } }, additions: { actors: [], scenes: [] } };
    await save(ann, NOTHING_SAVED, mine);
    const guest = savedDataSchema.parse(JSON.parse(JSON.stringify(data)));
    await importData(db, ann, guest);
    await importData(db, ann, guest);
    expect((await load(ann)).saved).toEqual({ ...data, log: { ...data.log, ...mine.log } });
  });
  it("finds nothing to send when nothing changed", () => {
    expect(diffData(data, data)).toBeNull();
    expect(diffData(data, { ...data, log: { ...data.log } })).toBeNull();
  });
  it("refuses more than an account may hold, keeping what was there", async () => {
    await save(ann, NOTHING_SAVED, data);
    const actors = Array.from({ length: 501 }, (_, i) => ({ ...actor, id: `a${i}` }));
    await expect(importData(db, ann, { log: {}, additions: { actors, scenes: [] } })).rejects.toThrow(/too many/);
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
    const bobs: SavedData = { log: { c1: { seen: true, at: 2 } }, additions: { actors: [{ ...actor, name: "Bob’s" }], scenes: [scene] } };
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
