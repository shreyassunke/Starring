import type { Scene } from "./schema";

/**
 * Players that start by themselves, without sound, in a space this small. Of the others we tried, TikTok's
 * shows an advert for its app and Dailymotion's stays black, so those scenes keep their picture.
 */
const SELF_STARTING = ["player.vimeo.com", "streamable.com"];

/** Players show their own buttons for about this long after they start, in milliseconds. Nothing turns that off. */
export const CONTROLS_FADE = 4200;

/** The player to show for a silent preview, or null when the scene is a file or its site can't do it. */
export function previewFrame({ youtubeId, startSeconds, media }: Pick<Scene, "youtubeId" | "startSeconds" | "media">): string | null {
  if (youtubeId) {
    // Early by the time its buttons take to go, so the scene's own moment is the first thing seen.
    const start = Math.max(0, (startSeconds ?? 0) - Math.round(CONTROLS_FADE / 1000));
    const options = new URLSearchParams({ autoplay: "1", mute: "1", controls: "0", playsinline: "1", rel: "0", enablejsapi: "1", start: String(start) });
    return `https://www.youtube-nocookie.com/embed/${youtubeId}?${options}`;
  }
  return media?.kind === "embed" && SELF_STARTING.includes(new URL(media.url).hostname) ? media.url : null;
}

/** What a message from YouTube's player says it is doing (1 is playing), if it says. */
export function playerState(message: unknown): number | undefined {
  if (typeof message !== "string") return undefined;
  try {
    const { event, info } = JSON.parse(message) as { event?: unknown; info?: unknown };
    if (event === "onStateChange" && typeof info === "number") return info;
    const state = info && typeof info === "object" && "playerState" in info ? info.playerState : undefined;
    return typeof state === "number" ? state : undefined;
  } catch {
    return undefined;
  }
}
