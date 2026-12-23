"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { type ActorsPage, MAX_QUERY, actorsPageSchema, toActor } from "@/lib/catalogue";
import type { Region } from "@/lib/schema";
import { Portrait } from "./portrait";

export const ACTOR_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(42%,200px),1fr))] gap-x-[22px] gap-y-[34px]";

type Search = { query: string; region?: Region };

async function loadPage({ query, region }: Search, after: string | null, signal?: AbortSignal): Promise<ActorsPage> {
  const params = new URLSearchParams({ ...(query && { q: query }), ...(region && { region }), ...(after && { after }) });
  const res = await fetch(`/api/actors?${params}`, { signal });
  if (!res.ok) throw new Error(`Actor search answered ${res.status}`);
  return actorsPageSchema.parse(await res.json());
}

/** Waits for a pause in typing. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

/** Actors from the catalogue, below those in the collection. `shown` holds the ones already on the page. */
export function MoreActors({ query, region, shown }: Search & { shown: ReadonlySet<string> }) {
  const settled = useSettled(query.trim().slice(0, MAX_QUERY));
  // A new search starts afresh.
  return <Results key={`${region} ${settled}`} query={settled} region={region} shown={shown} />;
}

function Results({ query, region, shown }: Search & { shown: ReadonlySet<string> }) {
  const [people, setPeople] = useState<ActorsPage["people"]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  function add(page: ActorsPage) {
    setPeople((before) => [...before, ...page.people]);
    setAfter(page.after);
    setStatus("ready");
  }

  useEffect(() => {
    const controller = new AbortController();
    loadPage({ query, region }, null, controller.signal)
      .then(add)
      .catch(() => {
        if (!controller.signal.aborted) setStatus("failed");
      });
    return () => controller.abort();
  }, [query, region]);

  function loadMore() {
    setStatus("loading");
    loadPage({ query, region }, after)
      .then(add)
      .catch(() => setStatus("failed"));
  }

  const others = people.filter((p) => !shown.has(p.slug));
  if (status === "ready" && !others.length && !after) {
    return shown.size ? null : (
      <p className="py-8 text-mute">
        No actors match. Try another cinema, or{" "}
        <Link href="/add" className="text-ink underline underline-offset-4">
          add them
        </Link>
        .
      </p>
    );
  }

  return (
    <section className={shown.size ? "mt-16" : ""}>
      {others.length > 0 && (
        <>
          <h2 className="mb-7 text-[30px]">More actors</h2>
          <ul className={ACTOR_GRID}>
            {others.map((person) => (
              <li key={person.slug}>
                <Link href={`/actors/${person.slug}`} prefetch={false} className="group block">
                  <div className="transition-transform duration-500 group-hover:scale-[1.015]">
                    <Portrait actor={toActor(person)} sizes="(width < 760px) 50vw, 240px" />
                  </div>
                  <h3 className="mt-3 text-[22px] leading-[1.15]">{person.name}</h3>
                  <p className="text-[14px] text-mute">{person.regions.join(", ")}</p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <div role="status" className="mt-8 text-mute empty:hidden">
        {status === "loading" && (query || people.length > 0) ? "Looking for more actors…" : null}
        {status === "failed" ? "More actors couldn’t be loaded." : null}
      </div>
      {(status === "failed" || (status === "ready" && after)) && (
        <button type="button" onClick={loadMore} className="pill mt-4">
          {status === "failed" ? "Try again" : "Show more"}
        </button>
      )}
    </section>
  );
}
