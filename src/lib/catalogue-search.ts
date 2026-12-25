import { useEffect, useState } from "react";
import { type ActorsPage, type FollowedPeople, type FoundFilm, MAX_QUERY, type Person, type PersonSummary, actorsPageSchema, filmsPageSchema, followedPeopleSchema, personSchema } from "./catalogue";
import type { Region } from "./schema";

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

type Results = { search: string; people: PersonSummary[]; after: string | null; status: "loading" | "ready" | "failed" };

/** The catalogue's actors who match a search, a page at a time. */
export function useCatalogueSearch(typed: string, region: Region | undefined) {
  const query = useSettled(typed.trim().slice(0, MAX_QUERY));
  const search = `${region} ${query}`;
  const fresh: Results = { search, people: [], after: null, status: "loading" };
  const [latest, setLatest] = useState(fresh);
  // A new search starts afresh, and answers to an old one are ignored.
  const results = latest.search === search ? latest : fresh;

  function load(from: Results, signal?: AbortSignal) {
    const show = (next: Results) => setLatest((now) => (signal || now.search === next.search ? next : now));
    loadPage({ query, region }, from.after, signal)
      .then(({ people, after }) => {
        if (!signal?.aborted) show({ search, people: [...from.people, ...people], after, status: "ready" });
      })
      .catch(() => {
        if (!signal?.aborted) show({ ...from, status: "failed" });
      });
  }

  useEffect(() => {
    const controller = new AbortController();
    load({ search, people: [], after: null, status: "loading" }, controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `search` stands for the query and region
  }, [search]);

  function loadMore() {
    const loading: Results = { ...results, status: "loading" };
    setLatest(loading);
    load(loading);
  }

  return { ...results, query, loadMore };
}

async function loadFilms(query: string, signal: AbortSignal): Promise<FoundFilm[]> {
  const res = await fetch(`/api/films?${new URLSearchParams(query ? { q: query } : {})}`, { signal });
  if (!res.ok) throw new Error(`Film search answered ${res.status}`);
  return filmsPageSchema.parse(await res.json()).films;
}

/**
 * The actors and films that match a search, or the best-known films without one. The last answer stays until the next is
 * in, so the page doesn't jump while someone types. `answer.query` says which search it belongs to.
 */
export function useSearch(typed: string) {
  const query = useSettled(typed.trim().slice(0, MAX_QUERY));
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ query: string; people: PersonSummary[]; films: FoundFilm[]; failed: boolean }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([query ? loadPage({ query }, null, signal) : { people: [] }, loadFilms(query, signal)])
      .then(([{ people }, films]) => {
        if (!signal.aborted) setAnswer({ query, people, films, failed: false });
      })
      .catch(() => {
        if (!signal.aborted) setAnswer({ query, people: [], films: [], failed: true });
      });
    return () => controller.abort();
  }, [query, attempt]);
  return { query, answer, retry: () => setAttempt((n) => n + 1) };
}

const NOBODY: FollowedPeople["people"] = [];

/** Who these actors are and the clips found for them. Keeps to one answer for the same actors, whatever their order. */
export function useClipsOf(slugs: string[]) {
  const query = slugs.toSorted().map((slug) => `slug=${encodeURIComponent(slug)}`).join("&");
  const [answer, setAnswer] = useState({ query: "", people: NOBODY, failed: false });
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const show = (people: FollowedPeople["people"], failed: boolean) => {
      if (!controller.signal.aborted) setAnswer({ query, people, failed });
    };
    fetch(`/api/actors/clips?${query}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`The catalogue answered ${res.status}`);
        show(followedPeopleSchema.parse(await res.json()).people, false);
      })
      .catch(() => show(NOBODY, true));
    return () => controller.abort();
  }, [query]);
  const current = query && answer.query === query ? answer : undefined;
  return { people: current?.people ?? NOBODY, loading: !!query && !current, failed: current?.failed ?? false };
}

/** Everything the catalogue has about someone, or null when it doesn't know them. Loads nothing without a slug. */
export function useCataloguePerson(slug: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ slug: string; attempt: number; person: Person | null; failed: boolean }>();
  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    const show = (person: Person | null, failed: boolean) => {
      if (!controller.signal.aborted) setAnswer({ slug, attempt, person, failed });
    };
    fetch(`/api/actors/${encodeURIComponent(slug)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok && res.status !== 404) throw new Error(`The catalogue answered ${res.status}`);
        show(res.ok ? personSchema.parse(await res.json()) : null, false);
      })
      .catch(() => show(null, true));
    return () => controller.abort();
  }, [slug, attempt]);
  const current = answer?.slug === slug && answer?.attempt === attempt ? answer : undefined;
  return {
    person: current?.person ?? null,
    loading: !!slug && !current,
    failed: current?.failed ?? false,
    retry: () => setAttempt((n) => n + 1),
  };
}
