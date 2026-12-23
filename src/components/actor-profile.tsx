"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { plural, scenesOf } from "@/lib/collection";
import { useCollection, useHydrated, useLogbook, usePhoto } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { ActorFields, readActorFields } from "./actor-fields";
import { ConfirmButton } from "./confirm-button";
import { ContentEditor } from "./content-editor";
import { Icon } from "./icons";
import { PhotoInput } from "./photo-input";
import { Portrait } from "./portrait";
import { SceneThumb } from "./scene-thumb";

/** Client-side because added actors belong to the viewer, not the site. */
export function ActorProfile({ slug }: { slug: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { collection, additions, removeActor } = useCollection();
  const [editing, setEditing] = useState(false);
  const actor = collection.actors.find((a) => a.id === slug);

  if (!actor) {
    if (!hydrated) return null;
    return (
      <>
        <h1 className="text-[clamp(36px,6vw,56px)]">Actor not found</h1>
        <p className="mt-3 text-mute">If you added this actor, log in to the account you used.</p>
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
            {actor.regions.map((r) => (r === "Other" ? "World" : r)).join(", ")} cinema · {plural(scenes.length, "reel")}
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
            {!editing && (
              <button type="button" onClick={() => setEditing(true)} className="pill">
                Edit
              </button>
            )}
          </div>
        </div>
      </div>
      {editing && (
        <div className="border-b border-line py-8">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-[30px]">Edit {actor.name}</h2>
            <button type="button" onClick={() => setEditing(false)} className="pill">
              Done
            </button>
          </div>
          <div className="mt-7">
            <ContentEditor actor={actor} scenes={scenes} />
          </div>
          {added && (
            <EditActor
              actor={actor}
              onClose={() => setEditing(false)}
              onRemove={() => {
                removeActor(actor.id);
                router.push("/actors");
              }}
            />
          )}
        </div>
      )}
      <SceneStrip
        actor={actor}
        scenes={scenes}
      />
    </>
  );
}

function EditActor({
  actor,
  onClose,
  onRemove,
}: {
  actor: Actor;
  onClose: () => void;
  onRemove: () => void;
}) {
  const { updateActor } = useCollection();
  const [error, setError] = useState("");

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = readActorFields(e.currentTarget);
    if (typeof input === "string") return setError(input);
    updateActor(actor.id, input);
    onClose();
  }

  return (
    <form onSubmit={save} className="mt-10 max-w-[640px]">
      <h3 className="text-[24px]">Details</h3>
      <ActorFields actor={actor} />
      <p className="mt-4 text-[14px] text-mute">Picture (changes straight away)</p>
      <div className="mt-2 flex flex-wrap gap-2.5">
        <PhotoButtons actorId={actor.id} />
      </div>
      <div className="mt-8 flex flex-wrap gap-2.5">
        <button type="submit" className="pill pill-solid">
          Save changes
        </button>
        <button type="button" onClick={onClose} className="pill">
          Cancel
        </button>
        <ConfirmButton className="pill sm:ml-auto" onConfirm={onRemove}>
          Remove actor
        </ConfirmButton>
      </div>
      <p role="status" className="mt-2.5 text-[14px] text-acc empty:hidden">
        {error}
      </p>
    </form>
  );
}

function PhotoButtons({ actorId }: { actorId: string }) {
  const { photo, savePhoto, removePhoto } = usePhoto(actorId);
  const [error, setError] = useState("");

  return (
    <>
      <PhotoInput
        onError={setError}
        onPhoto={(blob) =>
          savePhoto(actorId, blob).catch(() => setError("The picture couldn’t be saved. Try again."))
        }
      >
        {photo ? "Change photo" : "Add photo or GIF"}
      </PhotoInput>
      {photo && (
        <ConfirmButton
          className="pill"
          onConfirm={() => removePhoto(actorId).catch(() => setError("The picture couldn’t be removed."))}
        >
          Remove photo
        </ConfirmButton>
      )}
      <p role="status" className="order-last basis-full text-[14px] text-acc empty:hidden">
        {error}
      </p>
    </>
  );
}

function SceneStrip({ actor, scenes }: { actor: Actor; scenes: Scene[] }) {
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
                <SceneThumb scene={scene} />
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
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-8 text-mute">No scenes yet.</p>
      )}
    </section>
  );
}
