import { sql } from "kysely";
import { MAX_FILE, PART_SIZE, partCount, partLength } from "@/lib/file-parts";
import type { Db } from "./db";
import { TooMuchData, imageType } from "./user-data";

// As in user-data.ts, every query names the user.

const MB = 1024 * 1024;
const MAX_PER_USER = 150 * MB;
/** Uploads share the database with everyone's accounts. Neon's free plan holds 500 MB in all. */
const MAX_IN_TOTAL = 300 * MB;

const HEIF = ["heic", "heix", "heim", "heis", "hevc", "mif1", "msf1"];

/** The file's real type, read from its first bytes rather than taken on trust. */
export function fileType(bytes: Uint8Array): string | null {
  const image = imageType(bytes);
  if (image) return image;
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  // iPhone .mov files are the same format under another name.
  if (text(4, 8) === "ftyp") return HEIF.includes(text(8, 12)) ? null : "video/mp4";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  return null;
}

/** Makes room for a file. True when it has already arrived in full, so there is nothing to send. */
export async function startFile(db: Db, userId: string, id: string, size: number): Promise<boolean> {
  if (size > MAX_FILE) throw new TooMuchData(`That file is too big. The limit is ${MAX_FILE / MB} MB.`);
  return db.transaction().execute(async (tx) => {
    // Uploads that were given up on, or whose scene was never saved.
    await sql`delete from files f where f.user_id = ${userId} and f.created_at < now() - interval '1 day'
      and not exists (select 1 from scenes s where s.user_id = f.user_id and s.media->>'fileId' = f.id)`.execute(tx);
    const old = await tx.selectFrom("files").select("type").where("user_id", "=", userId).where("id", "=", id).executeTakeFirst();
    if (old?.type) return true;
    await tx.deleteFrom("files").where("user_id", "=", userId).where("id", "=", id).execute();
    const { rows } = await sql<{ mine: string; total: string }>`select
      coalesce(sum(size) filter (where user_id = ${userId}), 0) as mine, coalesce(sum(size), 0) as total from files`.execute(tx);
    if (Number(rows[0]?.mine) + size > MAX_PER_USER) {
      throw new TooMuchData(`Your account can hold ${MAX_PER_USER / MB} MB of files. Remove some to make room.`);
    }
    if (Number(rows[0]?.total) + size > MAX_IN_TOTAL) {
      throw new TooMuchData("There’s no room for more files right now. Paste a link instead.");
    }
    await tx.insertInto("files").values({ user_id: userId, id, size, type: null }).execute();
    return false;
  });
}

/** False when the part doesn't belong to an upload in progress. */
export async function savePart(db: Db, userId: string, fileId: string, part: number, bytes: Uint8Array): Promise<boolean> {
  const file = await db.selectFrom("files").select(["size", "type"]).where("user_id", "=", userId).where("id", "=", fileId).executeTakeFirst();
  if (!file || file.type || !Number.isInteger(part) || part < 0 || part >= partCount(file.size)) return false;
  if (bytes.length !== partLength(file.size, part)) return false;
  // Drivers send binary as hex, which is twice the size and very slow in the local database.
  const base64 = Buffer.from(bytes).toString("base64");
  await sql`insert into file_parts (user_id, file_id, part, bytes)
    values (${userId}, ${fileId}, ${part}, decode(${base64}, 'base64'))
    on conflict (user_id, file_id, part) do update set bytes = excluded.bytes`.execute(db);
  return true;
}

/** Checks that everything arrived and is a video or picture. A file that isn't is deleted. */
export async function finishFile(db: Db, userId: string, fileId: string): Promise<boolean> {
  const { rows } = await sql<{ size: number; parts: string; head: Uint8Array | null }>`select f.size,
    (select count(*) from file_parts p where p.user_id = f.user_id and p.file_id = f.id) as parts,
    (select substring(p.bytes from 1 for 16) from file_parts p where p.user_id = f.user_id and p.file_id = f.id and p.part = 0) as head
    from files f where f.user_id = ${userId} and f.id = ${fileId}`.execute(db);
  const file = rows[0];
  if (!file || Number(file.parts) !== partCount(file.size) || !file.head) return false;
  const type = fileType(file.head);
  if (!type) {
    await db.deleteFrom("files").where("user_id", "=", userId).where("id", "=", fileId).execute();
    return false;
  }
  await db.updateTable("files").set({ type }).where("user_id", "=", userId).where("id", "=", fileId).execute();
  return true;
}

export async function findFile(db: Db, userId: string, fileId: string): Promise<{ type: string; size: number } | null> {
  const file = await db.selectFrom("files").select(["type", "size"]).where("user_id", "=", userId).where("id", "=", fileId).executeTakeFirst();
  return file?.type ? { type: file.type, size: file.size } : null;
}

/** Bytes `start` to `end`, both included, which must lie within one part. */
export async function readFileBytes(db: Db, userId: string, fileId: string, start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
  const part = Math.floor(start / PART_SIZE);
  const from = start - part * PART_SIZE + 1;
  const { rows } = await sql<{ base64: string }>`select encode(substring(bytes from ${from}::int for ${end - start + 1}::int), 'base64') as base64
    from file_parts where user_id = ${userId} and file_id = ${fileId} and part = ${part}`.execute(db);
  if (!rows[0]) throw new Error("A part of the file is missing");
  return new Uint8Array(Buffer.from(rows[0].base64, "base64"));
}
