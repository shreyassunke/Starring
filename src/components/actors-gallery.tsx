"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { oneList } from "@/lib/catalogue";
import { useCatalogueSearch } from "@/lib/catalogue-search";
import { plural, regionsOf, scenesOf, searchActors } from "@/lib/collection";
import { useCollection, useIsPhone, useLogbook } from "@/lib/hooks";
import type { Region } from "@/lib/schema";
import { Portrait } from "./portrait";

/** Everyone in one list: the collection first, then the catalogue, best known first. */
export function ActorsGallery() {
  const { collection, additions } = useCollection();
  const { log } = useLogbook();
  const [region, setRegion] = useState<Region>();
  const [query, setQuery] = useState("");
  // The laptop header has a search for everything, so there this one says that it only narrows the list.
  const searchLabel = useIsPhone() ? "Search actors or films" : "Narrow by name or film";
  const catalogue = useCatalogueSearch(query, region);
  const { status, after, loadMore } = catalogue;
  const deleted = new Set(additions.actors.filter((a) => a.hidden).map((a) => a.id));
  const inCollection = new Set(collection.actors.map((a) => a.id));
  const actors = oneList(
    searchActors(collection, { region, query }),
    collection.actors,
    catalogue.people.filter((p) => !deleted.has(p.slug)),
  );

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
          placeholder={searchLabel}
          aria-label={searchLabel}
          className="field w-auto flex-[1_1_220px]"
        />
      </div>

      {actors.length > 0 && (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(42%,200px),1fr))] gap-x-[22px] gap-y-[34px]">
          {actors.map((actor) => {
            const scenes = scenesOf(collection.scenes, actor.id);
            const logged = scenes.filter((s) => log[s.id]).length;
            return (
              <li key={actor.id}>
                <Link
                  href={`/actors/${actor.id}`}
                  // The catalogue is far too long to load ahead.
                  prefetch={inCollection.has(actor.id) ? undefined : false}
                  className="group block"
                >
                  <div className="transition-transform duration-500 group-hover:scale-[1.015]">
                    <Portrait actor={actor} sizes="(width < 760px) 50vw, 240px" />
                  </div>
                  <h2 className="mt-3 text-[22px] leading-[1.15]">{actor.name}</h2>
                  <p className="text-[14px] text-mute">
                    {actor.regions.join(", ")}
                    {scenes.length > 0 && ` · ${plural(scenes.length, "reel")}`}
                    {logged > 0 && <span className="font-medium text-acc"> · {logged} logged</span>}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {status === "ready" && !actors.length && !after && (
        <p className="py-8 text-mute">
          No actors match. Try another cinema, or{" "}
          <Link href="/add" className="text-ink underline underline-offset-4">
            add them
          </Link>
          .
        </p>
      )}
      <div role="status" className="mt-8 text-mute empty:hidden">
        {status === "loading" && (catalogue.query || catalogue.people.length > 0) ? "Looking for more actors…" : null}
        {status === "failed" ? "The rest of the list couldn’t be loaded." : null}
      </div>
      {status === "ready" && after && <NearTheEnd onNear={loadMore} />}
      {status === "failed" && (
        <button type="button" onClick={loadMore} className="pill mt-4">
          Try again
        </button>
      )}
    </>
  );
}

/** Marks the end of the list so far, and asks for more before a person scrolling reaches it. */
function NearTheEnd({ onNear }: { onNear: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const near = useEffectEvent(onNear);
  useEffect(() => {
    if (!end.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) near();
      },
      { rootMargin: "0px 0px 1500px" },
    );
    observer.observe(end.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={end} />;
}
