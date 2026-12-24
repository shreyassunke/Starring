"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Picture } from "@/lib/catalogue";
import { revealOnScroll } from "@/lib/reveal";
import { Icon } from "./icons";

const SHOWN_AT_FIRST = 12;

/** Pictures of someone, in rows of one height. Opening one shows it large, with its credit. */
export function Pictures({ name, pictures }: { name: string; pictures: Picture[] }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number>();
  if (!pictures.length) return null;
  return (
    <section className="mt-14">
      <h2 ref={revealOnScroll} className="mb-5 text-[30px]">
        Pictures
      </h2>
      <ul className="picture-rows">
        {(all ? pictures : pictures.slice(0, SHOWN_AT_FIRST)).map((picture, i) => (
          <li key={picture.src} ref={revealOnScroll} style={{ "--ratio": picture.width / picture.height }}>
            <button type="button" aria-label={`Open picture ${i + 1} of ${pictures.length} of ${name}`} onClick={() => setOpen(i)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- both sources already give it at the right size */}
              <img src={picture.src} alt="" loading="lazy" width={picture.width} height={picture.height} />
            </button>
          </li>
        ))}
      </ul>
      {!all && pictures.length > SHOWN_AT_FIRST && (
        <button type="button" onClick={() => setAll(true)} className="pill mt-6">
          Show all {pictures.length} pictures
        </button>
      )}
      {open !== undefined && <Viewer name={name} pictures={pictures} at={open} onMove={setOpen} onClose={() => setOpen(undefined)} />}
    </section>
  );
}

function Viewer({
  name,
  pictures,
  at,
  onMove,
  onClose,
}: {
  name: string;
  pictures: Picture[];
  at: number;
  onMove: (to: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    el?.querySelector<HTMLElement>("[data-focus]")?.focus();
    // Closing it hands focus back to the picture that opened it, if done before it leaves the page.
    return () => el?.close();
  }, []);
  const picture = pictures[at];
  if (!picture) return null;
  const move = (by: 1 | -1) => onMove((at + by + pictures.length) % pictures.length);
  const link = "underline underline-offset-4";

  return (
    <dialog
      ref={dialog}
      aria-label={`Pictures of ${name}`}
      // React's development mode closes and reopens it on arrival, and the event comes after that.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") move(1);
        if (e.key === "ArrowLeft") move(-1);
      }}
      className="picture-viewer"
    >
      <div className="min-h-0 flex-1 p-4 md:p-8">
        {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
        <img key={picture.large} src={picture.large} alt={`${name}, picture ${at + 1}`} className="size-full object-contain" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 pb-4 md:px-8 md:pb-6">
        <p aria-live="polite" className="min-w-0 text-[14px] opacity-80 wrap-anywhere">
          <span className="tabular-nums">
            {at + 1} of {pictures.length}
          </span>
          {" · "}
          {picture.credit ? (
            <>
              <a href={picture.source} className={link}>
                Photo
              </a>{" "}
              by {picture.credit.author},{" "}
              {picture.credit.licenseUrl ? (
                <a href={picture.credit.licenseUrl} className={link}>
                  {picture.credit.license}
                </a>
              ) : (
                picture.credit.license
              )}
            </>
          ) : (
            <a href={picture.source} className={link}>
              From TMDB
            </a>
          )}
        </p>
        <div className="flex gap-2">
          {pictures.length > 1 && (
            <>
              <button type="button" aria-label="Previous picture" onClick={() => move(-1)} className="viewer-button">
                <Icon name="left" size={20} />
              </button>
              <button type="button" aria-label="Next picture" onClick={() => move(1)} className="viewer-button">
                <Icon name="right" size={20} />
              </button>
            </>
          )}
          <button type="button" data-focus aria-label="Close" onClick={() => dialog.current?.close()} className="viewer-button">
            <Icon name="close" size={20} />
          </button>
        </div>
      </div>
    </dialog>
  );
}
