"use client";

import { useEffect, useId, useRef, useState } from "react";
import { hasContent, seed } from "@/lib/collection";
import { EMPTY_DRAFT, draftProblem, saveDraft } from "@/lib/content";
import { useCollection } from "@/lib/hooks";
import type { Actor, Scene } from "@/lib/schema";
import { ConfirmButton } from "./confirm-button";
import { ContentPicker } from "./content-picker";
import { SceneThumb } from "./scene-thumb";

function describe(scene: Scene): string {
  if (!hasContent(scene)) return "No video yet";
  if (scene.media?.kind === "upload" && scene.media.type === "picture") return "Picture";
  return scene.format === "vertical" ? "Vertical video" : "Horizontal video";
}

/** Every scene on an actor's profile, to remove or replace one at a time. */
export function ContentEditor({ actor, scenes }: { actor: Actor; scenes: Scene[] }) {
  const { additions, removeScene, restoreScenes } = useCollection();
  const [selectedId, setSelectedId] = useState<string>();
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const group = useId();

  const selected = scenes.find((s) => s.id === selectedId);
  const changed = new Set(additions.scenes.map((s) => s.id));
  const canRestore = seed.scenes.some((s) => s.actorId === actor.id && changed.has(s.id));

  function select(id: string) {
    setSelectedId(id);
    setReplacing(false);
    setMessage("");
  }

  return (
    <section aria-labelledby={`${group}-title`}>
      <h3 id={`${group}-title`} className="text-[24px]">
        Content
      </h3>
      <p className="mt-1.5 text-[14px] text-mute">
        {scenes.length ? "Select a scene to replace or remove it. Changes happen straight away." : "Nothing here yet. Add a scene first."}
      </p>
      <fieldset disabled={busy} className="mt-4 min-w-0">
        <legend className="sr-only">Scenes</legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-2.5">
          {scenes.map((scene) => (
            <label
              key={scene.id}
              className="relative flex cursor-pointer items-center gap-3 rounded-[10px] border border-line p-2 has-checked:border-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-acc"
            >
              <input
                type="radio"
                name={`${group}-scene`}
                checked={scene.id === selected?.id}
                onChange={() => select(scene.id)}
                className="size-[18px] flex-none accent-(--ink)"
              />
              <span
                className="relative isolate block h-16 w-9 flex-none overflow-hidden rounded-[5px]"
                style={{ "--h": actor.hue }}
              >
                <SceneThumb scene={scene} />
              </span>
              <span className="min-w-0 leading-snug">
                <span className="block truncate">{scene.title}</span>
                <span className="block truncate text-[14px] text-mute">
                  {scene.film}, {scene.year}
                </span>
                <span className="block text-[13px] text-mute">{describe(scene)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {selected && !replacing && (
        <div className="mt-4 flex flex-wrap gap-2.5">
          <button type="button" onClick={() => { setReplacing(true); setMessage(""); }} className="pill pill-solid">
            {hasContent(selected) ? "Replace" : "Add a video or picture"}
          </button>
          <button type="button" onClick={() => setConfirming(true)} className="pill">
            Remove
          </button>
        </div>
      )}
      {selected && replacing && (
        <ReplaceForm
          key={selected.id}
          scene={selected}
          onBusy={setBusy}
          onClose={(done) => {
            setReplacing(false);
            setMessage(done);
          }}
        />
      )}
      {selected && confirming && (
        <ConfirmRemoval
          scene={selected}
          canRestore={seed.scenes.some((s) => s.id === selected.id)}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            removeScene(selected.id);
            setConfirming(false);
            setSelectedId(undefined);
            setMessage(`“${selected.title}” removed.`);
          }}
        />
      )}
      <p role="status" className="mt-3 text-[14px] text-acc empty:hidden">
        {message}
      </p>
      {canRestore && !busy && (
        <ConfirmButton
          armedLabel="Press again to restore. Anything you put in their place is removed."
          onConfirm={() => {
            restoreScenes(actor.id);
            setMessage("The original scenes are back.");
          }}
          className="mt-3 min-h-11 text-[14px] text-mute underline underline-offset-4 hover:text-ink"
        >
          Restore the original scenes
        </ConfirmButton>
      )}
    </section>
  );
}

/** The old content stays on show until the new one is saved. */
function ReplaceForm({ scene, onBusy, onClose }: { scene: Scene; onBusy: (busy: boolean) => void; onClose: (message: string) => void }) {
  const { replaceContent } = useCollection();
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const saving = progress !== null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = draftProblem(draft);
    if (problem) return setError(problem);
    setError("");
    setProgress(0);
    onBusy(true);
    try {
      await replaceContent(scene, await saveDraft(draft, setProgress));
      onClose(`“${scene.title}” updated.`);
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : "Something went wrong.";
      setError(hasContent(scene) && !reason.includes("old one") ? `${reason} Your old content is still here.` : reason);
    } finally {
      setProgress(null);
      onBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-6 max-w-[560px]">
      <h4 className="font-display text-[20px]">New content for “{scene.title}”</h4>
      <ContentPicker draft={draft} disabled={saving} onChange={(d) => { setDraft(d); setError(""); }} />
      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="submit" disabled={saving} className="pill pill-solid">
          {saving ? savingLabel(draft.source, progress) : "Save new content"}
        </button>
        <button type="button" disabled={saving} onClick={() => onClose("")} className="pill">
          Cancel
        </button>
      </div>
      <p role="alert" className="mt-2.5 text-[14px] text-acc empty:hidden">
        {error}
      </p>
    </form>
  );
}

export function savingLabel(source: "link" | "file", progress: number): string {
  return source === "link" ? "Checking the link…" : `Uploading ${Math.round(progress * 100)}%`;
}

function ConfirmRemoval({ scene, canRestore, onCancel, onConfirm }: { scene: Scene; canRestore: boolean; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    // Closing it hands focus back to the button that opened it.
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      onClose={onCancel}
      className="m-auto w-[min(420px,calc(100vw-40px))] rounded-[10px] border border-line bg-card p-6 text-ink backdrop:bg-black/60"
    >
      <h2 id={title} className="text-[26px]">
        Remove “{scene.title}”?
      </h2>
      <p className="mt-3 text-mute">
        It leaves this profile and your reels, along with your rating and notes for it.{" "}
        {canRestore ? "You can bring the scene back later, but not your rating and notes." : "This can’t be undone."}
      </p>
      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="button" onClick={onConfirm} className="pill pill-solid">
          Remove
        </button>
        <button type="button" onClick={onCancel} className="pill">
          Keep it
        </button>
      </div>
    </dialog>
  );
}
