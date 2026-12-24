"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Scene } from "@/lib/schema";
import { ReelPlayer } from "./reel-player";
import { SceneThumb } from "./scene-thumb";

/** After this many clips in a row can't play, YouTube itself is probably out of reach. */
const GIVE_UP_AFTER = 3;

/**
 * An actor's clips beside their name, one after another, silent and without controls. YouTube allows nothing in front
 * of its player, so the name stands next to it, the site's header stops being sticky while any of it is on screen, and
 * an open dialog takes it off the page and leaves the clip's thumbnail (see .profile-clip in globals.css).
 */
export function ProfileClip({ clips }: { clips: Scene[] }) {
  const frame = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  const [inView, setInView] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [turn, setTurn] = useState(0);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [failedInARow, setFailedInARow] = useState(0);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === frame.current) setOnScreen(entry.isIntersecting);
          else setInView(entry.intersectionRatio >= 0.6);
        }
      },
      { threshold: [0, 0.6] },
    );
    if (frame.current) observer.observe(frame.current);
    if (screen.current) observer.observe(screen.current);
    const onVisibility = () => setTabHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const playable = clips.filter((c) => !failed.includes(c.id));
  const clip = playable[turn % playable.length];
  if (!clip?.youtubeId || failedInARow >= GIVE_UP_AFTER) return null;

  return (
    <div className="profile-clip" data-on-screen={onScreen || undefined}>
      <div ref={frame} className="profile-clip-frame">
        <SceneThumb key={clip.id} scene={clip} />
        <div ref={screen} className="profile-clip-screen">
          <ReelPlayer
            // A new player each turn, so a lone clip starts again too.
            key={`${turn} ${clip.id}`}
            youtubeId={clip.youtubeId}
            startSeconds={clip.startSeconds}
            controls={false}
            active={inView && !tabHidden}
            muted
            onEnded={() => {
              setFailedInARow(0);
              setTurn(turn + 1);
            }}
            onUnavailable={() => {
              setFailedInARow(failedInARow + 1);
              setFailed([...failed, clip.id]);
            }}
          />
        </div>
      </div>
      <p className="mt-2 px-5 text-[13px] text-mute wrap-anywhere md:pr-5 md:pl-0">
        <Link href={`/?actor=${clip.actorId}&scene=${clip.id}`} className="underline-offset-4 hover:text-ink hover:underline">
          <span className="font-display text-[15px] italic">{clip.film}</span>, {clip.year}
        </Link>
        {" · Clip from YouTube"}
      </p>
    </div>
  );
}
