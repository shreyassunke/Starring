"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toActor } from "@/lib/catalogue";
import { useCataloguePerson } from "@/lib/catalogue-search";
import { buildFeed, isOwnActor, regionsOf } from "@/lib/collection";
import { withSharedClips } from "@/lib/found";
import { useCollection, useHydrated, useLogbook } from "@/lib/hooks";
import type { Region } from "@/lib/schema";
import { Icon } from "./icons";
import { Reel } from "./reel";

/** `actorId` limits the feed to one actor; `startId` opens it at that scene. */
export function ReelsFeed({ actorId, startId }: { actorId?: string; startId?: string }) {
  const { collection: saved, additions } = useCollection();
  const { log } = useLogbook();
  // The clips found for an actor may not be in anyone's collection. One someone added is linked to who the catalogue has.
  const slug = actorId && isOwnActor(actorId) ? saved.actors.find((a) => a.id === actorId)?.personSlug : actorId;
  const { person, loading } = useCataloguePerson(slug);
  const collection = useMemo(
    () => (person ? withSharedClips(saved, additions, saved.actors.find((a) => a.id === actorId) ?? toActor(person), person.clips, log) : saved),
    [saved, additions, person, actorId, log],
  );
  const hydrated = useHydrated();
  const [region, setRegion] = useState<Region>();
  const [activeId, setActiveId] = useState<string>();
  const [muted, setMuted] = useState(true);
  const [moving, setMoving] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const actorById = useMemo(() => new Map(collection.actors.map((a) => [a.id, a])), [collection]);
  const feed = useMemo(
    () => buildFeed(collection, { actorId, region: actorId ? undefined : region }),
    [collection, actorId, region],
  );
  const hasStart = feed.some((s) => s.id === startId);
  const firstId = hasStart ? startId : feed[0]?.id;
  const activeIndex = feed.findIndex((s) => s.id === activeId);
  const scopedActor = actorId ? actorById.get(actorId) : undefined;

  /** The reel this feed was opened at, to tell whether the viewer has moved on. */
  const opened = useRef<{ feed: string; id?: string }>(undefined);
  const openAtFirst = useEffectEvent((thisFeed: string) => {
    const el = scroller.current;
    const hasMoved = opened.current?.feed === thisFeed && activeIndex >= 0 && activeId !== opened.current.id;
    if (!el || hasMoved) return;
    opened.current = { feed: thisFeed, id: firstId };
    el.scrollTop = firstId ? (el.querySelector<HTMLElement>(`[data-scene="${CSS.escape(firstId)}"]`)?.offsetTop ?? 0) : 0;
  });
  // Saved scenes and found clips arrive after the first reel is on screen, and the browser stays on that reel when others
  // land above it. So go to the first one again once they are all in.
  const loaded = hydrated && !loading;
  useLayoutEffect(() => openAtFirst(JSON.stringify([actorId, region, startId])), [actorId, region, startId, hasStart, loaded]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.target instanceof HTMLElement) {
            setActiveId(entry.target.dataset.scene);
          }
        }
      },
      { root: el, threshold: 0.6 },
    );
    el.querySelectorAll("[data-scene]").forEach((reel) => observer.observe(reel));
    return () => observer.disconnect();
  }, [feed]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select")) return;
      const direction =
        e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
      if (!direction) return;
      e.preventDefault();
      step(scroller.current, direction);
    }
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, []);

  const shown = feed[activeIndex];
  // On a phone, another site's upright player leaves little room to swipe, so show the arrows.
  const needsArrows = shown?.format === "vertical" && (!shown.media || shown.media.kind === "embed");

  return (
    <main className="feed" data-arrows={needsArrows || undefined} data-moving={moving || undefined}>
      <h1 className="sr-only">{scopedActor ? `${scopedActor.name} reels` : "Reels"}</h1>
      <div className="feed-bar">
        {actorId ? (
          <Link
            href="/"
            aria-label="Show reels from all actors"
            className="inline-flex min-h-11 items-center gap-2 px-4 text-[15px]"
          >
            {scopedActor?.name ?? "All reels"}
            <Icon name="close" size={16} />
          </Link>
        ) : (
          <div role="group" aria-label="Filter reels by cinema" className="filter-tabs no-scrollbar">
            {[undefined, ...regionsOf(collection.actors)].map((r) => (
              <button
                key={r ?? "all"}
                type="button"
                aria-pressed={region === r}
                onClick={(e) => {
                  setRegion(r);
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" });
                }}
                className="filter-tab"
              >
                {r ?? "All cinemas"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div
        ref={scroller}
        tabIndex={-1}
        onScroll={(e) => setMoving(isBetweenReels(e.currentTarget))}
        className="no-scrollbar relative min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain outline-none"
      >
        {feed.map((scene, i) => {
          const actor = actorById.get(scene.actorId);
          return (
            actor && (
              <Reel
                key={scene.id}
                scene={scene}
                actor={actor}
                position={`${i + 1} / ${feed.length}`}
                active={i === activeIndex}
                near={activeIndex >= 0 && Math.abs(i - activeIndex) <= 1}
                muted={muted}
                onMutedChange={setMuted}
              />
            )
          );
        })}
        {feed.length === 0 && hydrated && !loading && (
          <p className="px-5 pt-[30vh] text-center text-mute">
            No reels here yet.{" "}
            <Link href="/add" className="text-ink underline underline-offset-4">
              Add a scene
            </Link>
          </p>
        )}
      </div>

      <div className="feed-steps">
        <button
          type="button"
          aria-label="Previous reel"
          onClick={() => step(scroller.current, -1)}
          className="feed-step"
        >
          <Icon name="up" size={18} />
        </button>
        <button
          type="button"
          aria-label="Next reel"
          onClick={() => step(scroller.current, 1)}
          className="feed-step"
        >
          <Icon name="down" size={18} />
        </button>
      </div>
    </main>
  );
}

/** Mid-swipe, players pass the foot of the screen, where a phone has its icon bar. Nothing may cover them, so it hides. */
function isBetweenReels(el: HTMLElement) {
  const height = el.getBoundingClientRect().height;
  const past = Math.abs(el.scrollTop % height);
  return Math.min(past, height - past) > 40;
}

function step(el: HTMLElement | null, direction: 1 | -1) {
  el?.scrollBy({
    top: direction * el.clientHeight,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
}
