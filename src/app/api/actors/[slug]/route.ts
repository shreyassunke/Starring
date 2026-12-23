import type { Person } from "@/lib/catalogue";
import { getDb } from "@/server/db";
import { loadPersonPage } from "@/server/person-page";

/** Everything about someone in the catalogue, for the profile of an actor a person added. */
export async function GET(_request: Request, { params }: RouteContext<"/api/actors/[slug]">) {
  const { slug } = await params;
  try {
    const person = await loadPersonPage(await getDb(), slug);
    if (!person) return Response.json({ error: "Unknown actor" }, { status: 404 });
    return Response.json(person satisfies Person, { headers: { "Cache-Control": "public, max-age=300, s-maxage=3600" } });
  } catch (error) {
    console.error(`Loading ${slug} failed:`, error);
    return Response.json({ error: "That actor couldn’t be loaded." }, { status: 500 });
  }
}
