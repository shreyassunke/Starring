import type { LinkedVideo } from "@/lib/schema";
import { playerFor } from "@/lib/video-sites";
import { parseYouTubeUrl } from "@/lib/youtube";
import { type Page, fetchPublicPage, secure } from "./safe-fetch";

/** Something the person who pasted the link can act on. */
export class LinkProblem extends Error {}

const NOT_FOUND = "We couldn’t find a video on that page. Try the video’s own page, or upload the file.";
const BLOCKED = "That site doesn’t let its videos play anywhere else. Upload the file instead.";

export const unescape = (text: string) =>
  text.replace(/&(?:amp|#38|#x26);/gi, "&").replace(/&(?:quot|#34);/gi, '"').replace(/&#(?:39|x27);/gi, "'").replace(/&#x2f;|&#47;/gi, "/");

function attributes(tag: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    found[(m[1] ?? "").toLowerCase()] = unescape(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return found;
}

export const tags = (html: string, name: string) =>
  [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => attributes(m[0]));

type Candidate = { url: string; kind: "embed" | "video" | "unknown" };

function fromJsonLd(html: string): Candidate[] {
  const found: Candidate[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "embedUrl" && typeof value === "string") found.push({ url: value, kind: "embed" });
      else if (key === "contentUrl" && typeof value === "string" && String((node as { "@type"?: unknown })["@type"]).includes("Video")) found.push({ url: value, kind: "video" });
      else visit(value);
    }
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1] ?? ""));
    } catch {}
  }
  return found;
}

/** Where a page says its video is, best first. */
export function videosInPage(html: string): Candidate[] {
  const meta = tags(html, "meta").map((m) => ({ name: (m.property ?? m.name ?? "").toLowerCase(), content: m.content ?? "" }));
  const all = (...names: string[]) => meta.filter((m) => names.includes(m.name) && m.content).map((m) => m.content);
  const og = all("og:video:secure_url", "og:video:url", "og:video");
  return [
    ...og.map((url): Candidate => ({ url, kind: "unknown" })),
    ...all("twitter:player").map((url): Candidate => ({ url, kind: "embed" })),
    ...fromJsonLd(html),
    ...[...tags(html, "video"), ...tags(html, "source")].flatMap((t): Candidate[] => (t.src ? [{ url: t.src, kind: "video" }] : [])),
    // Any other frame could be an advert, so only frames from known video sites count.
    ...tags(html, "iframe").flatMap((t): Candidate[] => {
      const src = t.src ?? t["data-src"] ?? "";
      const url = URL.canParse(src, "https://a.invalid") ? secure(new URL(src, "https://a.invalid")) : null;
      return url && known(url) ? [{ url: url.href, kind: "embed" }] : [];
    }),
  ];
}

function known(url: URL): LinkedVideo | null {
  const youtube = parseYouTubeUrl(url.href);
  if (youtube) return { ...youtube, media: null };
  const player = playerFor(url);
  return player ? { youtubeId: null, startSeconds: null, media: { kind: "embed", url: player } } : null;
}

const isVideo = (page: Page) => /^video\/(mp4|webm|quicktime|ogg)/i.test(String(page.headers["content-type"]));

/** Whether a page lets other sites show it in a frame. */
export function allowsFraming(headers: Page["headers"]): boolean {
  const policy = String(headers["content-security-policy"] ?? "").match(/frame-ancestors([^;]*)/i)?.[1];
  // When both are sent, browsers follow the policy and ignore the older header.
  if (policy !== undefined) return /(^|\s)(\*|https:)(\s|$)/.test(policy);
  return !headers["x-frame-options"];
}

const file = (url: URL): LinkedVideo => ({ youtubeId: null, startSeconds: null, media: { kind: "video", url: url.href } });

/** Finds the video behind a link to any website. Throws a LinkProblem when there is none to play. */
export async function findVideo(link: string, get = fetchPublicPage): Promise<LinkedVideo> {
  if (!URL.canParse(link)) throw new LinkProblem("That isn’t a web address. Copy the whole link.");
  const url = secure(new URL(link));
  const direct = known(url);
  if (direct) return direct;

  const signal = AbortSignal.timeout(12_000);
  let page: Page;
  try {
    page = await get(url, signal);
  } catch {
    throw new LinkProblem("That page couldn’t be opened. Check the link, or upload the file.");
  }
  // Short links lead to the site they stand for.
  const target = known(page.url);
  if (target) return target;
  if (page.status >= 400) throw new LinkProblem("That page couldn’t be opened. Check the link, or upload the file.");
  // The pasted address, because the one it leads to may only work for a while.
  if (isVideo(page)) return file(url);

  let blocked = false;
  const seen = new Set<string>();
  for (const candidate of videosInPage(page.body)) {
    if (!URL.canParse(candidate.url, page.url)) continue;
    const at = secure(new URL(candidate.url, page.url));
    if (seen.has(at.href)) continue;
    seen.add(at.href);
    if (seen.size > 6) break;
    const match = known(at);
    if (match) return match;
    const found = await get(at, signal).catch(() => null);
    if (!found || found.status >= 400) continue;
    if (isVideo(found)) return file(at);
    if (candidate.kind === "video") continue;
    if (allowsFraming(found.headers)) {
      return { youtubeId: null, startSeconds: null, media: { kind: "embed", url: at.href, page: page.url.href } };
    }
    blocked = true;
  }
  throw new LinkProblem(blocked ? BLOCKED : NOT_FOUND);
}
