import { linkedPlayerSchema } from "@/lib/schema";
import { findPicture } from "@/server/video-picture";

const DAY = 60 * 60 * 24;

/** The picture another site shows for its video. It comes through here because some sites only show it to themselves. */
export async function GET(request: Request) {
  // Only this site's own pages may use it.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const player = linkedPlayerSchema.safeParse({ url: params.get("url"), page: params.get("page") ?? undefined });
  if (!player.success) return new Response(null, { status: 400 });
  const picture = await findPicture(player.data);
  if (!picture) return new Response(null, { status: 404, headers: { "Cache-Control": "private, max-age=600" } });
  return new Response(new Uint8Array(picture.bytes), {
    headers: {
      "Content-Type": picture.type,
      "Cache-Control": `private, max-age=${DAY}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
