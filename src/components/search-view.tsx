"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { filmsWithScenes, oneList, plain, toQuery } from "@/lib/catalogue";
import { useSearch } from "@/lib/catalogue-search";
import { searchActors } from "@/lib/collection";
import { useCollection } from "@/lib/hooks";
import { PosterLink } from "./filmography";
import { SEARCH_FIELD, useSearchBox } from "./header-search";
import { Portrait } from "./portrait";

/** Two rows on a phone, so that films aren't pushed out of sight. */
const ACTORS_AT_FIRST = 6;

/** Finds actors and films together. Before a search it shows the best-known films. Wide screens type in the header. */
export function SearchView() {
  const { typed, type, send } = useSearchBox();
  const { answer, retry } = useSearch(toQuery(useSearchParams().get("q") ?? ""));

  return (
    <>
      <form
        role="search"
        className="md:hidden"
        onSubmit={(e) => {
          e.preventDefault();
          send();
          // Puts the phone's keyboard away.
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }}
      >
        <input
          {...SEARCH_FIELD}
          value={typed}
          onChange={(e) => type(e.target.value)}
          className="field max-w-[640px] text-[20px]"
        />
      </form>
      {answer?.failed ? (
        <div role="alert" className="mt-8 md:mt-0">
          <p className="text-mute">Search isn’t working right now.</p>
          <button type="button" onClick={retry} className="pill mt-4">
            Try again
          </button>
        </div>
      ) : (
        answer && <Results key={answer.query} {...answer} />
      )}
    </>
  );
}

function Results({ query, people, films }: NonNullable<ReturnType<typeof useSearch>["answer"]>) {
  const { collection, additions } = useCollection();
  const [all, setAll] = useState(false);
  const deleted = new Set(additions.actors.filter((a) => a.hidden).map((a) => a.id));
  const actors = query
    ? oneList(searchActors(collection, { query }), collection.actors, people.filter((p) => !deleted.has(p.slug)))
    : [];
  // Films that only the viewer's scenes name are found too.
  const title = plain(query);
  const scenes = title ? collection.scenes.filter((s) => plain(s.film).includes(title)) : [];
  const found = filmsWithScenes(films.map((f) => ({ ...f, role: null })), scenes);

  return (
    <>
      <p role="status" className={query && !actors.length && !found.length ? "mt-8 text-mute md:mt-0" : "sr-only"}>
        {!query ? null : actors.length || found.length ? (
          `${actors.length} actors and ${found.length} films found`
        ) : (
          <>
            Nothing matches “{query}”. Check the spelling, or{" "}
            <Link href="/add" className="text-ink underline underline-offset-4">
              add it yourself
            </Link>
            .
          </>
        )}
      </p>
      {actors.length > 0 && (
        <section className="mt-9 md:mt-0">
          <h2 className="mb-4 text-[26px]">Actors</h2>
          <ul className="cast-grid">
            {(all ? actors : actors.slice(0, ACTORS_AT_FIRST)).map((actor) => (
              <li key={actor.id}>
                <Link href={`/actors/${actor.id}`} prefetch={false} className="group block">
                  <Portrait actor={actor} sizes="(width >= 760px) 160px, 31vw" />
                  <span className="mt-2.5 block font-display text-[18px] leading-tight wrap-anywhere underline-offset-4 group-hover:underline">
                    {actor.name}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {!all && actors.length > ACTORS_AT_FIRST && (
            <button type="button" onClick={() => setAll(true)} className="pill mt-6">
              Show more actors
            </button>
          )}
        </section>
      )}
      {found.length > 0 && (
        <section className={actors.length > 0 ? "mt-9 md:mt-12" : "mt-9 md:mt-0"}>
          <h2 className="mb-4 text-[26px]">{query ? "Films and series" : "Best known"}</h2>
          <ul className="poster-grid">
            {found.map((film) => (
              <PosterLink key={film.id ?? `${film.title} ${film.year}`} film={film} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
