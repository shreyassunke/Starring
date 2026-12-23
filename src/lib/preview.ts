import type { Scene } from "./schema";

/**
 * Players that start by themselves, without sound, in a space this small. Of the others we tried, TikTok's
 * shows an advert for its app and Dailymotion's stays black, so those scenes keep their picture.
 */
const SELF_STARTING = ["player.vimeo.com", "streamable.com"];

/** The player to show for a silent preview, or null when the scene is a file or its site can't do it. */
export function previewFrame({ youtubeId, startSeconds, media }: Pick<Scene, "youtubeId" | "startSeconds" | "media">): string | null {
  if (youtubeId) {
    const options = new URLSearchParams({ autoplay: "1", mute: "1", controls: "0", playsinline: "1", rel: "0", start: String(startSeconds ?? 0) });
    return `https://www.youtube-nocookie.com/embed/${youtubeId}?${options}`;
  }
  return media?.kind === "embed" && SELF_STARTING.includes(new URL(media.url).hostname) ? media.url : null;
}
