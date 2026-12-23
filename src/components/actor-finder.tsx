"use client";

import { useEffect } from "react";
import { lookUp, useLookup } from "@/lib/actor-lookup";
import { incompleteActors } from "@/lib/found";
import { useCollection, useHydrated } from "@/lib/hooks";
import type { Actor } from "@/lib/schema";

/** On every page, fills in the actors someone added who have no facts or clips yet. */
export function ActorFinder() {
  const hydrated = useHydrated();
  const { additions } = useCollection();
  useEffect(() => {
    if (hydrated) incompleteActors(additions).forEach((actor) => lookUp(actor));
  }, [hydrated, additions]);
  return null;
}

/** What is happening with an added actor's facts and clips, when there is something to say. */
export function LookupStatus({ actor }: { actor: Actor }) {
  const lookup = useLookup(actor);
  const again = () => lookUp(actor, true);
  if (lookup?.status === "looking") return <LookupMessage>Looking for their biography, films and clips…</LookupMessage>;
  if (lookup?.status === "failed") return <LookupMessage onRetry={again}>{lookup.message}</LookupMessage>;
  if (lookup?.status === "done" && lookup.clipsFailed) {
    return <LookupMessage onRetry={again}>We couldn’t look for clips just now.</LookupMessage>;
  }
  if (lookup?.status === "none") {
    return (
      <LookupMessage>
        We found no films or biography for {actor.name}. Check the spelling and the cinemas under Edit details on their profile.
      </LookupMessage>
    );
  }
  return null;
}

export function LookupMessage({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div className="max-w-[58ch]">
      <p role="status" className="text-[15px] text-mute">
        {children}
      </p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="pill mt-3">
          Try again
        </button>
      )}
    </div>
  );
}
