import { beforeEach, describe, expect, it, vi } from "vitest";
import { createActor } from "./collection";
import { type Me, withoutActor } from "./saved-data";

const kajal = createActor({ name: "Kajal", regions: ["Telugu"], tagline: "" }, []);
const other = createActor({ name: "Other", regions: ["Telugu"], tagline: "" }, []);
const me: Me = { user: { id: "u", name: "Ann", email: "ann@example.com" }, log: {}, additions: { actors: [kajal, other], scenes: [] }, likes: {}, follows: {}, photos: {} };
const deleteKajal = (data: Parameters<typeof withoutActor>[0]) => withoutActor(data, kajal);

/** The store of someone logged in, whose saves the server answers with `patch`. */
async function open(patch: (body: string) => Promise<Response>) {
  vi.resetModules();
  const fetch = vi.fn(async (_: string, init?: RequestInit) => (init?.method === "PATCH" ? patch(String(init.body)) : Response.json(me)));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("addEventListener", () => {});
  const { accountStore } = await import("./account-store");
  accountStore.subscribe(() => {});
  await vi.waitFor(() => expect(accountStore.getAccount().status).toBe("user"));
  return { store: accountStore, names: () => accountStore.getAdditions().actors.map((a) => a.name) };
}

beforeEach(() => vi.unstubAllGlobals());

describe("changes that wait for the account", () => {
  it.each([
    ["the server fails", async () => new Response("", { status: 500 }), /try again/i],
    ["there is no connection", async () => Promise.reject(new Error("offline")), /try again/i],
    ["they were logged out", async () => new Response("", { status: 401 }), /log in/i],
  ])("change nothing when %s, and say so", async (_, patch, message) => {
    const { store, names } = await open(patch);
    await expect(store.updateOnceSaved(deleteKajal)).rejects.toThrow(message);
    expect(names()).toEqual(["Kajal", "Other"]);
  });
  it("show only after the account has them", async () => {
    let answer: (res: Response) => void = () => {};
    const { store, names } = await open(() => new Promise((resolve) => (answer = resolve)));
    const deleting = store.updateOnceSaved(deleteKajal);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/me", expect.objectContaining({ method: "PATCH" })));
    expect(names()).toEqual(["Kajal", "Other"]);
    answer(new Response(null, { status: 204 }));
    await deleting;
    expect(names()).toEqual(["Other"]);
  });
  it("keep an edit made while they were being saved", async () => {
    const bodies: string[] = [];
    let answer: (res: Response) => void = () => {};
    const { store, names } = await open((body) => {
      bodies.push(body);
      return bodies.length === 1 ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(new Response(null, { status: 204 }));
    });
    const deleting = store.updateOnceSaved(deleteKajal);
    await vi.waitFor(() => expect(bodies).toHaveLength(1));
    store.updateAdditions((c) => ({ ...c, actors: c.actors.map((a) => ({ ...a, name: `${a.name}!` })) }));
    answer(new Response(null, { status: 204 }));
    await deleting;
    expect(names()).toEqual(["Other!"]);
    expect(await store.readyToLeave()).toBe(true);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toContain("Other!");
    expect(bodies[1]).not.toContain("Kajal");
  });
});
