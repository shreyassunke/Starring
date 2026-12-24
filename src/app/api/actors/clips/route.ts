import { z } from "zod";
import { type FollowedPeople, MOST_FOLLOWED } from "@/lib/catalogue";
import { findClipsOf } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { withPortraits } from "@/server/tmdb";

const slugsSchema = z.array(z.string().min(1).max(100)).min(1).max(MOST_FOLLOWED);

/** The clips found for these actors: `?slug=a&slug=b`. The same for everyone, and it doesn't say who asked. */
export async function GET(request: Request) {
  const slugs = slugsSchema.safeParse(new URL(request.url).searchParams.getAll("slug"));
  if (!slugs.success) return Response.json({ error: "Those actors aren’t valid." }, { status: 400 });
  try {
    const people = await withPortraits(await findClipsOf(await getDb(), slugs.data));
    return Response.json({ people } satisfies FollowedPeople, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" },
    });
  } catch (error) {
    console.error("Loading clips failed:", error);
    return Response.json({ error: "Those clips couldn’t be loaded." }, { status: 500 });
  }
}
