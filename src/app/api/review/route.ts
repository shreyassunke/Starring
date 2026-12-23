import { z } from "zod";
import { findPerson } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { CannotApprove, approvalSchema, approveClip, dropFromQueues, loadQueues, loadShared, saveShared, skip } from "@/server/review";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("skip"), youtubeId: approvalSchema.shape.youtubeId }),
  approvalSchema.extend({ action: z.literal("approve") }),
]);

const fail = (status: number, error: string) => Response.json({ error }, { status });

/** Saves what a reviewer decided about a clip. It edits the project's own files, so it exists only in `npm run dev`. */
export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  // Another website open in the same browser could otherwise send this.
  if (request.headers.get("sec-fetch-site") !== "same-origin" || !request.headers.get("content-type")?.startsWith("application/json")) {
    return fail(403, "Use the review page.");
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400, "Something on the form isn’t valid.");
  const decision = body.data;
  try {
    if (decision.action === "skip") {
      await skip(decision.youtubeId);
    } else {
      const candidate = (await loadQueues()).flatMap((q) => q.candidates).find((c) => c.youtubeId === decision.youtubeId);
      if (!candidate) return fail(404, "That clip is no longer waiting for review.");
      const lead = await findPerson(await getDb(), decision.actorSlug);
      if (!lead?.films.some((f) => f.id === candidate.filmId)) return fail(400, "That actor isn’t in this film.");
      const files = await loadShared();
      await saveShared(files, approveClip(files, candidate, lead, decision));
    }
    await dropFromQueues(decision.youtubeId);
    return Response.json({ done: true });
  } catch (error) {
    if (error instanceof CannotApprove) return fail(400, error.message);
    console.error("Saving a review failed:", error);
    return fail(500, "That couldn’t be saved. The reason is in the terminal.");
  }
}
