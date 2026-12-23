"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { plural, scenesOf } from "@/lib/collection";
import { useCollection, useHydrated, useLogbook } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { ConfirmButton } from "./confirm-button";
import { Icon } from "./icons";
import { Portrait } from "./portrait";

/** Client-side because added actors exist only in this browser's storage. */
export function ActorProfile({ slug }: { slug: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { collection, additions, removeActor, removeScene } = useCollection();
  const actor = collection.actors.find((a) => a.id === slug);

  if (!actor) {
    if (!hydrated) return null;
    return (
      <>
        <h1 className="text-[clamp(36px,6vw,56px)]">Actor not found</h1>
        <p className="mt-3 text-mute">Actors you add are saved only in the browser you added them in.</p>
        <Link href="/actors" className="pill mt-6">
          See all actors
        </Link>
      </>
    );
  }

  const scenes = scenesOf(collection.scenes, actor.id);
  const added = additions.actors.some((a) => a.id === actor.id);

  return (
    <>
      <div className="grid gap-6 border-b border-line pb-10 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)] md:items-end md:gap-11">
        <div className="max-w-60 md:max-w-none">
          <Portrait actor={actor} sizes="300px" priority />
        </div>
        <div>
          <h1 className="text-[clamp(42px,7vw,76px)]">{actor.name}</h1>
          <p className="mt-2.5 text-mute">
            {actor.region === "Other" ? "World" : actor.region} cinema · {plural(scenes.length, "reel")}
          </p>
          {actor.tagline && (
            <p className="mt-[18px] max-w-[34ch] font-display text-[21px] leading-[1.4] italic">
              {actor.tagline}
            </p>
          )}
          <div className="mt-6 flex flex-wrap gap-2.5">
            {scenes.length > 0 && (
              <Link href={`/?actor=${actor.id}`} className="pill pill-solid">
                Play reels
              </Link>
            )}
            <Link href={`/add?actor=${actor.id}`} className="pill">
              Add a scene
            </Link>
            {added && (
              <ConfirmButton
                className="pill"
                onConfirm={() => {
                  removeActor(actor.id);
                  router.push("/actors");
                }}
              >
                Remove actor
              </ConfirmButton>
            )}
          </div>
        </div>
      </div>
      <SceneStrip
        actor={actor}
        scenes={scenes}
        addedIds={new Set(additions.scenes.map((s) => s.id))}
        onRemove={removeScene}
      />
    </>
  );
}

function SceneStrip({
  actor,
  scenes,
  addedIds,
  onRemove,
}: {
  actor: Actor;
  scenes: Scene[];
  addedIds: ReadonlySet<string>;
  onRemove: (sceneId: string) => void;
}) {
  const strip = useRef<HTMLUListElement>(null);
  const { log } = useLogbook();

  function scroll(direction: 1 | -1) {
    const el = strip.current;
    el?.scrollBy({
      left: direction * el.clientWidth * 0.8,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }

  return (
    <section>
      <div className="mt-[34px] mb-4 flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-[30px]">Scenes</h2>
        {scenes.length > 2 && (
          <div className="flex gap-2">
            <button type="button" aria-label="Scroll left" onClick={() => scroll(-1)} className="pill pill-icon">
              <Icon name="left" size={18} />
            </button>
            <button type="button" aria-label="Scroll right" onClick={() => scroll(1)} className="pill pill-icon">
              <Icon name="right" size={18} />
            </button>
          </div>
        )}
      </div>
      {scenes.length ? (
        <ul ref={strip} className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-3.5 [scrollbar-width:thin]">
          {scenes.map((scene) => (
            <li key={scene.id} className="flex-[0_0_min(46vw,200px)] snap-start">
              <Link
                href={`/?actor=${actor.id}&scene=${scene.id}`}
                className="relative isolate block aspect-9/16 overflow-hidden rounded-[10px] text-[#f4f2ee] focus-visible:-outline-offset-2"
                style={{ "--h": actor.hue }}
              >
                <span className="art" />
                {log[scene.id] && (
                  <span className="absolute top-3 right-3 rounded-full bg-[#8c1d34] px-2.5 py-0.5 text-[13px]">
                    Logged
                  </span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-linear-to-b from-transparent to-black/80 px-3.5 pt-10 pb-3.5">
                  <span className="block font-display text-[19px] leading-[1.1]">{scene.title}</span>
                  <span className="mt-1 block text-[13px] text-white/75">
                    {scene.film} · {scene.year}
                  </span>
                </span>
              </Link>
              {addedIds.has(scene.id) && (
                <ConfirmButton
                  className="pill mt-2 w-full px-2 text-[13px] text-mute"
                  onConfirm={() => onRemove(scene.id)}
                >
                  Remove
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-8 text-mute">No scenes yet.</p>
      )}
    </section>
  );
}
