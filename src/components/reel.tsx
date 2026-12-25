"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { isFoundScene } from "@/lib/found";
import { useClip, useCollection, useLogbook, useMarks } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { FollowButton } from "./follow-button";
import { Icon } from "./icons";
import { Avatar } from "./portrait";
import { ReelMedia } from "./reel-media";
import { ReelPlayer } from "./reel-player";

/**
 * How a phone makes room for a scene. A viewer's own upright video fills the screen, behind everything else. Nothing may
 * be in front of another site's player, so an upright one gets all but a strip at the foot. The rest is `wide`.
 */
export function phoneRoom({ format, media }: Scene): "wide" | "full" | "upright" {
  if (format === "horizontal") return "wide";
  return media && media.kind !== "embed" ? "full" : "upright";
}

type Props = {
  scene: Scene;
  actor: Actor;
  position: string;
  active: boolean;
  /** On screen or next to it, so the clip should be loaded. */
  near: boolean;
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
  /** On a phone, the last button in an upright clip's strip, and what that button opens in the strip's place. */
  stripButton: React.ReactNode;
  stripRow?: React.ReactNode;
};

export function Reel({ scene, actor, position, active, near, muted, onMutedChange, stripButton, stripRow }: Props) {
  const { clip, searching, reportUnavailable } = useClip(scene, near && !scene.media);
  const { media, format } = scene;
  const upright = phoneRoom(scene) === "upright";
  // A found clip has no title of its own. Phones show only its film.
  const untitled = isFoundScene(scene.id);
  const canMute = media ? media.kind === "video" || (media.kind === "upload" && media.type === "video") : !!clip;

  return (
    <section
      data-scene={scene.id}
      aria-label={`${scene.title}, ${actor.name}`}
      className="grid h-full snap-start snap-always place-items-center"
    >
      <div
        className="stage"
        data-format={format}
        // The app's own video or picture, which captions may sit on. Other sites' players stay uncovered.
        data-own={(media && media.kind !== "embed") || undefined}
        style={{ "--h": actor.hue }}
      >
        <div className="stage-frame">
          <div className={`art ${near ? "art-drift" : ""}`} />

          <div className="reel-media">
            {/* Behind the player, so it only shows until YouTube has loaded. */}
            <Cover
              year={scene.year}
              status={
                clip || media
                  ? undefined
                  : searching
                    ? "Looking for a clip…"
                    : scene.youtubeId
                      ? "This clip can’t be played here. You can replace it with the edit button on the actor’s profile."
                      : "There’s no clip of this scene yet. You can add one with the edit button on the actor’s profile."
              }
            />
            {media && near && (
              <ReelMedia
                media={media}
                format={format}
                title={`${scene.title}, ${scene.film}`}
                active={active}
                muted={muted}
                onMutedChange={onMutedChange}
              />
            )}
            {!media && clip && near && (
              <ReelPlayer
                key={clip.youtubeId}
                youtubeId={clip.youtubeId}
                startSeconds={clip.startSeconds}
                active={active}
                muted={muted}
                onMutedChange={onMutedChange}
                onUnavailable={() => reportUnavailable(clip.youtubeId)}
              />
            )}
          </div>

          <div className="reel-info">
            <div className="reel-meta">
              {canMute && (
                <button
                  type="button"
                  onClick={() => onMutedChange(!muted)}
                  aria-pressed={!muted}
                  className="relative -ml-2 inline-flex min-h-11 items-center gap-2 px-2 text-[15px] hover:text-white max-md:ml-0 max-md:min-w-11 max-md:justify-center"
                >
                  <Icon name={muted ? "muted" : "sound"} size={20} />
                  <span className="max-md:sr-only">{muted ? "Turn sound on" : "Turn sound off"}</span>
                </button>
              )}
              <span className="flex min-w-0 whitespace-pre tabular-nums max-md:hidden md:max-w-52">
                <span className="truncate">{actor.regions.join(", ")}</span> · {position}
              </span>
            </div>

            <div className="reel-caption">
              <div className="reel-words">
                <div className="reel-who">
                  <Link href={`/actors/${actor.id}`} className="text-[15px] text-white/80 hover:text-white max-md:text-white">
                    <Avatar actor={actor} className="reel-avatar md:hidden" />
                    <span className="max-md:truncate">{actor.name}</span>
                  </Link>
                  <FollowButton actor={actor} className="follow" />
                </div>
                <div className="reel-title">
                  <h2 className={`${untitled ? "max-md:hidden" : ""} md:my-1 md:text-[clamp(28px,4.2vh,40px)]`}>{scene.title}</h2>
                  <p className="font-display text-white/75 italic md:text-[17px]">
                    {scene.film}, {scene.year}
                  </p>
                </div>
              </div>
              <Why text={scene.why} />
            </div>
          </div>
        </div>
        <Rail scene={scene} actor={actor}>
          {upright && stripButton}
        </Rail>
        {upright && stripRow}
      </div>
    </section>
  );
}

/** Why the scene matters. On phones it keeps to one line until someone opens it. */
function Why({ text }: { text: string }) {
  const line = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  useEffect(() => {
    const el = line.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setIsCut(el.scrollWidth > el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <p data-open={open || undefined} className="reel-why max-w-[46ch] text-[15px] leading-normal text-white/80">
      <span ref={line}>{text}</span>
      {(isCut || open) && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="md:hidden">
          {open ? "less" : "more"}
        </button>
      )}
    </p>
  );
}

/** Fills the video's place while there is nothing to watch. */
function Cover({ year, status }: { year: number; status?: string }) {
  return (
    <div className="reel-cover">
      <span aria-hidden="true" className="font-display text-[clamp(64px,14vh,128px)] leading-[0.9] text-white/12">
        {year}
      </span>
      {status && (
        <p role="status" className="text-[15px] text-white/80">
          {status}
        </p>
      )}
    </div>
  );
}

function Rail({ scene, actor, children }: { scene: Scene; actor: Actor; children: React.ReactNode }) {
  const { log, toggleSeen, cycleRating } = useLogbook();
  const { likes, toggleLike } = useMarks();
  const { keepScene } = useCollection();
  const entry = log[scene.id];

  return (
    <div className="rail">
      <Link href={`/actors/${actor.id}`} aria-label={`Open ${actor.name}'s profile`} className="rail-item max-md:hidden">
        <Avatar actor={actor} className="rail-icon" />
        Profile
      </Link>
      {/* On phones the caption leads to the profile, and there is a like button instead. */}
      <button
        type="button"
        onClick={() => {
          keepScene(scene, actor);
          toggleLike(scene.id);
        }}
        aria-label="Like"
        aria-pressed={!!likes[scene.id]}
        data-on={!!likes[scene.id]}
        className="rail-item rail-like md:hidden"
      >
        <span className="rail-icon">
          <Icon name="heart" />
        </span>
      </button>
      <button
        type="button"
        onClick={() => {
          keepScene(scene, actor);
          toggleSeen(scene.id);
        }}
        aria-pressed={!!entry}
        data-on={!!entry}
        className="rail-item"
      >
        <span className="rail-icon">
          <Icon name="bookmark" />
        </span>
        <span className="max-md:sr-only">{entry ? "Logged" : "Log"}</span>
      </button>
      {entry && (
        <button
          type="button"
          onClick={() => cycleRating(scene.id)}
          aria-label={
            entry.rating ? `Rated ${entry.rating} of 5, press to change` : "Rate this scene from 1 to 5"
          }
          data-on={!!entry.rating}
          className="rail-item rail-rate"
        >
          <span className="rail-icon">
            <Icon name="star" />
          </span>
          <span className="max-md:hidden">{entry.rating ? `${entry.rating} / 5` : "Rate"}</span>
          {entry.rating && <span className="tabular-nums md:hidden">{entry.rating}</span>}
        </button>
      )}
      {children}
    </div>
  );
}
