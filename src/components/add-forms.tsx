"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { type FilmChoices, filmChoicesSchema } from "@/lib/catalogue";
import { EMPTY_DRAFT, draftProblem, isChosen, saveDraft } from "@/lib/content";
import { useCollection, usePhoto } from "@/lib/hooks";
import type { Actor, Content } from "@/lib/schema";
import { ActorFields, Field, readActorFields } from "./actor-fields";
import { LookupStatus } from "./actor-finder";
import { savingLabel } from "./scene-editor";
import { ContentPicker } from "./content-picker";
import { PhotoInput } from "./photo-input";

const NO_CONTENT: Content = { youtubeId: null, startSeconds: null, media: null, format: "horizontal" };

const text = (data: FormData, name: string) => {
  const value = data.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** The films the catalogue has for an actor, to save typing. None for someone who isn't in it, or if loading fails. */
function useFilmChoices(actorId: string): FilmChoices["films"] {
  const [loaded, setLoaded] = useState<{ actorId: string; films: FilmChoices["films"] }>();
  useEffect(() => {
    if (!actorId || actorId.endsWith("-x")) return;
    const controller = new AbortController();
    fetch(`/api/actors/${encodeURIComponent(actorId)}/films`, { signal: controller.signal })
      .then(async (res) => {
        if (res.ok) setLoaded({ actorId, films: filmChoicesSchema.parse(await res.json()).films });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [actorId]);
  return loaded?.actorId === actorId ? loaded.films : [];
}

/** `catalogueActor` is the actor being added to, when they aren't in the viewer's collection yet. */
export function AddForms({ initialActorId, catalogueActor }: { initialActorId?: string; catalogueActor?: Actor }) {
  const { collection, addActor, addScene } = useCollection();
  const [chosenActorId, setChosenActorId] = useState(initialActorId);
  const { savePhoto } = usePhoto("");
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [actorMessage, setActorMessage] = useState("");
  const [newActorId, setNewActorId] = useState<string>();
  const [sceneMessage, setSceneMessage] = useState<React.ReactNode>("");
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [progress, setProgress] = useState<number | null>(null);

  const listed = collection.actors.some((a) => a.id === catalogueActor?.id);
  const actors = [...collection.actors, ...(catalogueActor && !listed ? [catalogueActor] : [])].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const actorId = actors.find((a) => a.id === chosenActorId)?.id ?? actors[0]?.id ?? "";
  const films = useFilmChoices(actors.find((a) => a.id === actorId)?.personSlug ?? actorId);
  const filmList = useId();
  const newActor = collection.actors.find((a) => a.id === newActorId);

  /** A film picked from the list brings its year, unless two films share the title. */
  function fillYear(e: React.ChangeEvent<HTMLInputElement>) {
    const matches = films.filter((f) => f.title === e.currentTarget.value);
    const year = e.currentTarget.form?.elements.namedItem("year");
    if (matches.length === 1 && matches[0]?.year && year instanceof HTMLInputElement) year.value = String(matches[0].year);
  }

  function choosePhoto(blob: Blob | null) {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(blob && { blob, url: URL.createObjectURL(blob) });
    setPhotoError("");
  }

  async function submitActor(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const input = readActorFields(form);
    if (typeof input === "string") return setActorMessage(input);
    const actor = addActor(input);
    form.reset();
    choosePhoto(null);
    setChosenActorId(actor.id);
    setNewActorId(actor.id);
    try {
      if (photo) await savePhoto(actor.id, photo.blob);
      setActorMessage(`${actor.name} added. Now add a scene.`);
    } catch {
      setActorMessage(`${actor.name} added, but the picture couldn’t be saved. Try again from their profile.`);
    }
  }

  async function submitScene(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const [film, title] = [text(data, "film"), text(data, "title")];
    if (!film || !title) return setSceneMessage("Enter the film and the scene.");
    const problem = isChosen(draft) && draftProblem(draft);
    if (problem) return setSceneMessage(problem);
    let content = NO_CONTENT;
    if (isChosen(draft)) {
      setSceneMessage("");
      setProgress(0);
      try {
        content = await saveDraft(draft, setProgress);
      } catch (error) {
        return setSceneMessage(error instanceof Error ? error.message : "Something went wrong. Try again.");
      } finally {
        setProgress(null);
      }
    }
    const scene = addScene(
      {
        actorId,
        film,
        title,
        year: Number(data.get("year")),
        why: text(data, "why"),
        ...content,
      },
      actors.find((a) => a.id === actorId),
    );
    form.reset();
    setDraft(EMPTY_DRAFT);
    setSceneMessage(
      <>
        Scene added.{" "}
        <Link href={`/?actor=${actorId}&scene=${scene.id}`} className="underline underline-offset-4">
          Watch the reel
        </Link>
      </>,
    );
  }

  return (
    <div className="mt-7 grid gap-10 md:grid-cols-2">
      <form onSubmit={submitActor}>
        <h2 className="text-[30px]">New actor</h2>
        <ActorFields />
        <Field label="Profile photo or GIF (optional)">
          {(id) => (
            <div className="mt-2 flex items-center gap-4">
              <div className="portrait-bg relative aspect-3/4 w-20 flex-none overflow-hidden rounded-sm border border-line">
                {photo && (
                  // eslint-disable-next-line @next/next/no-img-element -- a local file has nothing to optimize
                  <img src={photo.url} alt="Chosen picture" className="portrait-photo size-full" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap gap-2.5">
                  <PhotoInput id={id} onPhoto={choosePhoto} onError={setPhotoError}>
                    {photo ? "Change" : "Choose a file"}
                  </PhotoInput>
                  {photo && (
                    <button type="button" onClick={() => choosePhoto(null)} className="pill">
                      Remove
                    </button>
                  )}
                </div>
                <p role="status" className={`mt-2 text-[14px] ${photoError ? "text-acc" : "text-mute"}`}>
                  {photoError || "Upright pictures fit best. GIFs up to 4 MB."}
                </p>
              </div>
            </div>
          )}
        </Field>
        <button type="submit" className="pill pill-solid mt-6">
          Add actor
        </button>
        <p role="status" className="mt-2.5 min-h-[1.6em] text-[14px] text-acc">
          {actorMessage}
        </p>
        {newActor && (
          <div className="mt-2">
            <LookupStatus actor={newActor} />
            <Link href={`/actors/${newActor.id}`} className="inline-flex min-h-11 items-center underline underline-offset-4">
              Open {newActor.name}’s profile
            </Link>
          </div>
        )}
      </form>

      <form onSubmit={submitScene}>
        <h2 className="text-[30px]">New scene</h2>
        <Field label="Actor">
          {(id) => (
            <select id={id} value={actorId} onChange={(e) => setChosenActorId(e.target.value)} className="field">
              {actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3.5">
          <Field label="Film">
            {(id) => (
              <>
                <input id={id} name="film" required maxLength={80} list={filmList} autoComplete="off" onChange={fillYear} className="field" />
                <datalist id={filmList}>
                  {films.map((f, i) => (
                    <option key={i} value={f.title}>
                      {f.year}
                    </option>
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label="Year">
            {(id) => (
              <input id={id} name="year" type="number" min={1890} max={2100} required inputMode="numeric" className="field" />
            )}
          </Field>
        </div>
        <Field label="Scene">
          {(id) => (
            <input id={id} name="title" required maxLength={80} placeholder="e.g. The interrogation" className="field" />
          )}
        </Field>
        <Field label="Why it matters (optional)">
          {(id) => <textarea id={id} name="why" maxLength={400} className="field min-h-20 resize-y" />}
        </Field>
        <p className="mt-6 text-[14px] text-mute">Video or picture (optional)</p>
        <ContentPicker draft={draft} onChange={setDraft} disabled={progress !== null} />
        <button type="submit" disabled={progress !== null} className="pill pill-solid mt-6">
          {progress === null ? "Add scene" : savingLabel(draft.source, progress)}
        </button>
        <p role="status" className="mt-2.5 min-h-[1.6em] text-[14px] text-acc">
          {sceneMessage}
        </p>
      </form>
    </div>
  );
}
