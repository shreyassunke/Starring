"use client";

import Link from "next/link";
import { useClip, useCollection, useLogbook } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { Icon } from "./icons";
import { Avatar } from "./portrait";
import { ReelMedia } from "./reel-media";
import { ReelPlayer } from "./reel-player";

type Props = {
  scene: Scene;
  actor: Actor;
  position: string;
  active: boolean;
  /** On screen or next to it, so the clip should be loaded. */
  near: boolean;
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
};

export function Reel({ scene, actor, position, active, near, muted, onMutedChange }: Props) {
  const { clip, searching, reportUnavailable } = useClip(scene, near && !scene.media);
  const { media, format } = scene;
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
              <div>
                <Link href={`/actors/${actor.id}`} className="text-[15px] text-white/80 hover:text-white">
                  {actor.name}
                </Link>
                <h2 className="my-1 text-[clamp(28px,4.2vh,40px)]">{scene.title}</h2>
                <p className="font-display text-[17px] text-white/75 italic">
                  {scene.film}, {scene.year}
                </p>
              </div>
              <p className="max-w-[46ch] text-[15px] leading-normal text-white/80">{scene.why}</p>
            </div>
          </div>
        </div>
        <Rail scene={scene} actor={actor} />
      </div>
    </section>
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

function Rail({ scene, actor }: { scene: Scene; actor: Actor }) {
  const { log, toggleSeen, cycleRating } = useLogbook();
  const { keepScene } = useCollection();
  const entry = log[scene.id];

  return (
    <div className="rail">
      <Link href={`/actors/${actor.id}`} aria-label={`Open ${actor.name}'s profile`} className="rail-item">
        <Avatar actor={actor} />
        Profile
      </Link>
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
        {entry ? "Logged" : "Log"}
      </button>
      {entry && (
        <button
          type="button"
          onClick={() => cycleRating(scene.id)}
          aria-label={
            entry.rating ? `Rated ${entry.rating} of 5, press to change` : "Rate this scene from 1 to 5"
          }
          data-on={!!entry.rating}
          className="rail-item"
        >
          <span className="rail-icon">
            <Icon name="star" />
          </span>
          {entry.rating ? `${entry.rating} / 5` : "Rate"}
        </button>
      )}
    </div>
  );
}
