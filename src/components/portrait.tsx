import Image from "next/image";
import { initials } from "@/lib/collection";
import type { Actor } from "@/lib/schema";

/** A 3:4 portrait, or the actor's monogram until there is one. */
export function Portrait({ actor, sizes, priority }: { actor: Actor; sizes: string; priority?: boolean }) {
  return (
    <div
      className="portrait-bg relative grid aspect-3/4 place-items-center overflow-hidden rounded-sm"
      style={{ "--h": actor.hue }}
    >
      {actor.portraitPath ? (
        <Image
          src={`https://image.tmdb.org/t/p/w500${actor.portraitPath}`}
          alt=""
          fill
          sizes={sizes}
          preload={priority}
          className="object-cover"
        />
      ) : (
        <span className="monogram" aria-hidden="true">
          {initials(actor.name)}
        </span>
      )}
      <span className="pointer-events-none absolute inset-2.5 rounded-[2px] border border-white/12" />
    </div>
  );
}
