import { MAX_SAVED_PHOTO } from "@/lib/photo";
import { deletePhoto, imageType, loadPhoto, savePhoto } from "@/server/user-data";
import { readBody, withUser } from "@/server/with-user";

type Context = RouteContext<"/api/me/photos/[actorId]">;

/** The URL carries the picture's version, so browsers can keep it for good. */
export function GET(request: Request, { params }: Context) {
  return withUser(request, async (db, userId) => {
    const photo = await loadPhoto(db, userId, (await params).actorId);
    if (!photo) return Response.json({ error: "No picture" }, { status: 404 });
    return new Response(new Uint8Array(photo.bytes), {
      headers: {
        "Content-Type": photo.type,
        "Cache-Control": "private, max-age=31536000, immutable",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}

export function PUT(request: Request, { params }: Context) {
  return withUser(request, async (db, userId) => {
    const { actorId } = await params;
    const bytes = await readBody(request, MAX_SAVED_PHOTO);
    if (!bytes) return Response.json({ error: "That picture is too big." }, { status: 413 });
    const type = imageType(bytes);
    if (!type || actorId.length > 100) return Response.json({ error: "That isn't a picture." }, { status: 400 });
    return Response.json({ version: await savePhoto(db, userId, actorId, { type, bytes }) });
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withUser(request, async (db, userId) => {
    await deletePhoto(db, userId, (await params).actorId);
    return new Response(null, { status: 204 });
  });
}
