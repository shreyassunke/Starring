"use client";

import Link from "next/link";
import { useState } from "react";
import { type Person, type Photo, toActor } from "@/lib/catalogue";
import { useCataloguePerson } from "@/lib/catalogue-search";
import { isOwnActor, plural, scenesOf, seed } from "@/lib/collection";
import { withSharedClips } from "@/lib/found";
import { useCollection, useHydrated, useLogbook, usePhoto } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { ActorFields, readActorFields } from "./actor-fields";
import { LookupMessage, LookupStatus } from "./actor-finder";
import { Biography } from "./bio";
import { ConfirmButton } from "./confirm-button";
import { DeleteActor } from "./delete-actor";
import { Awards, Filmography } from "./filmography";
import { PhotoInput } from "./photo-input";
import { Portrait } from "./portrait";
import { SceneCard } from "./scene-card";
import { SceneEditor } from "./scene-editor";

/** For what replaces the button someone just used. */
const takeFocus = (el: HTMLElement | null) => el?.focus();

const inSeed = (actorId: string) => seed.actors.some((a) => a.id === actorId);

/**
 * Client-side because added actors belong to the viewer, not the site. `person` is who the catalogue has at this
 * address. For an actor someone added, it is loaded here instead, from the person they are linked to.
 */
export function ActorProfile({ slug, person, today }: { slug: string; person: Person | "unavailable" | null; today: string }) {
  const hydrated = useHydrated();
  const { collection, additions, restoreActor } = useCollection();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Who was just deleted here. An actor someone added leaves no other trace. */
  const [deletedName, setDeletedName] = useState<string>();
  const hidden = additions.actors.find((a) => a.id === slug && a.hidden);
  const inCollection = collection.actors.find((a) => a.id === slug);
  const known = person === "unavailable" || inSeed(slug) ? null : person;
  const fromCatalogue = known && toActor(known);
  // The catalogue's photo may have changed since a viewer saved this actor, and the credit must match it.
  const linked = useCataloguePerson(inCollection?.personSlug);
  const actor = fromCatalogue
    ? { ...fromCatalogue, ...inCollection, portraitPath: fromCatalogue.portraitPath }
    : inCollection && { ...inCollection, portraitPath: linked.person?.portraitPath ?? inCollection.portraitPath };
  const facts = person === "unavailable" ? null : (person ?? linked.person);

  const gone = hidden?.name ?? deletedName;
  if (gone) {
    return (
      <>
        <h1 className="text-[clamp(36px,6vw,56px)] wrap-anywhere">{gone} is deleted</h1>
        <p role="status" className="mt-3 max-w-[58ch] text-mute">
          {hidden ? "This profile is no longer in your list. Restoring it brings back its scenes and your logbook entries for them." : "The profile you added is gone."}
        </p>
        <div className="mt-6 flex flex-wrap gap-2.5">
          <Link href="/actors" ref={deletedName ? takeFocus : undefined} className="pill pill-solid">
            See all actors
          </Link>
          {hidden && (
            <button
              type="button"
              onClick={() => {
                setDeletedName(undefined);
                restoreActor(slug);
              }}
              className="pill"
            >
              Restore profile
            </button>
          )}
        </div>
      </>
    );
  }
  if (!actor) {
    if (!hydrated) return null;
    if (person === "unavailable") return <h1 className="text-[clamp(36px,6vw,56px)]">This actor couldn’t be loaded</h1>;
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

  // Clips found for an actor someone added are already among their own scenes.
  const shown = person && person !== "unavailable" ? withSharedClips(collection, additions, actor, person.clips) : collection;
  const scenes = scenesOf(shown.scenes, actor.id);
  const added = !inSeed(actor.id) && additions.actors.some((a) => a.id === actor.id);

  return (
    <>
      <div className="grid gap-6 border-b border-line pb-10 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)] md:items-end md:gap-11">
        <div className="max-w-60 md:max-w-none">
          <Portrait actor={actor} sizes="300px" priority />
          {facts?.photo && actor.portraitPath === `/commons/${facts.photo.file}` && <PhotoCredit actorId={actor.id} photo={facts.photo} />}
        </div>
        <div>
          <h1 className="text-[clamp(42px,7vw,76px)]">{actor.name}</h1>
          <p className="mt-2.5 text-mute">
            {actor.regions.map((r) => (r === "Other" ? "World" : r)).join(", ")} cinema
            {(scenes.length > 0 || !known) && ` · ${plural(scenes.length, "reel")}`}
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
            <Link href={`/add?actor=${actor.id}`} className={`pill ${known && !scenes.length ? "pill-solid" : ""}`}>
              Add a scene
            </Link>
            {added && !editing && (
              <button type="button" onClick={() => setEditing(true)} className="pill">
                Edit details
              </button>
            )}
            <button type="button" disabled={!hydrated} onClick={() => setDeleting(true)} className="pill">
              Delete profile
            </button>
          </div>
        </div>
      </div>
      {deleting && (
        <DeleteActor
          actor={actor}
          sceneCount={scenes.length}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            setDeletedName(actor.name);
          }}
        />
      )}
      {added && editing && <EditActor actor={actor} onClose={() => setEditing(false)} />}
      {isOwnActor(actor.id) && (
        <div className="mt-8 empty:hidden">
          <LookupStatus actor={actor} />
          {linked.failed && (
            <LookupMessage onRetry={linked.retry}>The biography and films couldn’t be loaded.</LookupMessage>
          )}
        </div>
      )}
      {facts && <Biography bio={facts.bio} today={today} checkedOn={facts.checkedOn} />}
      {/* A catalogue actor nobody has added scenes to: the button above says what to do. */}
      {(scenes.length > 0 || !known) && <SceneGrid actor={actor} scenes={scenes} />}
      {facts && <Filmography films={facts.films} thisYear={Number(today.slice(0, 4))} />}
      {facts && <Awards awards={facts.awards} />}
    </>
  );
}

/** Its licence asks for this wherever the photo is shown large. */
function PhotoCredit({ actorId, photo }: { actorId: string; photo: Photo }) {
  const { photo: own } = usePhoto(actorId);
  if (own) return null;
  return (
    <p className="mt-2 text-[13px] text-mute [overflow-wrap:anywhere]">
      <a href={photo.source} className="underline underline-offset-4 hover:text-ink">
        Photo
      </a>{" "}
      by {photo.author},{" "}
      {photo.licenseUrl ? (
        <a href={photo.licenseUrl} className="underline underline-offset-4 hover:text-ink">
          {photo.license}
        </a>
      ) : (
        photo.license
      )}
    </p>
  );
}

function EditActor({ actor, onClose }: { actor: Actor; onClose: () => void }) {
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
    <form onSubmit={save} className="border-b border-line py-8">
      <div className="max-w-[640px]">
        <h2 className="text-[30px]">Edit details</h2>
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
        </div>
        <p role="status" className="mt-2.5 text-[14px] text-acc empty:hidden">
          {error}
        </p>
      </div>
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

function SceneGrid({ actor, scenes }: { actor: Actor; scenes: Scene[] }) {
  const { log } = useLogbook();
  const { additions, restoreScenes } = useCollection();
  const [editingId, setEditingId] = useState<string>();
  const [message, setMessage] = useState("");
  const edited = scenes.find((s) => s.id === editingId);
  const changed = new Set(additions.scenes.map((s) => s.id));
  const canRestore = seed.scenes.some((s) => s.actorId === actor.id && changed.has(s.id));

  return (
    <section>
      <h2 className="mt-[34px] mb-4 text-[30px]">Scenes</h2>
      <p role="status" className="mb-3 text-[14px] text-acc empty:hidden">
        {message}
      </p>
      {scenes.length ? (
        <ul className="scene-grid">
          {scenes.map((scene) => (
            <SceneCard
              key={scene.id}
              scene={scene}
              hue={actor.hue}
              logged={!!log[scene.id]}
              onEdit={() => {
                setMessage("");
                setEditingId(scene.id);
              }}
            />
          ))}
        </ul>
      ) : (
        <p className="py-8 text-mute">No scenes yet.</p>
      )}
      {canRestore && (
        <ConfirmButton
          armedLabel="Press again to restore. Your changes to them are lost."
          onConfirm={() => {
            restoreScenes(actor.id);
            setMessage("The original scenes are back.");
          }}
          className="mt-2 min-h-11 text-[14px] text-mute underline underline-offset-4 hover:text-ink"
        >
          Restore the original scenes
        </ConfirmButton>
      )}
      {edited && (
        <SceneEditor
          key={edited.id}
          scene={edited}
          actor={actor}
          canRestore={seed.scenes.some((s) => s.id === edited.id)}
          onClose={(done) => {
            setEditingId(undefined);
            setMessage(done ?? "");
          }}
        />
      )}
    </section>
  );
}
