import { type FilmsPage, MAX_QUERY } from "@/lib/catalogue";
import { searchFilms } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { withPosters } from "@/server/tmdb";

/** Films in the catalogue by title, or the best known. The same for everyone, so any cache may keep it. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q") ?? "";
  if (query.length > MAX_QUERY) return Response.json({ error: "That search isn’t valid." }, { status: 400 });
  try {
    const films = await withPosters(await searchFilms(await getDb(), query));
    return Response.json({ films } satisfies FilmsPage, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" },
    });
  } catch (error) {
    console.error("Film search failed:", error);
    return Response.json({ error: "Search failed." }, { status: 500 });
  }
}
