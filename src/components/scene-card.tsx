"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useFile } from "@/lib/hooks";
import type { Scene } from "@/lib/schema";
import { Icon } from "./icons";
import { SceneThumb } from "./scene-thumb";

/** Passing over a tile on the way elsewhere shouldn't start it. */
const PLAY_AFTER = 700;
const PREVIEW_LENGTH = 15_000;

/**
 * A scene on its actor's profile. At rest it is only a picture. Under a pointer or keyboard focus the title and the
 * edit button fade in on it, and nothing moves. Only someone's own video file plays here, silently: YouTube and other
 * sites' players bring their own titles and buttons, and nothing of ours may cover them. See docs/YOUTUBE_RULES.md.
 */
export function SceneCard({ scene, hue, logged, onEdit }: { scene: Scene; hue: number; logged: boolean; onEdit: () => void }) {
  const timer = useRef<number>(undefined);
  const [playing, setPlaying] = useState(false);
  const { media } = scene;
  const hasFile = media?.kind === "video" || (media?.kind === "upload" && media.type === "video");

  useEffect(() => () => clearTimeout(timer.current), []);

  function playSoon() {
    timer.current = window.setTimeout(() => {
      setPlaying(true);
      timer.current = window.setTimeout(() => setPlaying(false), PREVIEW_LENGTH);
    }, PLAY_AFTER);
  }
  function stop() {
    clearTimeout(timer.current);
    setPlaying(false);
  }

  return (
    <li
      className="scene-card aspect-9/16 md:aspect-video"
      style={{ "--h": hue }}
      onPointerEnter={(e) => {
        if (hasFile && e.pointerType === "mouse") playSoon();
      }}
      onPointerLeave={stop}
    >
      <Link
        href={`/?actor=${scene.actorId}&scene=${scene.id}`}
        aria-label={`${scene.title}, ${scene.film}, ${scene.year}${logged ? ", logged" : ""}`}
        className="scene-picture"
      >
        <SceneThumb scene={scene} />
        {playing && <Preview scene={scene} />}
        {logged && (
          <span className="absolute top-3 left-3 rounded-full bg-[#8c1d34] px-2.5 py-0.5 text-[13px] text-[#f4f2ee]">Logged</span>
        )}
        <span aria-hidden="true" className="scene-caption">
          <span className="block font-display text-[19px] leading-[1.1] wrap-anywhere">{scene.title}</span>
          <span className="mt-1 block text-[13px] opacity-75">
            {scene.film} · {scene.year}
            {scene.youtubeId && " · YouTube"}
          </span>
        </span>
      </Link>
      <button type="button" aria-label={`Edit ${scene.title}`} onClick={onEdit} className="scene-edit">
        <Icon name="edit" size={20} />
      </button>
    </li>
  );
}

/** A few silent seconds of someone's own file, over its picture once it plays. */
function Preview({ scene: { media } }: { scene: Scene }) {
  const [ready, setReady] = useState(false);
  const upload = useFile(media?.kind === "upload" ? media.fileId : null);
  const file = media?.kind === "video" ? media.url : upload;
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
      onPlaying={() => setReady(true)}
      className={`absolute inset-0 size-full bg-black object-contain transition-opacity duration-300 ${ready ? "" : "opacity-0"}`}
    />
  );
}
