"use client";

import Link from "next/link";
import { useState } from "react";
import { plural, regionsOf, scenesOf, searchActors } from "@/lib/collection";
import { useCollection, useLogbook } from "@/lib/hooks";
import type { Region } from "@/lib/schema";
import { Portrait } from "./portrait";

export function ActorsGallery() {
  const { collection } = useCollection();
  const { log } = useLogbook();
  const [region, setRegion] = useState<Region>();
  const [query, setQuery] = useState("");
  const actors = searchActors(collection, { region, query });

  return (
    <>
      <div className="mt-6 mb-7 flex flex-wrap items-center gap-2.5">
        <div role="group" aria-label="Filter by cinema" className="flex flex-wrap gap-1.5">
          {[undefined, ...regionsOf(collection.actors)].map((r) => (
            <button
              key={r ?? "All"}
              type="button"
              aria-pressed={r === region}
              onClick={() => setRegion(r)}
              className={`pill px-4 text-[15px] ${r === region ? "pill-solid" : ""}`}
            >
              {r ?? "All"}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search actors or films"
          aria-label="Search actors or films"
          className="field w-auto flex-[1_1_220px]"
        />
      </div>

      {actors.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(42%,200px),1fr))] gap-x-[22px] gap-y-[34px]">
          {actors.map((actor) => {
            const scenes = scenesOf(collection.scenes, actor.id);
            const logged = scenes.filter((s) => log[s.id]).length;
            return (
              <li key={actor.id}>
                <Link href={`/actors/${actor.id}`} className="group block">
                  <div className="transition-transform duration-500 group-hover:scale-[1.015]">
                    <Portrait actor={actor} sizes="(width < 760px) 50vw, 240px" />
                  </div>
                  <h2 className="mt-3 text-[22px] leading-[1.15]">{actor.name}</h2>
                  <p className="text-[14px] text-mute">
                    {actor.regions.join(", ")} · {plural(scenes.length, "reel")}
                    {logged > 0 && <span className="font-medium text-acc"> · {logged} logged</span>}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-8 text-mute">
          No actors match. Try another cinema, or{" "}
          <Link href="/add" className="text-ink underline underline-offset-4">
            add them
          </Link>
          .
        </p>
      )}
    </>
  );
}
