"use client";

import Link from "next/link";
import { useState } from "react";
import { filmIdOf } from "@/lib/catalogue";
import { useCollection, useHydrated } from "@/lib/hooks";
import type { Scene } from "@/lib/schema";
import { FilmScenes } from "./film-scenes";

/** A film the catalogue doesn't have, which only a viewer's scene names. The title and scenes are all there is to show. */
export function OwnFilm({ sceneId }: { sceneId: string }) {
  const hydrated = useHydrated();
  const { collection } = useCollection();
  // Kept, because the scene that led here may be removed on this page.
  const [first, setFirst] = useState<Scene>();
  const found = collection.scenes.find((s) => s.id === sceneId);
  if (found && !first) setFirst(found);
  const scene = first ?? found;

  if (!scene) {
    if (!hydrated) return null;
    return (
      <>
        <h1 className="text-[clamp(36px,6vw,56px)]">Film not found</h1>
        <p className="mt-3 text-mute">If you added a scene from it, log in to the account you used.</p>
        <Link href="/actors" className="pill mt-6">
          See all actors
        </Link>
      </>
    );
  }
  const actor = collection.actors.find((a) => a.id === scene.actorId);
  return (
    <>
      <h1 className="max-w-[18ch] text-[clamp(36px,6vw,64px)] wrap-anywhere italic">{scene.film}</h1>
      <p className="mt-2.5 text-mute">
        {scene.year}
        {actor && (
          <>
            {" · "}
            <Link href={`/actors/${actor.id}`} className="underline underline-offset-4 hover:text-ink">
              {actor.name}
            </Link>
          </>
        )}
      </p>
      <FilmScenes film={{ id: filmIdOf(scene.id) ?? "", title: scene.film, year: scene.year }} known={[]} />
    </>
  );
}
