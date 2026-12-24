"use client";

import Image from "next/image";
import { initials, portraitUrl } from "@/lib/collection";
import { usePhoto } from "@/lib/hooks";
import type { Actor } from "@/lib/schema";

function usePortrait(actor: Actor): string | null {
  const { photo } = usePhoto(actor.id);
  return photo ?? portraitUrl(actor);
}

/** The image optimizer can't fetch private pictures, and Wikimedia already gives its own at the right size. */
const isReady = (src: string) =>
  src.startsWith("/api/") || src.startsWith("blob:") || src.startsWith("https://commons.wikimedia.org/");

/** A 3:4 portrait, or the actor's monogram until there is one. */
export function Portrait({ actor, sizes, priority }: { actor: Actor; sizes: string; priority?: boolean }) {
  const src = usePortrait(actor);
  return (
    <div
      className="portrait-bg relative grid aspect-3/4 place-items-center overflow-hidden rounded-sm"
      style={{ "--h": actor.hue }}
    >
      {src ? (
        <Image src={src} alt="" fill sizes={sizes} preload={priority} unoptimized={isReady(src)} className="portrait-photo" />
      ) : (
        <span className="monogram" aria-hidden="true">
          {initials(actor.name)}
        </span>
      )}
      <span className="pointer-events-none absolute inset-2.5 rounded-[2px] border border-white/12" />
    </div>
  );
}

/** A round portrait. `className` gives its size. */
export function Avatar({ actor, className }: { actor: Actor; className: string }) {
  const src = usePortrait(actor);
  return (
    <span className={`avatar ${className}`}>
      {src ? <Image src={src} alt="" fill sizes="48px" unoptimized={isReady(src)} className="portrait-photo" /> : initials(actor.name)}
    </span>
  );
}
