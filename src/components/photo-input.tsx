"use client";

import { useState } from "react";
import { PHOTO_TYPES, preparePhoto } from "@/lib/photo";

/** A file picker that looks like a button. It hands over a checked picture, ready to save. */
export function PhotoInput({
  id,
  children,
  className = "",
  onPhoto,
  onError,
}: {
  id?: string;
  children: React.ReactNode;
  className?: string;
  onPhoto: (photo: Blob) => void | Promise<void>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  async function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    onError("");
    try {
      await onPhoto(await preparePhoto(file));
    } catch (error) {
      onError(error instanceof Error ? error.message : "That picture couldn’t be used.");
    } finally {
      // So that choosing the same file again still counts as a change.
      input.value = "";
      setBusy(false);
    }
  }

  return (
    <label className={`pill relative cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-acc ${className}`}>
      <input
        id={id}
        type="file"
        accept={PHOTO_TYPES}
        disabled={busy}
        onChange={choose}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
      {busy ? "Opening…" : children}
    </label>
  );
}
