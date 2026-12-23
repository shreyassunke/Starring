import type { FilmChoices } from "@/lib/catalogue";
import { findFilmChoices } from "@/server/catalogue";
import { getDb } from "@/server/db";

/** An actor's film titles, for the Add page to suggest. */
export async function GET(_request: Request, { params }: RouteContext<"/api/actors/[slug]/films">) {
  const { slug } = await params;
  try {
    const films = await findFilmChoices(await getDb(), slug);
    return Response.json({ films } satisfies FilmChoices, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" },
    });
  } catch (error) {
    console.error(`Loading films for ${slug} failed:`, error);
    return Response.json({ error: "Those films couldn’t be loaded." }, { status: 500 });
  }
}
