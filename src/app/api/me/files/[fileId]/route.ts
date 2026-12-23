import { z } from "zod";
import { PART_SIZE, partCount, partLength, rangeWithinPart } from "@/lib/file-parts";
import { findFile, finishFile, readFileBytes, savePart, startFile } from "@/server/files";
import { readBody, readJson, withUser } from "@/server/with-user";

type Context = RouteContext<"/api/me/files/[fileId]">;

const fail = (status: number, error: string) => Response.json({ error }, { status });

const stepSchema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("start"), size: z.number().int().positive() }),
  z.object({ step: z.literal("finish") }),
]);

/** Players ask for ranges. Each answer stays within one part, and they ask again for more. */
export function GET(request: Request, { params }: Context) {
  return withUser(request, async (db, userId) => {
    const { fileId } = await params;
    const file = await findFile(db, userId, fileId);
    if (!file) return fail(404, "No file");
    const headers = {
      "Content-Type": file.type,
      "Accept-Ranges": "bytes",
      // A file never changes; a replacement gets a new id.
      "Cache-Control": "private, max-age=31536000, immutable",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    };
    const asked = request.headers.get("range");
    if (asked) {
      const range = rangeWithinPart(asked, file.size);
      if (!range) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
      const { start, end } = range;
      return new Response(await readFileBytes(db, userId, fileId, start, end), {
        status: 206,
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${file.size}` },
      });
    }
    let part = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (part >= partCount(file.size)) return controller.close();
        const start = part * PART_SIZE;
        controller.enqueue(await readFileBytes(db, userId, fileId, start, start + partLength(file.size, part) - 1));
        part++;
      },
    });
    return new Response(body, { headers: { ...headers, "Content-Length": String(file.size) } });
  });
}

/** Starts or finishes an upload. The parts in between go to PUT. */
export function POST(request: Request, { params }: Context) {
  return withUser(request, async (db, userId) => {
    const { fileId } = await params;
    const body = await readJson(request, stepSchema);
    if (body instanceof Response) return body;
    if (!/^[\w-]{1,100}$/.test(fileId)) return fail(400, "That data isn't valid.");
    if (body.step === "start") return Response.json({ complete: await startFile(db, userId, fileId, body.size) });
    if (!(await finishFile(db, userId, fileId))) return fail(400, "That file isn’t a video or picture we can use.");
    return Response.json({ complete: true });
  });
}

export function PUT(request: Request, { params }: Context) {
  return withUser(request, async (db, userId) => {
    const { fileId } = await params;
    const part = Number(new URL(request.url).searchParams.get("part") ?? NaN);
    const bytes = await readBody(request, PART_SIZE);
    if (!bytes || !(await savePart(db, userId, fileId, part, bytes))) return fail(400, "That part doesn't fit the upload.");
    return new Response(null, { status: 204 });
  });
}
