import { findClip } from "@/lib/clip-search";
import { seed } from "@/lib/collection";
import type { ClipResponse } from "@/lib/schema";

/**
 * Finds an official clip for a scene that has none, or whose chosen clip stopped playing.
 * Only scenes in the collection are looked up, so nobody can spend the quota on other searches.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/clips/[sceneId]">) {
  const { sceneId } = await params;
  const scene = seed.scenes.find((s) => s.id === sceneId);
  const actor = seed.actors.find((a) => a.id === scene?.actorId);
  if (!scene || !actor) return Response.json({ error: "Unknown scene" }, { status: 404 });

  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return Response.json({ clip: null } satisfies ClipResponse);

  try {
    const clip = await findClip(scene, actor.name, key);
    return Response.json({ clip } satisfies ClipResponse, {
      headers: { "Cache-Control": "public, max-age=3600, s-maxage=86400" },
    });
  } catch (error) {
    console.error(`Clip lookup failed for ${sceneId}:`, error);
    return Response.json({ error: "Clip lookup failed" }, { status: 502 });
  }
}
