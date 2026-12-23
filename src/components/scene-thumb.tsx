"use client";

import { useFile } from "@/lib/hooks";
import type { Scene } from "@/lib/schema";

/** A scene's uploaded picture, or the first moment of its uploaded video. Otherwise only the backdrop. */
export function SceneThumb({ scene }: { scene: Scene }) {
  const upload = scene.media?.kind === "upload" ? scene.media : null;
  const src = useFile(upload?.fileId ?? null);
  const look = "absolute inset-0 size-full object-cover";
  return (
    <>
      <span className="art" />
      {upload && src && (upload.type === "picture" ? (
        // eslint-disable-next-line @next/next/no-img-element -- private files can't go through the image optimizer
        <img src={src} alt="" loading="lazy" className={look} />
      ) : (
        // The time makes iPhones draw a first frame.
        <video src={`${src}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" className={look} />
      ))}
    </>
  );
}
