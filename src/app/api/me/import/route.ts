import { savedDataSchema } from "@/lib/saved-data";
import { importData } from "@/server/user-data";
import { readJson, withUser } from "@/server/with-user";

/** Moves what a browser saved before logging in into the account. */
export function POST(request: Request) {
  return withUser(request, async (db, userId) => {
    const data = await readJson(request, savedDataSchema);
    if (data instanceof Response) return data;
    await importData(db, userId, data);
    return new Response(null, { status: 204 });
  });
}
