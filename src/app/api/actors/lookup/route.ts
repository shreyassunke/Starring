import { z } from "zod";
import type { Found } from "@/lib/found";
import { regionSchema } from "@/lib/schema";
import { LookupFailed, lookUpActor } from "@/server/actor-lookup";
import { getDb } from "@/server/db";

/** Wikidata can take a while over someone with hundreds of films. */
export const maxDuration = 300;

const bodySchema = z.object({ name: z.string().trim().min(1).max(100), regions: z.array(regionSchema).min(1).max(10) });

const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Who an actor someone added is, and clips of them. It works without an account and saves nothing about who asks. */
export async function POST(request: Request) {
  // Another website could otherwise use up the day's lookups.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return fail(403, "Use the app.");
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400, "That actor isn’t valid.");
  try {
    return Response.json((await lookUpActor(await getDb(), body.data)) satisfies Found);
  } catch (error) {
    if (error instanceof LookupFailed) return fail(502, error.message);
    console.error("Looking up an actor failed:", error);
    return fail(500, "Something went wrong. Try again in a few minutes.");
  }
}
