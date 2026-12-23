"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useFile } from "@/lib/hooks";
import { previewFrame } from "@/lib/preview";
import type { Scene } from "@/lib/schema";
import { Icon } from "./icons";
import { SceneThumb } from "./scene-thumb";

/** Passing over a card on the way elsewhere shouldn't open it. */
const OPEN_AFTER = 90;
/** Late enough that a quick click still lands on the picture and opens the scene. */
const PLAY_AFTER = 700;
/** How long someone's own file plays. Another site's player is left alone, as the viewer may be using it. */
const PREVIEW_LENGTH = 15_000;
/** A preview that hasn't appeared by now isn't going to. */
const GIVE_UP_AFTER = 15_000;
/** YouTube allows no player under 200px, and recommends 480 × 270 for wide ones. */
const MIN_WIDE = 480;
const MIN_TALL = 204;
const GROWTH = 1.08;
/** Kept free around the open card. */
const MARGIN = 8;

const headerBottom = () => document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;

/** Where the open card goes: larger than its tile, inside the grid's sides, and clear of the header and the window's lower edge. */
function place(tile: DOMRect, grid: DOMRect, info: number) {
  const shape = tile.width / tile.height;
  const width = Math.min(grid.width, Math.max(tile.width * GROWTH, shape > 1 ? MIN_WIDE : MIN_TALL));
  const height = width / shape;
  const left = Math.min(Math.max(tile.left - (width - tile.width) / 2, grid.left), grid.right - width);
  const lowest = window.innerHeight - MARGIN - height - info;
  const top = Math.max(Math.min(tile.top - (height - tile.height) / 2, lowest), headerBottom() + MARGIN);
  return { "--x": `${left - tile.left}px`, "--y": `${top - tile.top}px`, "--w": `${width}px` };
}

/**
 * A scene on its actor's profile. At rest it is only a picture. Under a pointer it becomes a card in two parts:
 * the preview, whose clicks belong to its player, and below it the title, "Watch" and edit buttons, which are ours.
 * Nothing may touch the player: see docs/YOUTUBE_RULES.md.
 */
export function SceneCard({ scene, hue, logged, onEdit }: { scene: Scene; hue: number; logged: boolean; onEdit: () => void }) {
  const tile = useRef<HTMLLIElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const info = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const [spot, setSpot] = useState<React.CSSProperties | null>(null);
  const [preview, setPreview] = useState<"off" | "loading" | "showing">("off");
  const usesPlayer = previewFrame(scene) !== null;
  const canPreview = usesPlayer || scene.media?.kind === "video" || (scene.media?.kind === "upload" && scene.media.type === "video");
  const href = `/?actor=${scene.actorId}&scene=${scene.id}`;

  function stopTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }
  useEffect(() => stopTimers, []);

  const after = (ms: number, work: () => void) => timers.current.push(window.setTimeout(work, ms));

  function open() {
    const li = tile.current;
    if (li?.parentElement && matchMedia("(hover: hover)").matches) {
      setSpot(place(li.getBoundingClientRect(), li.parentElement.getBoundingClientRect(), info.current?.scrollHeight ?? 0));
    }
  }
  function close() {
    stopTimers();
    setPreview("off");
    setSpot(null);
  }
  function openSoon() {
    stopTimers();
    after(OPEN_AFTER, open);
    if (canPreview) after(PLAY_AFTER, play);
  }
  /** Only at the card's full size, and where all of the player can be seen. */
  function play() {
    const box = picture.current?.getBoundingClientRect();
    if (picture.current?.parentElement?.getAnimations().length) return void after(50, play);
    if (!box || box.top < headerBottom() || box.bottom > window.innerHeight) return;
    setPreview("loading");
    after(GIVE_UP_AFTER, () => setPreview("off"));
  }

  // Scrolling could slide the player under the header, and another tab would leave it playing unseen.
  const moved = useEffectEvent(() => {
    close();
    if (!document.hidden && tile.current?.matches(":hover")) openSoon();
  });
  const isOpen = spot !== null;
  useEffect(() => {
    if (!isOpen) return;
    const events = new AbortController();
    window.addEventListener("scroll", () => moved(), { passive: true, signal: events.signal });
    window.addEventListener("resize", () => moved(), { signal: events.signal });
    document.addEventListener("visibilitychange", () => moved(), { signal: events.signal });
    return () => events.abort();
  }, [isOpen]);

  return (
    <li
      ref={tile}
      className="relative aspect-9/16 md:aspect-video"
      style={{ "--h": hue }}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") openSoon();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") close();
      }}
      onFocus={(e) => {
        if (e.target.matches(":focus-visible")) open();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(":hover")) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="scene-card" data-open={spot ? "" : undefined} style={spot ?? undefined}>
        <div ref={picture} className="relative aspect-9/16 md:aspect-video">
          <Link
            href={href}
            aria-label={`${scene.title}, ${scene.film}, ${scene.year}${logged ? ", logged" : ""}`}
            className="scene-picture"
          >
            <SceneThumb scene={scene} />
            {logged && <LoggedBadge className="scene-badge absolute top-3 left-3" />}
            <span aria-hidden="true" className="scene-caption">
              <Title scene={scene} />
            </span>
          </Link>
          {preview !== "off" && spot && (
            <Preview
              scene={scene}
              onShow={() => {
                stopTimers();
                setPreview("showing");
                if (!usesPlayer) after(PREVIEW_LENGTH, () => setPreview("off"));
              }}
            />
          )}
        </div>
        <div className="scene-info">
          {preview === "loading" && <span aria-hidden="true" className="scene-loading" />}
          <div ref={info} className="overflow-hidden">
            {/* The picture above is the same link, so this one is for pointers only. */}
            <Link href={href} tabIndex={-1} aria-hidden="true" className="scene-open">
              <span className="min-w-0 flex-1">
                <Title scene={scene} />
                {logged && <LoggedBadge className="mt-2 inline-block" />}
              </span>
              <span className="pill hidden md:inline-flex">Watch</span>
            </Link>
          </div>
        </div>
        <button
          type="button"
          aria-label={`Edit ${scene.title}`}
          onClick={() => {
            close();
            onEdit();
          }}
          className="scene-edit"
        >
          <Icon name="edit" size={20} />
        </button>
      </div>
    </li>
  );
}

function LoggedBadge({ className }: { className: string }) {
  return <span className={`rounded-full bg-[#8c1d34] px-2.5 py-0.5 text-[13px] text-[#f4f2ee] ${className}`}>Logged</span>;
}

function Title({ scene }: { scene: Scene }) {
  return (
    <>
      <span className="block font-display text-[19px] leading-[1.1] wrap-anywhere">{scene.title}</span>
      <span className="mt-1 block text-[13px] opacity-75">
        {scene.film} · {scene.year}
        {scene.youtubeId && " · YouTube"}
      </span>
    </>
  );
}

/**
 * A few silent seconds of the scene's video. Another site's player takes its own clicks and is never hidden: until
 * it draws, the picture shows through it. Clicks on someone's own file pass to the picture's link and open the scene.
 */
function Preview({ scene, onShow }: { scene: Scene; onShow: () => void }) {
  const [ready, setReady] = useState(false);
  const { media } = scene;
  const upload = useFile(media?.kind === "upload" && media.type === "video" ? media.fileId : null);
  const file = media?.kind === "video" ? media.url : upload;
  const frame = previewFrame(scene);
  if (frame) {
    return (
      <iframe
        src={frame}
        title={`Preview of ${scene.title}`}
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={onShow}
        // Without scheme-light, a dark page gives light players a white background until they draw.
        className="absolute inset-0 size-full scheme-light"
      />
    );
  }
  if (!file) return null;
  return (
    <video
      src={file}
      autoPlay
      muted
      loop
      playsInline
      tabIndex={-1}
      aria-hidden="true"
      onPlaying={() => {
        if (ready) return;
        setReady(true);
        onShow();
      }}
      className={`pointer-events-none absolute inset-0 size-full bg-black object-contain transition-opacity duration-300 ${ready ? "" : "opacity-0"}`}
    />
  );
}
