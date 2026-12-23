import type { z } from "zod";
import { USER_HEADER } from "@/lib/saved-data";
import { getAuth } from "./auth";
import { type Db, getDb } from "./db";
import { TooMuchData } from "./user-data";

const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Runs `work` for whoever is logged in, or answers with an error. */
export async function withUser(
  request: Request,
  work: (db: Db, userId: string) => Promise<Response>,
): Promise<Response> {
  try {
    const session = await (await getAuth()).api.getSession({ headers: request.headers });
    if (!session) return fail(401, "Log in first.");
    // A page left open while someone else logged in must not write to their account. Other
    // websites can't send this header either, so they can't make changes on a user's behalf.
    if (request.method !== "GET" && request.headers.get(USER_HEADER) !== session.user.id) {
      return fail(409, "A different account is logged in.");
    }
    return await work(await getDb(), session.user.id);
  } catch (error) {
    if (error instanceof TooMuchData) return fail(413, error.message);
    console.error(`${request.method} ${new URL(request.url).pathname} failed:`, error);
    return fail(500, "Something went wrong.");
  }
}

/** The body, or null when it is larger than `limit` bytes. */
export async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const body = new Uint8Array(await request.arrayBuffer());
  return body.length > limit ? null : body;
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T | Response> {
  const body = await readBody(request, 4 * 1024 * 1024);
  if (!body) return fail(413, "That is too much at once.");
  try {
    return schema.parse(JSON.parse(new TextDecoder().decode(body)));
  } catch {
    return fail(400, "That data isn't valid.");
  }
}
