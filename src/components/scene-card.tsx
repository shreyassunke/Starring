"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useFile } from "@/lib/hooks";
import { CONTROLS_FADE, playerState, previewFrame } from "@/lib/preview";
import type { Scene } from "@/lib/schema";
import { Icon } from "./icons";
import { SceneThumb } from "./scene-thumb";

/** Passing over a card on the way elsewhere shouldn't open it. */
const OPEN_AFTER = 90;
const PREVIEW_LENGTH = 15_000;
/** A preview that hasn't appeared by now isn't going to. */
const GIVE_UP_AFTER = 15_000;
/** YouTube allows no player smaller than this. */
const MIN_PLAYER = 204;
const GROWTH = 1.08;

/** Where the open card goes: a little larger than its tile, inside the grid's sides and above the window's lower edge. */
function place(tile: DOMRect, grid: DOMRect, info: number) {
  const shape = tile.width / tile.height;
  const width = Math.min(grid.width, Math.max(tile.width * GROWTH, MIN_PLAYER, MIN_PLAYER * shape));
  const grown = width / shape - tile.height;
  const left = Math.min(Math.max(tile.left - (width - tile.width) / 2, grid.left), grid.right - width);
  const top = Math.min(tile.top - grown / 2, Math.max(window.innerHeight, tile.bottom) - tile.height - grown - info);
  return { "--x": `${left - tile.left}px`, "--y": `${Math.min(top, tile.top) - tile.top}px`, "--w": `${width}px` };
}

/**
 * A scene on its actor's profile. At rest it is only a picture. Under a pointer it becomes a card with the
 * scene's title and edit button below the picture, never over it, because the preview may be YouTube's player.
 */
export function SceneCard({ scene, hue, logged, onEdit }: { scene: Scene; hue: number; logged: boolean; onEdit: () => void }) {
  const tile = useRef<HTMLLIElement>(null);
  const info = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const [spot, setSpot] = useState<React.CSSProperties | null>(null);
  const [preview, setPreview] = useState<"off" | "loading" | "showing">("off");
  const canPreview = previewFrame(scene) !== null || scene.media?.kind === "video" || (scene.media?.kind === "upload" && scene.media.type === "video");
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

  return (
    <li
      ref={tile}
      className="relative aspect-9/16 md:aspect-video"
      style={{ "--h": hue }}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        stopTimers();
        after(OPEN_AFTER, () => {
          open();
          if (!canPreview) return;
          setPreview("loading");
          after(GIVE_UP_AFTER, () => setPreview("off"));
        });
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
        <div className="relative aspect-9/16 md:aspect-video">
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
                after(PREVIEW_LENGTH, () => setPreview("off"));
              }}
            />
          )}
        </div>
        <div className="scene-info">
          {preview === "loading" && <span aria-hidden="true" className="scene-loading" />}
          <div ref={info} className="overflow-hidden">
            {/* The picture above is the same link, so this one is for pointers only. */}
            <Link href={href} tabIndex={-1} aria-hidden="true" className="block min-h-[68px] py-3 pr-14 pl-3.5">
              <Title scene={scene} />
              {logged && <LoggedBadge className="mt-2 inline-block" />}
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
      </span>
    </>
  );
}

/**
 * A few silent seconds of the scene's video. The picture stays until the video is moving and its player's own
 * buttons have gone. Clicks pass through to the picture's link, so they open the scene.
 */
function Preview({ scene, onShow }: { scene: Scene; onShow: () => void }) {
  const [ready, setReady] = useState(false);
  const { media } = scene;
  const upload = useFile(media?.kind === "upload" && media.type === "video" ? media.fileId : null);
  const file = media?.kind === "video" ? media.url : upload;
  const frame = previewFrame(scene);
  const look = `pointer-events-none absolute inset-0 size-full bg-black transition-opacity duration-300 ${ready ? "" : "opacity-0"}`;
  function show() {
    if (ready) return;
    setReady(true);
    onShow();
  }
  if (frame) return <PreviewFrame src={frame} title={`Preview of ${scene.title}`} className={look} onClear={show} />;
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
      onPlaying={show}
      className={`${look} object-contain`}
    />
  );
}

/** Another site's player. `onClear` runs once it has played for long enough to put its buttons away. */
function PreviewFrame({ src, title, className, onClear }: { src: string; title: string; className: string; onClear: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const clear = useEffectEvent(onClear);

  useEffect(() => {
    const player = frame.current;
    if (!player) return;
    const { origin } = new URL(src);
    let fade = 0;
    let asking = 0;
    let state: unknown;
    const countDown = (starting = 0) => (fade = window.setTimeout(clear, starting + CONTROLS_FADE));

    // YouTube says when it is playing, once asked. The others start about a second after loading.
    const isYouTube = origin === "https://www.youtube-nocookie.com";
    function loaded() {
      if (!isYouTube) return void countDown(1000);
      clearInterval(asking);
      asking = window.setInterval(() => player?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), origin), 200);
    }
    function heard(e: MessageEvent) {
      if (!isYouTube || e.source !== player?.contentWindow || e.origin !== origin) return;
      clearInterval(asking);
      const next = playerState(e.data);
      if (next === undefined || next === state) return;
      state = next;
      clearTimeout(fade);
      if (state === 1) countDown();
    }
    player.addEventListener("load", loaded);
    window.addEventListener("message", heard);
    return () => {
      clearTimeout(fade);
      clearInterval(asking);
      player.removeEventListener("load", loaded);
      window.removeEventListener("message", heard);
    };
  }, [src]);

  return (
    <iframe
      ref={frame}
      src={src}
      title={title}
      tabIndex={-1}
      allow="autoplay; encrypted-media; picture-in-picture"
      referrerPolicy="strict-origin-when-cross-origin"
      // Without scheme-light, a dark page gives light players a white background until they draw.
      className={`${className} scheme-light`}
    />
  );
}
