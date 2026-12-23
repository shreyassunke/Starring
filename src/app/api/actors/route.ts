import { z } from "zod";
import { type ActorsPage, MAX_QUERY } from "@/lib/catalogue";
import { regionSchema } from "@/lib/schema";
import { isCursor, searchPeople } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { withPortraits } from "@/server/tmdb";

const searchSchema = z.object({
  query: z.string().max(MAX_QUERY),
  region: regionSchema.optional(),
  after: z.string().refine(isCursor).optional(),
});

/** Actors in the catalogue, 48 at a time. The same for everyone, so any cache may keep it. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const search = searchSchema.safeParse({
    query: params.get("q") ?? "",
    region: params.get("region") ?? undefined,
    after: params.get("after") ?? undefined,
  });
  if (!search.success) return Response.json({ error: "That search isn’t valid." }, { status: 400 });
  try {
    const { people, after } = await searchPeople(await getDb(), search.data);
    return Response.json({ people: await withPortraits(people), after } satisfies ActorsPage, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" },
    });
  } catch (error) {
    console.error("Actor search failed:", error);
    return Response.json({ error: "Search failed." }, { status: 500 });
  }
}
