"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toActor } from "@/lib/catalogue";
import { useCataloguePerson, useClipsOf } from "@/lib/catalogue-search";
import { type FeedView, buildFeed, isOwnActor, regionsOf } from "@/lib/collection";
import { slugsToAsk, withFollowed, withSharedClips } from "@/lib/found";
import { useCollection, useHydrated, useIsPhone, useKept, useMarks } from "@/lib/hooks";
import { NOTHING_SAVED } from "@/lib/saved-data";
import type { Region } from "@/lib/schema";
import { CinemaTabs, FeedTop } from "./feed-top";
import { Icon } from "./icons";
import { Reel, phoneRoom } from "./reel";

/** `actorId` limits the feed to one actor; `startId` opens it at that scene. A new `shuffle` mixes it again, from the top. */
export function ReelsFeed({ actorId, startId, shuffle }: { actorId?: string; startId?: string; shuffle: number }) {
  const { collection: saved, additions } = useCollection();
  const kept = useKept();
  const { likes, follows } = useMarks();
  const isPhone = useIsPhone();
  const hydrated = useHydrated();
  const [region, setRegion] = useState<Region>();
  const [chosenView, setView] = useState<FeedView>("all");
  // Only phones have the views, and only there does following someone change the feed.
  const view = isPhone && !actorId ? chosenView : "all";
  const thisFeed = JSON.stringify([actorId, region, startId, view, shuffle]);

  // The likes and follows a feed is built from stay as they were when it opened. Otherwise tapping Follow would shuffle
  // the reels under the viewer's finger, and unliking a liked reel would take it off the screen.
  const opening = `${thisFeed} ${hydrated} ${isPhone}`;
  const [marks, setMarks] = useState({ opening, likes, follows });
  if (marks.opening !== opening) setMarks({ opening, likes, follows });
  const followed = isPhone && !actorId ? marks.follows : NOTHING_SAVED.follows;

  // The clips found for an actor may not be in anyone's collection. One someone added is linked to who the catalogue has.
  const slug = actorId && isOwnActor(actorId) ? saved.actors.find((a) => a.id === actorId)?.personSlug : actorId;
  const { person, loading } = useCataloguePerson(slug);
  const clips = useClipsOf(slugsToAsk(saved, followed));
  const collection = useMemo(
    () =>
      person
        ? withSharedClips(saved, additions, saved.actors.find((a) => a.id === actorId) ?? toActor(person), person.clips, kept)
        : withFollowed(saved, additions, followed, clips.people, kept),
    [saved, additions, person, actorId, kept, followed, clips.people],
  );
  const [activeId, setActiveId] = useState<string>();
  const [muted, setMuted] = useState(true);
  const [moving, setMoving] = useState(false);
  const [stripOpen, setStripOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const actorById = useMemo(() => new Map(collection.actors.map((a) => [a.id, a])), [collection]);
  const feed = useMemo(
    () => buildFeed(collection, { actorId, region: actorId ? undefined : region, view, likes: marks.likes, follows: followed, shuffle }),
    [collection, actorId, region, view, marks.likes, followed, shuffle],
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
  const loaded = hydrated && !loading && !clips.loading;
  useLayoutEffect(() => openAtFirst(thisFeed), [thisFeed, hasStart, loaded]);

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

  const regions = regionsOf(collection.actors);
  // Until the browser says which reel is on screen, it is the one the feed opens at.
  const shown = feed[activeIndex] ?? feed.find((s) => s.id === firstId);
  const room = shown && phoneRoom(shown);
  const top = { view, onView: setView, region, regions, onRegion: setRegion };
  const isNarrowed = view !== "all" || !!region;

  return (
    <main className="feed" data-room={room} data-moving={moving || undefined}>
      <h1 className="sr-only">{scopedActor ? `${scopedActor.name} reels` : "Reels"}</h1>
      {/* An upright clip starts where this would be, so its own strip leads to it instead. */}
      {room !== "upright" && <FeedTop only={actorId && (scopedActor?.name ?? "Reels")} {...top} />}
      {/* It stands in the header. Without room for every cinema, a button puts them where the search box is. */}
      <div className="feed-bar" data-open={(!actorId && choosing) || undefined}>
        {actorId ? (
          <Link
            href="/"
            aria-label="Show reels from all actors"
            className="site-link feed-bar-actor text-ink"
          >
            <span className="truncate">{scopedActor?.name ?? "All reels"}</span>
            <Icon name="close" size={16} />
          </Link>
        ) : (
          <>
            <button
              type="button"
              aria-expanded={choosing}
              aria-label={choosing ? "Close the cinemas" : region ? `Filter by cinema, showing ${region}` : "Filter by cinema"}
              data-on={!!region}
              onClick={() => setChoosing(!choosing)}
              className="site-link feed-bar-toggle"
            >
              <Icon name={choosing ? "close" : "filter"} size={20} />
              {!choosing && <span className="site-link-label">{region ?? "All cinemas"}</span>}
            </button>
            <CinemaTabs region={region} regions={regions} onRegion={setRegion} />
          </>
        )}
      </div>

      <div
        ref={scroller}
        tabIndex={-1}
        onScroll={(e) => {
          setMoving(isBetweenReels(e.currentTarget));
          setStripOpen(false);
        }}
        className="feed-reels no-scrollbar relative min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain outline-none"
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
                stripButton={
                  actorId ? (
                    <Link href="/" aria-label="Show reels from all actors" className="rail-item strip-button">
                      <span className="rail-icon">
                        <Icon name="close" />
                      </span>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      aria-label="Choose reels: all, following, liked or by cinema"
                      aria-expanded={stripOpen}
                      onClick={() => setStripOpen(true)}
                      className={`rail-item strip-button ${isNarrowed ? "text-acc" : ""}`}
                    >
                      <span className="rail-icon">
                        <Icon name="filter" />
                      </span>
                    </button>
                  )
                }
                stripRow={
                  stripOpen && i === activeIndex && <FeedTop {...top} onClose={() => setStripOpen(false)} />
                }
              />
            )
          );
        })}
        {feed.length === 0 && loaded && (
          <NoReels
            view={view}
            region={region}
            followsNobody={!Object.keys(followed).length}
            failed={clips.failed}
            onShowAll={() => setRegion(undefined)}
          />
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

function NoReels({
  view,
  region,
  followsNobody,
  failed,
  onShowAll,
}: {
  view: FeedView;
  region?: Region;
  followsNobody: boolean;
  failed: boolean;
  onShowAll: () => void;
}) {
  if (view === "all") {
    return (
      <p className="px-5 pt-[30vh] text-center text-mute">
        No reels here yet.{" "}
        <Link href="/add" className="text-ink underline underline-offset-4">
          Add a scene
        </Link>
      </p>
    );
  }
  const why = failed
    ? "The clips of actors you follow couldn’t be loaded. Check your connection and open this again."
    : region
      ? `Only ${region} is showing.`
      : view === "liked"
        ? "Tap the heart on a reel, and it waits for you here."
        : followsNobody
          ? "Follow an actor from a reel or their profile, and their scenes gather here."
          : "The actors you follow have no scenes yet.";
  return (
    <div className="mx-auto max-w-[34ch] px-5 pt-[26vh] text-center">
      <h2 className="text-[26px]">
        {region ? "Nothing from this cinema" : view === "liked" ? "No liked reels yet" : "No reels to follow yet"}
      </h2>
      <p className="mt-2 mb-6 text-mute">{why}</p>
      {region ? (
        <button type="button" onClick={onShowAll} className="pill">
          Show all cinemas
        </button>
      ) : (
        view === "following" && (
          <Link href="/actors" className="pill">
            Find actors
          </Link>
        )
      )}
    </div>
  );
}

/**
 * Mid-swipe, players pass the head and foot of a phone's screen, where it has a row of views and its icon bar. Nothing may
 * cover them, so both hide until the reel is at rest. On a phone turned sideways, an upright clip's last pixels are still
 * at the head of the screen then.
 */
function isBetweenReels(el: HTMLElement) {
  const height = el.getBoundingClientRect().height;
  const past = Math.abs(el.scrollTop % height);
  return Math.min(past, height - past) > 1;
}

function step(el: HTMLElement | null, direction: 1 | -1) {
  el?.scrollBy({
    top: direction * el.clientHeight,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
}
