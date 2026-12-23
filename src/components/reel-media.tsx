"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useFile } from "@/lib/hooks";
import type { Format, Media } from "@/lib/schema";

type Props = {
  media: Media;
  format: Format;
  title: string;
  active: boolean;
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
};

/** A scene's own video or picture. YouTube clips go through ReelPlayer. */
export function ReelMedia({ media, format, title, active, muted, onMutedChange }: Props) {
  const uploaded = useFile(media.kind === "upload" ? media.fileId : null);
  if (media.kind === "embed") {
    // These players can't be told to pause, so one only exists while its reel is on screen.
    return active ? (
      <iframe
        src={media.url}
        title={title}
        // No pop-ups, and it can't navigate the app away.
        sandbox="allow-scripts allow-same-origin allow-presentation"
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    ) : null;
  }
  const src = media.kind === "video" ? media.url : uploaded;
  if (!src) return null;
  if (media.kind === "upload" && media.type === "picture") {
    // eslint-disable-next-line @next/next/no-img-element -- private files can't go through the image optimizer
    return <img src={src} alt={title} className="reel-file" />;
  }
  return <Video key={src} {...{ src, format, title, active, muted, onMutedChange }} />;
}

function Video({ src, format, title, active, muted, onMutedChange }: Omit<Props, "media"> & { src: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const mute = useEffectEvent(() => onMutedChange(true));

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (!active) return el.pause();
    el.play().catch((error: unknown) => {
      // Browsers only start a clip with sound after the person has touched the page.
      if (!(error instanceof DOMException && error.name === "NotAllowedError") || el.muted) return;
      el.muted = true;
      mute();
      el.play().catch(() => {});
    });
  }, [active]);

  if (failed) {
    return (
      <p role="status" className="absolute inset-0 grid place-items-center bg-[#0b0b0c] px-6 text-center text-[15px] text-white/80">
        This video can’t be played here. Replace it with the edit button on the actor’s profile.
      </p>
    );
  }

  const toggle = () => {
    const el = video.current;
    if (el?.paused) el.play().catch(() => {});
    else el?.pause();
  };
  // Upright videos fill a phone's screen, where the browser's controls would sit under the caption.
  const tap =
    format === "vertical"
      ? {
          role: "button",
          tabIndex: 0,
          "aria-label": `Play or pause ${title}`,
          onClick: toggle,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            toggle();
          },
        }
      : { controls: true, "aria-label": title };

  return (
    <video
      ref={video}
      src={src}
      muted={muted}
      loop
      playsInline
      preload="metadata"
      onVolumeChange={(e) => {
        if (e.currentTarget.muted !== muted) onMutedChange(e.currentTarget.muted);
      }}
      onError={() => setFailed(true)}
      className="reel-file"
      {...tap}
    />
  );
}
