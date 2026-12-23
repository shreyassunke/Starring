"use client";

import Link from "next/link";
import { scenesInFilm } from "@/lib/catalogue";
import { useCollection } from "@/lib/hooks";

/** Scenes from a film, including the viewer's own. */
export function FilmScenes({ id, title, year }: { id: string; title: string; year: number | null }) {
  const { collection } = useCollection();
  const scenes = scenesInFilm(collection.scenes, { id, title, year });
  if (!scenes.length) return null;
  return (
    <section className="mt-12 max-w-[760px]">
      <h2 className="mb-5 text-[30px]">Scenes</h2>
      <ul className="border-t border-line">
        {scenes.map((scene) => (
          <li key={scene.id}>
            <Link
              href={`/?actor=${scene.actorId}&scene=${scene.id}`}
              className="group flex min-h-14 items-center gap-4 border-b border-line py-2.5"
            >
              <span className="flex-1 underline-offset-4 group-hover:underline">{scene.title}</span>
              <span className="text-right text-[15px] text-mute">
                {collection.actors.find((a) => a.id === scene.actorId)?.name}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
