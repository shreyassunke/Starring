"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { useCollection } from "@/lib/hooks";
import { REGIONS, regionSchema } from "@/lib/schema";
import { parseYouTubeUrl } from "@/lib/youtube";

const text = (data: FormData, name: string) => {
  const value = data.get(name);
  return typeof value === "string" ? value.trim() : "";
};

export function AddForms({ initialActorId }: { initialActorId?: string }) {
  const { collection, addActor, addScene } = useCollection();
  const [chosenActorId, setChosenActorId] = useState(initialActorId);
  const [actorMessage, setActorMessage] = useState("");
  const [sceneMessage, setSceneMessage] = useState<React.ReactNode>("");

  const actors = [...collection.actors].sort((a, b) => a.name.localeCompare(b.name));
  const actorId = actors.find((a) => a.id === chosenActorId)?.id ?? actors[0]?.id ?? "";

  function submitActor(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = text(data, "name");
    if (!name) return setActorMessage("Enter a name.");
    const actor = addActor({
      name,
      region: regionSchema.parse(data.get("region")),
      tagline: text(data, "tagline"),
    });
    form.reset();
    setChosenActorId(actor.id);
    setActorMessage(`${actor.name} added. Now add a scene.`);
  }

  function submitScene(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const [film, title, url] = [text(data, "film"), text(data, "title"), text(data, "url")];
    if (!film || !title) return setSceneMessage("Enter the film and the scene.");
    const clip = url ? parseYouTubeUrl(url) : { youtubeId: null, startSeconds: null };
    if (!clip) return setSceneMessage("Use a link to one YouTube video, or leave it blank.");
    const scene = addScene({
      actorId,
      film,
      title,
      year: Number(data.get("year")),
      why: text(data, "why"),
      ...clip,
    });
    form.reset();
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
        <Field label="Name">
          {(id) => <input id={id} name="name" required maxLength={60} autoComplete="off" className="field" />}
        </Field>
        <Field label="Cinema">
          {(id) => (
            <select id={id} name="region" className="field">
              {REGIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="What makes them great (optional)">
          {(id) => <textarea id={id} name="tagline" maxLength={240} className="field min-h-20 resize-y" />}
        </Field>
        <button type="submit" className="pill pill-solid mt-6">
          Add actor
        </button>
        <p role="status" className="mt-2.5 min-h-[1.6em] text-[14px] text-acc">
          {actorMessage}
        </p>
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
            {(id) => <input id={id} name="film" required maxLength={80} className="field" />}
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
        <Field label="YouTube link (optional)">
          {(id) => (
            <input id={id} name="url" type="url" placeholder="https://www.youtube.com/watch?v=…" className="field" />
          )}
        </Field>
        <button type="submit" className="pill pill-solid mt-6">
          Add scene
        </button>
        <p role="status" className="mt-2.5 min-h-[1.6em] text-[14px] text-acc">
          {sceneMessage}
        </p>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="mt-4">
      <label htmlFor={id} className="text-[14px] text-mute">
        {label}
      </label>
      {children(id)}
    </div>
  );
}
