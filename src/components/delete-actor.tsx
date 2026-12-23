"use client";

import { useState } from "react";
import { isOwnActor, plural } from "@/lib/collection";
import { useCollection } from "@/lib/hooks";
import type { Actor } from "@/lib/schema";
import { Dialog } from "./dialog";

/** Asks before deleting an actor's profile, and stays open to say so if that fails. */
export function DeleteActor({
  actor,
  sceneCount,
  onClose,
  onDeleted,
}: {
  actor: Actor;
  sceneCount: number;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { deleteActor } = useCollection();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await deleteActor(actor);
      onDeleted();
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : "Something went wrong.";
      setError(`The profile wasn’t deleted. ${reason}`);
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Delete ${actor.name}?`} busy={busy} onClose={onClose}>
      <p className="mt-3 text-mute">
        {isOwnActor(actor.id)
          ? `This deletes the profile you added${sceneCount ? `, its ${plural(sceneCount, "scene")} and your logbook entries for ${sceneCount === 1 ? "it" : "them"}` : ""}. It can’t be undone. If our catalogue has this actor too, that profile takes its place in the list.`
          : "The profile leaves your list, and its scenes leave your reels and logbook. Other people still see it. You can restore it from its page."}
      </p>
      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="button" disabled={busy} onClick={confirm} className="pill pill-solid">
          {busy ? "Deleting…" : "Delete profile"}
        </button>
        <button type="button" data-focus disabled={busy} onClick={onClose} className="pill">
          Keep it
        </button>
      </div>
      <p role="alert" className="mt-2.5 text-[14px] text-acc empty:hidden">
        {error}
      </p>
    </Dialog>
  );
}
