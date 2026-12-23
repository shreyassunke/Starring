import { type Me, changesSchema } from "@/lib/saved-data";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { applyChanges, loadUserData } from "@/server/user-data";
import { readJson, withUser } from "@/server/with-user";

/** Who is logged in and everything they saved, or `{ user: null }`. */
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const session = await (await getAuth()).api.getSession({ headers: request.headers });
    if (!session) return Response.json({ user: null } satisfies Me, { headers });
    const { id, name, email } = session.user;
    const data = await loadUserData(await getDb(), id);
    return Response.json({ user: { id, name, email }, ...data } satisfies Me, { headers });
  } catch (error) {
    console.error("Loading the account failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500, headers });
  }
}

export function PATCH(request: Request) {
  return withUser(request, async (db, userId) => {
    const changes = await readJson(request, changesSchema);
    if (changes instanceof Response) return changes;
    await applyChanges(db, userId, changes);
    return new Response(null, { status: 204 });
  });
}
