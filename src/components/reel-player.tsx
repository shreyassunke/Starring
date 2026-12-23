"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type YouTubePlayer, loadYouTubeApi } from "@/lib/youtube-api";

type Props = {
  youtubeId: string;
  startSeconds: number | null;
  /** The reel on screen plays; its neighbours load but stay paused. */
  active: boolean;
  muted: boolean;
  /** The clip was removed, can't be embedded, or YouTube is unreachable. */
  onUnavailable: () => void;
};

/** YouTube's terms forbid placing anything in front of the player, even if it is invisible. */
export function ReelPlayer({ youtubeId, startSeconds, active, muted, onUnavailable }: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const [player, setPlayer] = useState<YouTubePlayer | null>(null);
  const unavailable = useEffectEvent(onUnavailable);

  useEffect(() => {
    const container = mount.current;
    if (!container) return;
    let cancelled = false;
    let created: YouTubePlayer | null = null;

    loadYouTubeApi().then(
      (api) => {
        if (cancelled) return;
        // The API replaces the element it is given, so hand it one React doesn't own.
        const target = document.createElement("div");
        container.append(target);
        created = new api.Player(target, {
          host: "https://www.youtube-nocookie.com",
          videoId: youtubeId,
          width: "100%",
          height: "100%",
          playerVars: {
            playsinline: 1,
            rel: 0,
            origin: location.origin,
            ...(startSeconds ? { start: startSeconds } : {}),
          },
          events: {
            onReady: () => !cancelled && setPlayer(created),
            onError: () => !cancelled && unavailable(),
          },
        });
      },
      () => !cancelled && unavailable(),
    );

    return () => {
      cancelled = true;
      created?.destroy();
      container.replaceChildren();
      setPlayer(null);
    };
  }, [youtubeId, startSeconds]);

  useEffect(() => {
    if (muted) player?.mute();
    else player?.unMute();
  }, [player, muted]);

  // Plays even with reduced motion on: the clip is the content, it starts muted, and it can be paused.
  useEffect(() => {
    if (active) player?.playVideo();
    else player?.pauseVideo();
  }, [player, active]);

  return <div ref={mount} className="absolute inset-0" />;
}
