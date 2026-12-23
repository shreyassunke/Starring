"use client";

import { useState } from "react";
import { useFile } from "@/lib/hooks";
import type { Scene } from "@/lib/schema";
import { defaultThumbnail } from "@/lib/thumbnail";

/** YouTube answers with a tiny grey picture when a video has no picture of the size asked for. */
const YOUTUBE_BLANK_WIDTH = 120;

/** The picture chosen for a scene, else its video's own: the source's picture, or the first moment. Else only the backdrop. */
export function SceneThumb({ scene, onMissing }: { scene: Scene; onMissing?: () => void }) {
  const upload = scene.media?.kind === "upload" ? scene.media : null;
  const file = useFile(scene.thumbnailId ?? upload?.fileId ?? null);
  const fallback = defaultThumbnail(scene);
  const [failed, setFailed] = useState<readonly string[]>([]);

  const isVideo = !scene.thumbnailId && (upload ? upload.type === "video" : fallback?.kind === "video");
  const sources = scene.thumbnailId || upload ? (file ? [file] : []) : (fallback?.sources ?? []);
  const src = sources.find((s) => !failed.includes(s));
  const look = "absolute inset-0 size-full object-cover";

  function fail(broken: string) {
    setFailed((all) => [...all, broken]);
    if (broken === sources.at(-1)) onMissing?.();
  }

  return (
    <>
      <span className="art" />
      {src &&
        (isVideo ? (
          // The time makes iPhones draw a first frame.
          <video key={src} src={`${src}#t=0.1`} onError={() => fail(src)} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true" className={look} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- private files can't go through the image optimizer
          <img
            key={src}
            src={src}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => fail(src)}
            onLoad={(e) => {
              if (src.includes("ytimg.com") && e.currentTarget.naturalWidth <= YOUTUBE_BLANK_WIDTH) fail(src);
            }}
            className={look}
          />
        ))}
    </>
  );
}
