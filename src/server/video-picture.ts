import { type Page, type Picture, fetchPublicPage, fetchPublicPicture, secure } from "./safe-fetch";
import { tags, unescape } from "./video-link";

/** The text of a JSON string, whose slashes may be written as codes. */
function textOf(json: string): string {
  try {
    return String(JSON.parse(json));
  } catch {
    return "";
  }
}

/** Where a page says the picture for its video is, best first. */
export function picturesInPage(html: string): string[] {
  const meta = tags(html, "meta").map((m) => ({ name: (m.property ?? m.name ?? "").toLowerCase(), content: m.content ?? "" }));
  const named = (...names: string[]) => meta.filter((m) => names.includes(m.name)).map((m) => m.content);
  return [
    ...named("og:image:secure_url", "og:image:url", "og:image"),
    ...named("twitter:image", "twitter:image:src"),
    ...tags(html, "video").map((t) => t.poster ?? ""),
    // Instagram's player only has the picture itself.
    ...tags(html, "img").flatMap((t) => (t.class?.includes("EmbeddedMediaImage") ? [t.src ?? ""] : [])),
    // "originCover" is TikTok's.
    ...[...html.matchAll(/"(?:thumbnailUrl|originCover)"\s*:\s*\[?\s*("https?:[^"]+")/g)].map((m) => unescape(textOf(m[1] ?? ""))),
  ].filter((src) => src && !src.includes("/rsrc.php/")); // Facebook and Instagram's own logos
}

type Lead = { url: string; is: "picture" | "oembed" | "page" };

/** Places to look for the picture of a video shown in another site's player. */
export function leadsFor(player: URL, page?: string): Lead[] {
  const id = player.pathname.split("/").filter(Boolean);
  const oembed = (service: string, video: string): Lead => ({ url: `${service}?url=${encodeURIComponent(video)}&width=1280`, is: "oembed" });
  const last: Lead[] = [...(page ? [{ url: page, is: "page" } as const] : []), { url: player.href, is: "page" }];
  switch (player.hostname) {
    case "player.vimeo.com": {
      const hash = player.searchParams.get("h");
      return [oembed("https://vimeo.com/api/oembed.json", `https://vimeo.com/${id[1]}${hash ? `/${hash}` : ""}`), ...last];
    }
    case "geo.dailymotion.com":
      return [{ url: `https://www.dailymotion.com/thumbnail/video/${player.searchParams.get("video")}`, is: "picture" }];
    case "www.tiktok.com":
      return [{ url: `https://www.tiktok.com/@_/video/${id[2]}`, is: "page" }];
    case "streamable.com":
      return [oembed("https://api.streamable.com/oembed", `https://streamable.com/${id[1]}`), ...last];
    case "embed.ted.com":
      return [oembed("https://www.ted.com/services/v1/oembed.json", `https://www.ted.com${player.pathname}`), ...last];
    case "archive.org":
      return [{ url: `https://archive.org/services/img/${id[1]}`, is: "picture" }, ...last];
    case "drive.google.com":
      return [{ url: `https://drive.google.com/thumbnail?id=${id[2]}&sz=w1280`, is: "picture" }];
    case "www.instagram.com":
      return [{ url: `https://www.instagram.com/p/${id[1]}/`, is: "page" }, ...last];
    case "www.facebook.com":
      return [{ url: player.searchParams.get("href") ?? player.href, is: "page" }];
    case "platform.twitter.com":
      return [{ url: `https://x.com/i/status/${player.searchParams.get("id")}`, is: "page" }];
    default:
      return last;
  }
}

function pictureInOembed(body: string): string[] {
  try {
    const data: unknown = JSON.parse(body);
    return typeof data === "object" && data && "thumbnail_url" in data ? [String(data.thumbnail_url)] : [];
  } catch {
    return [];
  }
}

/** The picture a site shows for one of its videos, or null when it doesn't share one. */
export async function findPicture(
  { url, page }: { url: string; page?: string },
  getPage: (url: URL, signal: AbortSignal) => Promise<Page> = fetchPublicPage,
  getPicture: (url: URL, signal: AbortSignal) => Promise<Picture | null> = fetchPublicPicture,
): Promise<Picture | null> {
  const signal = AbortSignal.timeout(12_000);
  for (const lead of leadsFor(new URL(url), page)) {
    let base = new URL(lead.url);
    let found = [lead.url];
    if (lead.is !== "picture") {
      const at = await getPage(base, signal).catch(() => null);
      if (!at || at.status >= 400) continue;
      base = at.url;
      found = lead.is === "oembed" ? pictureInOembed(at.body) : picturesInPage(at.body);
    }
    for (const src of found.slice(0, 3)) {
      if (!URL.canParse(src, base)) continue;
      const picture = await getPicture(secure(new URL(src, base)), signal).catch(() => null);
      if (picture) return picture;
    }
  }
  return null;
}
