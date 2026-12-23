"use client";

import { useId, useLayoutEffect, useRef } from "react";

/**
 * A box over the page, open for as long as it is rendered. While `busy`, Escape doesn't close it.
 * It opens with focus on the first control, or on one marked `data-focus`.
 */
export function Dialog({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    el?.querySelector<HTMLElement>("[data-focus]")?.focus();
    // Closing it hands focus back to the button that opened it, if done before it leaves the page.
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      // React's development mode closes and reopens it on arrival, and the event comes after that.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] overflow-y-auto rounded-[10px] border border-line bg-card p-6 text-ink backdrop:bg-black/60"
    >
      <h2 id={heading} className="text-[26px] wrap-anywhere">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
