import { useSyncExternalStore } from "react";
import { z } from "zod";
import { accountStore } from "./account-store";
import { foundSchema, withFound } from "./found";
import type { Actor } from "./schema";

/** Asks the server who the actors someone added are, and saves the answers with their data. */

export type Lookup =
  | { status: "looking" }
  /** Saved. The clips may still be missing because YouTube couldn't be asked. */
  | { status: "done"; clipsFailed: boolean }
  /** Nobody by that name makes films in those cinemas. */
  | { status: "none" }
  | { status: "failed"; message: string };

/** What happened since the page loaded. A new name or cinema is a new question. */
let lookups: Readonly<Record<string, Lookup>> = {};
const listeners = new Set<() => void>();
const keyOf = ({ id, name, regions }: Actor) => JSON.stringify([id, name, regions]);

function note(actor: Actor, lookup: Lookup) {
  lookups = { ...lookups, [keyOf(actor)]: lookup };
  listeners.forEach((l) => l());
}

const FAILED = "The biography, films and clips couldn’t be loaded. Check your connection and try again.";
const errorSchema = z.object({ error: z.string() });

async function ask(actor: Actor): Promise<Lookup> {
  try {
    const res = await fetch("/api/actors/lookup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: actor.name, regions: actor.regions }),
    });
    const body: unknown = await res.json();
    if (!res.ok) return { status: "failed", message: errorSchema.safeParse(body).data?.error ?? FAILED };
    const { person, clips, clipsFailed } = foundSchema.parse(body);
    if (!person) return { status: "none" };
    accountStore.updateAdditions((c) => withFound(c, actor, { person, clips }));
    return { status: "done", clipsFailed };
  } catch {
    return { status: "failed", message: FAILED };
  }
}

/** One at a time, so that a long list doesn't flood the sources. */
let queue: Promise<void> = Promise.resolve();

/** Looks an actor up. Does nothing if that already happened on this page, unless it is asked to try `again`. */
export function lookUp(actor: Actor, again = false) {
  const before = lookups[keyOf(actor)];
  if (before && (!again || before.status === "looking")) return;
  note(actor, { status: "looking" });
  queue = queue.then(async () => note(actor, await ask(actor)));
}

export function useLookup(actor: Actor): Lookup | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => lookups[keyOf(actor)],
    () => undefined,
  );
}
