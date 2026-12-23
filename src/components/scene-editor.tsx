"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { accountStore } from "@/lib/account-store";
import { hasContent } from "@/lib/collection";
import { EMPTY_DRAFT, draftProblem, saveDraft } from "@/lib/content";
import { useCollection } from "@/lib/hooks";
import type { Scene } from "@/lib/schema";
import { ContentPicker, FormatChoice } from "./content-picker";
import { PhotoInput } from "./photo-input";
import { SceneThumb } from "./scene-thumb";

type Props = {
  scene: Scene;
  hue: number;
  /** It is a built-in scene, so removing it can be undone. */
  canRestore: boolean;
  /** `done` says what happened, when the editor closes because of it. */
  onClose: (done?: string) => void;
};

/** Everything that can be done to one scene: replace, re-tag, choose a thumbnail, remove. */
export function SceneEditor({ scene, hue, canRestore, onClose }: Props) {
  const { removeScene } = useCollection();
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<"options" | "replace" | "remove">("options");
  const [busy, setBusy] = useState(false);
  const title = useId();
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    // Closing it hands focus back to the button that opened it, if done before it leaves the page.
    return () => el?.close();
  }, []);

  const headings = {
    options: `Edit “${scene.title}”`,
    replace: `New content for “${scene.title}”`,
    remove: `Remove “${scene.title}”?`,
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      // React's development mode closes and reopens it on arrival, and the event comes after that.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] overflow-y-auto rounded-[10px] border border-line bg-card p-6 text-ink backdrop:bg-black/60"
    >
      <h2 id={title} className="text-[26px] wrap-anywhere">
        {headings[view]}
      </h2>
      {view === "options" && (
        <Options scene={scene} hue={hue} busy={busy} onBusy={setBusy} onView={setView} onClose={() => onClose()} />
      )}
      {view === "replace" && (
        <ReplaceForm
          scene={scene}
          onBusy={setBusy}
          onBack={() => setView("options")}
          onSaved={() => onClose(`“${scene.title}” updated.`)}
        />
      )}
      {view === "remove" && (
        <>
          <p className="mt-3 text-mute">
            It leaves this profile and your reels, along with your rating and notes for it.{" "}
            {canRestore ? "You can bring the scene back later, but not your rating and notes." : "This can’t be undone."}
          </p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => {
                removeScene(scene.id);
                onClose(`“${scene.title}” removed.`);
              }}
              className="pill pill-solid"
            >
              Remove
            </button>
            <button type="button" autoFocus onClick={() => setView("options")} className="pill">
              Keep it
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}

function Options({
  scene,
  hue,
  busy,
  onBusy,
  onView,
  onClose,
}: {
  scene: Scene;
  hue: number;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onView: (view: "replace" | "remove") => void;
  onClose: () => void;
}) {
  const { changeScene } = useCollection();
  const [message, setMessage] = useState("");
  /** The video's site gave no thumbnail. */
  const [missing, setMissing] = useState(false);
  const thumbnail = useId();

  async function change(work: () => Promise<Partial<Scene>>, done: string) {
    onBusy(true);
    setMessage("Saving…");
    try {
      await changeScene(scene, await work());
      setMessage(done);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      onBusy(false);
    }
  }

  return (
    <>
      <fieldset disabled={busy} className="mt-1 min-w-0">
        {hasContent(scene) && (
          <FormatChoice
            legend="Format"
            format={scene.format}
            onChange={(format) => change(async () => ({ format }), `Format changed to ${format}.`)}
          />
        )}
        <p id={thumbnail} className="mt-5 text-[14px] text-mute">
          Thumbnail
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <span
            className="relative isolate block aspect-video w-36 shrink-0 overflow-hidden rounded-sm"
            style={{ "--h": hue }}
          >
            <SceneThumb key={scene.thumbnailId} scene={scene} onMissing={() => setMissing(true)} />
          </span>
          <div role="group" aria-labelledby={thumbnail} className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={!scene.thumbnailId}
              onClick={() => scene.thumbnailId && change(async () => ({ thumbnailId: null }), "Using the default thumbnail.")}
              className={`pill ${scene.thumbnailId ? "" : "pill-solid"}`}
            >
              Default
            </button>
            <PhotoInput
              className={scene.thumbnailId ? "pill-solid" : ""}
              onError={setMessage}
              onPhoto={(picture) =>
                change(async () => ({ thumbnailId: await accountStore.saveFile(picture, () => {}) }), "Thumbnail saved.")
              }
            >
              {scene.thumbnailId ? "Change picture" : "Choose a picture"}
            </PhotoInput>
          </div>
        </div>
        <p className="mt-2 text-[14px] text-mute">{defaultHint(scene, missing)}</p>
        <p className="mt-5 text-[14px] text-mute">Content</p>
        <div className="mt-2 flex flex-wrap gap-2.5">
          <button type="button" onClick={() => onView("replace")} className="pill">
            {hasContent(scene) ? "Replace" : "Add a video or picture"}
          </button>
          <button type="button" onClick={() => onView("remove")} className="pill">
            Remove
          </button>
        </div>
      </fieldset>
      <p role="status" className="mt-4 min-h-5 text-[14px] text-acc">
        {message}
      </p>
      <button type="button" disabled={busy} onClick={onClose} className="pill pill-solid mt-3">
        Done
      </button>
    </>
  );
}

function defaultHint(scene: Scene, missing: boolean): string {
  if (!hasContent(scene)) return "Add a video to get a default thumbnail, or choose a picture.";
  if (missing && !scene.thumbnailId) return "This video’s site doesn’t share a thumbnail, so choose a picture.";
  if (scene.media?.kind === "upload" && scene.media.type === "picture") return "The default is the picture itself.";
  if (scene.media && scene.media.kind !== "embed") return "The default is the video’s first frame.";
  return "The default is the thumbnail from the video’s own site.";
}

/** The old content stays on show until the new one is saved. */
function ReplaceForm({
  scene,
  onBusy,
  onBack,
  onSaved,
}: {
  scene: Scene;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
  onSaved: () => void;
}) {
  const { changeScene } = useCollection();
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
      await changeScene(scene, await saveDraft(draft, setProgress));
      onSaved();
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : "Something went wrong.";
      setError(hasContent(scene) && !reason.includes("nothing has changed") ? `${reason} Your old content is still here.` : reason);
    } finally {
      setProgress(null);
      onBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3">
      <ContentPicker
        draft={draft}
        disabled={saving}
        onChange={(d) => {
          setDraft(d);
          setError("");
        }}
      />
      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="submit" disabled={saving} className="pill pill-solid">
          {saving ? savingLabel(draft.source, progress) : "Save new content"}
        </button>
        <button type="button" disabled={saving} onClick={onBack} className="pill">
          Back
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
