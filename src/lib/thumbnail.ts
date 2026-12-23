import type { Scene } from "./schema";

/** Where a linked video's own thumbnail comes from, best first. Uploads show themselves, so they have none here. */
export function defaultThumbnail({ youtubeId, media }: Pick<Scene, "youtubeId" | "media">): { kind: "picture" | "video"; sources: string[] } | null {
  if (youtubeId) {
    // Both are 16:9 without black bars. Only the small one always exists.
    return { kind: "picture", sources: ["maxresdefault", "mqdefault"].map((size) => `https://i.ytimg.com/vi/${youtubeId}/${size}.jpg`) };
  }
  if (media?.kind === "video") return { kind: "video", sources: [media.url] };
  if (media?.kind !== "embed") return null;
  const query = new URLSearchParams({ url: media.url, ...(media.page && { page: media.page }) });
  return { kind: "picture", sources: [`/api/video-picture?${query}`] };
}
