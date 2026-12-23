"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildFeed, regionsOf } from "@/lib/collection";
import { useCollection, useHydrated } from "@/lib/hooks";
import { type Region, regionSchema } from "@/lib/schema";
import { Icon } from "./icons";
import { Reel } from "./reel";

/** `actorId` limits the feed to one actor; `startId` opens it at that scene. */
export function ReelsFeed({ actorId, startId }: { actorId?: string; startId?: string }) {
  const { collection } = useCollection();
  const hydrated = useHydrated();
  const [region, setRegion] = useState<Region>();
  const [activeId, setActiveId] = useState<string>();
  const [muted, setMuted] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);

  const actorById = useMemo(() => new Map(collection.actors.map((a) => [a.id, a])), [collection]);
  const feed = useMemo(
    () => buildFeed(collection, { actorId, region: actorId ? undefined : region }),
    [collection, actorId, region],
  );
  const hasStart = feed.some((s) => s.id === startId);
  const scopedActor = actorId ? actorById.get(actorId) : undefined;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const start = hasStart
      ? el.querySelector<HTMLElement>(`[data-scene="${CSS.escape(startId ?? "")}"]`)
      : null;
    el.scrollTop = start?.offsetTop ?? 0;
  }, [actorId, region, startId, hasStart]);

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

  const activeIndex = feed.findIndex((s) => s.id === activeId);

  return (
    <main className="relative h-[calc(100dvh-var(--header))]">
      <h1 className="sr-only">{scopedActor ? `${scopedActor.name} reels` : "Reels"}</h1>
      <div className="absolute top-3 left-1/2 z-3 -translate-x-1/2 whitespace-nowrap">
        {actorId ? (
          <Link
            href="/"
            aria-label="Show reels from all actors"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/25 bg-[#0a0a0b]/80 px-4 text-[15px] text-white"
          >
            {scopedActor?.name ?? "All reels"}
            <Icon name="close" size={16} />
          </Link>
        ) : (
          <select
            aria-label="Filter reels by cinema"
            value={region ?? ""}
            onChange={(e) => setRegion(regionSchema.safeParse(e.target.value).data)}
            className="min-h-11 rounded-full border border-white/25 bg-[#0a0a0b]/80 px-4 text-[16px] text-white [&>option]:bg-[#0a0a0b]"
          >
            <option value="">All cinemas</option>
            {regionsOf(collection.actors).map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        )}
      </div>

      <div
        ref={scroller}
        tabIndex={-1}
        className="no-scrollbar relative h-full snap-y snap-mandatory overflow-y-auto overscroll-contain outline-none"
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
                onToggleMuted={() => setMuted((m) => !m)}
              />
            )
          );
        })}
        {feed.length === 0 && hydrated && (
          <p className="px-5 pt-[30vh] text-center text-mute">
            No reels here yet.{" "}
            <Link href="/add" className="text-ink underline underline-offset-4">
              Add a scene
            </Link>
          </p>
        )}
      </div>

      <div className="absolute top-1/2 right-6 z-3 hidden -translate-y-1/2 flex-col gap-2.5 md:flex">
        <button
          type="button"
          aria-label="Previous reel"
          onClick={() => step(scroller.current, -1)}
          className="pill pill-icon bg-card"
        >
          <Icon name="up" size={18} />
        </button>
        <button
          type="button"
          aria-label="Next reel"
          onClick={() => step(scroller.current, 1)}
          className="pill pill-icon bg-card"
        >
          <Icon name="down" size={18} />
        </button>
      </div>
      <p className="absolute bottom-5 left-6 hidden text-[13px] text-mute md:block">
        Scroll, swipe or use the arrow keys
      </p>
    </main>
  );
}

function step(el: HTMLElement | null, direction: 1 | -1) {
  el?.scrollBy({
    top: direction * el.clientHeight,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
}
