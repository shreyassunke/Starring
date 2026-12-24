"use client";

import { useMarks } from "@/lib/hooks";
import type { Actor } from "@/lib/schema";

/** Only phones have following for now, so wider screens hide this. */
export function FollowButton({ actor, className }: { actor: Actor; className: string }) {
  const { follows, toggleFollow } = useMarks();
  const following = !!follows[actor.id];
  return (
    <button type="button" data-on={following} onClick={() => toggleFollow(actor.id)} className={`${className} md:hidden`}>
      {following ? "Following" : "Follow"}
      <span className="sr-only"> {actor.name}</span>
    </button>
  );
}
