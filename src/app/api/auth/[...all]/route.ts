import { getAuth } from "@/server/auth";

async function handler(request: Request): Promise<Response> {
  try {
    return await (await getAuth()).handler(request);
  } catch (error) {
    console.error("Log-in request failed:", error);
    return Response.json({ message: "Something went wrong." }, { status: 500 });
  }
}

export { handler as GET, handler as POST };
