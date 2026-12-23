"use client";

import Link from "next/link";
import { useState } from "react";
import { initials } from "@/lib/collection";
import { useLogbook } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { watchUrl } from "@/lib/youtube";
import { Icon } from "./icons";
import { ReelPlayer } from "./reel-player";

type Props = {
  scene: Scene;
  actor: Actor;
  position: string;
  active: boolean;
  /** On screen or next to it, so the clip should be loaded. */
  near: boolean;
  muted: boolean;
  onToggleMuted: () => void;
};

export function Reel({ scene, actor, position, active, near, muted, onToggleMuted }: Props) {
  const [unavailable, setUnavailable] = useState(false);
  const clip = unavailable ? null : scene.youtubeId;

  return (
    <section
      data-scene={scene.id}
      aria-label={`${scene.title}, ${actor.name}`}
      className="grid h-full snap-start snap-always place-items-center md:py-3.5"
    >
      <div className="stage" style={{ "--h": actor.hue }}>
        <div className="stage-frame">
          <div className={`art ${near ? "art-drift" : ""}`} />
          <div className="absolute inset-x-[22px] top-16 flex justify-between text-[13px] text-white/70 tabular-nums">
            <span>{position}</span>
            <span>{actor.region}</span>
          </div>

          {clip ? (
            <div className="absolute inset-x-0 top-24">
              {near ? (
                <ReelPlayer
                  youtubeId={clip}
                  startSeconds={scene.startSeconds}
                  active={active}
                  muted={muted}
                  onUnavailable={() => setUnavailable(true)}
                />
              ) : (
                <div className="aspect-video w-full bg-black" />
              )}
              <button
                type="button"
                onClick={onToggleMuted}
                aria-pressed={!muted}
                className="mt-2 ml-3 inline-flex min-h-11 items-center gap-2 px-2 text-[15px] text-white/80 hover:text-white"
              >
                <Icon name={muted ? "muted" : "sound"} size={20} />
                {muted ? "Turn sound on" : "Turn sound off"}
              </button>
            </div>
          ) : (
            <>
              <div
                aria-hidden="true"
                className="absolute inset-x-[22px] top-[22%] font-display text-[clamp(64px,12vh,96px)] leading-[0.9] text-white/8"
              >
                {scene.year}
              </div>
              <a
                href={watchUrl(scene)}
                target="_blank"
                rel="noopener"
                aria-label={`Watch ${scene.title} on YouTube`}
                className="absolute top-[42%] left-1/2 grid size-[76px] -translate-1/2 place-items-center rounded-full border border-white/55 transition duration-300 hover:scale-105 hover:bg-white/8"
              >
                <svg viewBox="0 0 18 22" width="18" height="22" className="ml-1.5" aria-hidden="true">
                  <path d="M0 0l18 11L0 22z" fill="#fff" />
                </svg>
              </a>
            </>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-b from-transparent to-black/80 pt-[90px] pr-[84px] pb-[26px] pl-[22px] md:pr-[22px]">
            <Link
              href={`/actors/${actor.id}`}
              className="pointer-events-auto text-[15px] text-white/80 hover:text-white"
            >
              {actor.name}
            </Link>
            <h2 className="my-1 text-[clamp(28px,4.2vh,40px)]">{scene.title}</h2>
            <p className="font-display text-[17px] text-white/75 italic">
              {scene.film}, {scene.year}
            </p>
            <p className="mt-2.5 text-[15px] leading-normal text-white/80">{scene.why}</p>
          </div>
        </div>
        <Rail scene={scene} actor={actor} />
      </div>
    </section>
  );
}

function Rail({ scene, actor }: { scene: Scene; actor: Actor }) {
  const { log, toggleSeen, cycleRating } = useLogbook();
  const entry = log[scene.id];

  return (
    <div className="rail">
      <Link href={`/actors/${actor.id}`} aria-label={`Open ${actor.name}'s profile`} className="rail-item">
        <span className="rail-icon rail-avatar">{initials(actor.name)}</span>
        Profile
      </Link>
      <button
        type="button"
        onClick={() => toggleSeen(scene.id)}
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
      <a
        href={watchUrl(scene)}
        target="_blank"
        rel="noopener"
        aria-label={`Watch ${scene.title} on YouTube`}
        className="rail-item"
      >
        <span className="rail-icon">
          <Icon name="external" />
        </span>
        Watch
      </a>
    </div>
  );
}
