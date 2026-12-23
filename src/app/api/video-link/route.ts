import { z } from "zod";
import type { LinkedVideo } from "@/lib/schema";
import { LinkProblem, findVideo } from "@/server/video-link";
import { readJson } from "@/server/with-user";

const bodySchema = z.object({ url: z.string().min(1).max(2000) });

/** Finds the video behind a pasted link. */
export async function POST(request: Request) {
  // Only this site's own pages may use it.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "Not allowed" }, { status: 403 });
  const body = await readJson(request, bodySchema);
  if (body instanceof Response) return body;
  try {
    return Response.json((await findVideo(body.url)) satisfies LinkedVideo);
  } catch (error) {
    if (error instanceof LinkProblem) return Response.json({ error: error.message }, { status: 422 });
    console.error("Reading a video link failed:", error);
    return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
  }
}
