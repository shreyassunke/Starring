import { describe, expect, it } from "vitest";
import { PART_SIZE, rangeWithinPart } from "@/lib/file-parts";
import { mergeCollection, seed } from "@/lib/collection";
import { draftProblem, EMPTY_DRAFT } from "@/lib/content";
import { playerFor } from "@/lib/video-sites";
import { type Page, fetchPublicPage, isPublicAddress } from "./safe-fetch";
import { allowsFraming, findVideo } from "./video-link";
import { findPicture } from "./video-picture";
import { playerState, previewFrame } from "@/lib/preview";
import { defaultThumbnail } from "@/lib/thumbnail";

/** Stands in for the web: a map of addresses to answers. */
const web = (pages: Record<string, Partial<Page> & { to?: string }>) => async (url: URL): Promise<Page> => {
  const page = pages[url.href];
  if (!page) throw new Error("offline");
  return { url: new URL(page.to ?? url.href), status: 200, headers: { "content-type": "text/html" }, body: "", ...page };
};
const embed = (url: string) => ({ youtubeId: null, startSeconds: null, media: { kind: "embed", url } });
const video = (url: string) => ({ youtubeId: null, startSeconds: null, media: { kind: "video", url } });
const mp4 = { headers: { "content-type": "video/mp4" } };

describe("default thumbnails", () => {
  const picture = async (url: URL) => (url.pathname.endsWith(".jpg") ? { type: "image/jpeg", bytes: Buffer.from(url.href) } : null);
  const find = async (from: { url: string; page?: string }, pages: Parameters<typeof web>[0]) =>
    (await findPicture(from, web(pages), picture))?.bytes.toString();

  it("asks the video's own site", async () => {
    const answer = { body: '{"thumbnail_url":"https://i.example/a.jpg"}' };
    expect(await find({ url: "https://player.vimeo.com/video/123?h=ab&muted=1" }, { "https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F123%2Fab&width=1280": answer })).toBe("https://i.example/a.jpg");
    expect(await find({ url: "https://www.tiktok.com/player/v1/99?loop=1" }, { "https://www.tiktok.com/@_/video/99": { body: '{"originCover":"https:\\u002F\\u002Fi.example\\u002Fa.jpg"}' } })).toBe("https://i.example/a.jpg");
  });
  it("reads the page the video was on, then the player", async () => {
    const from = { url: "https://a.example/player", page: "https://a.example/p" };
    expect(await find(from, { "https://a.example/p": { body: '<meta property="og:image" content="/x.jpg?a=1&amp;b=2">' } })).toBe("https://a.example/x.jpg?a=1&b=2");
    expect(await find(from, { "https://a.example/player": { body: '<video poster="y.jpg">' } })).toBe("https://a.example/y.jpg");
    expect(await find(from, { "https://a.example/p": { body: '<meta property="og:image" content="/not-a-picture">' } })).toBeUndefined();
  });
  it("needs no lookup for YouTube, files and uploads", () => {
    expect(defaultThumbnail({ youtubeId: "aaaaaaaaaaa", media: null })?.sources.at(-1)).toBe("https://i.ytimg.com/vi/aaaaaaaaaaa/mqdefault.jpg");
    expect(defaultThumbnail({ youtubeId: null, media: { kind: "video", url: "https://a.example/v.mp4" } })).toEqual({ kind: "video", sources: ["https://a.example/v.mp4"] });
    expect(defaultThumbnail({ youtubeId: null, media: null })).toBeNull();
  });
});

describe("previews", () => {
  const frame = (url: string) => previewFrame({ youtubeId: null, startSeconds: null, media: { kind: "embed", url } });
  it("starts YouTube silently, just before the scene's own moment", () => {
    const url = new URL(previewFrame({ youtubeId: "aaaaaaaaaaa", startSeconds: 42, media: null }) ?? "");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ autoplay: "1", mute: "1", start: "38" });
    expect(previewFrame({ youtubeId: "aaaaaaaaaaa", startSeconds: 2, media: null })).toContain("start=0");
  });
  it("hears when YouTube's player is playing", () => {
    expect(playerState('{"event":"onStateChange","info":1}')).toBe(1);
    expect(playerState('{"event":"infoDelivery","info":{"playerState":3}}')).toBe(3);
    expect(playerState('{"event":"onReady","info":null}')).toBeUndefined();
    expect(playerState("not json")).toBeUndefined();
    expect(playerState({})).toBeUndefined();
  });
  it("skips players that can't start in a small space", () => {
    expect(frame("https://player.vimeo.com/video/1?autoplay=1&muted=1")).toContain("vimeo");
    expect(frame("https://embed.ted.com/talks/x")).toBeNull();
    expect(frame("https://www.tiktok.com/player/v1/1")).toBeNull();
  });
});

describe("links to videos", () => {
  it.each([
    ["https://vimeo.com/76979871", "https://player.vimeo.com/video/76979871?autoplay=1&muted=1&playsinline=1"],
    ["https://vimeo.com/76979871/abc123", "https://player.vimeo.com/video/76979871?h=abc123&autoplay=1&muted=1&playsinline=1"],
    ["https://www.dailymotion.com/video/x8abcd", "https://geo.dailymotion.com/player.html?video=x8abcd&mute=true"],
    ["https://www.tiktok.com/@someone/video/7123456789", "https://www.tiktok.com/player/v1/7123456789?autoplay=1&loop=1&rel=0"],
    ["https://www.instagram.com/reel/Cabc_-1/?igsh=x", "https://www.instagram.com/reel/Cabc_-1/embed/"],
    ["https://x.com/a/status/123", "https://platform.twitter.com/embed/Tweet.html?id=123&theme=dark"],
  ])("knows the player for %s", (link, player) => {
    expect(playerFor(new URL(link))).toBe(player);
  });
  it("isn't fooled by look-alike sites", () => {
    expect(playerFor(new URL("https://vimeo.com.evil.example/76979871"))).toBeNull();
  });
  it("follows short links", async () => {
    const get = web({ "https://vm.tiktok.com/ZM1/": { to: "https://www.tiktok.com/@a/video/99" } });
    expect(await findVideo("https://vm.tiktok.com/ZM1/", get)).toEqual(embed("https://www.tiktok.com/player/v1/99?autoplay=1&loop=1&rel=0"));
  });
  it("plays a direct link, upgrading http", async () => {
    expect(await findVideo("http://a.example/v.mp4", web({ "https://a.example/v.mp4": mp4 }))).toEqual(video("https://a.example/v.mp4"));
  });
  it("finds the video a page describes", async () => {
    const page = (body: string) => web({ "https://a.example/p": { body }, "https://a.example/v.mp4": mp4, "https://a.example/player?a=1&b=2": {} });
    const find = (body: string) => findVideo("https://a.example/p", page(body));
    expect(await find('<meta content="/v.mp4" property="og:video">')).toEqual(video("https://a.example/v.mp4"));
    expect(await find("<meta name='twitter:player' content='https://a.example/player?a=1&amp;b=2'>")).toEqual({
      ...embed(""),
      media: { kind: "embed", url: "https://a.example/player?a=1&b=2", page: "https://a.example/p" },
    });
    expect(await find('<script type="application/ld+json">{"@graph":[{"@type":"VideoObject","contentUrl":"https://a.example/v.mp4"}]}</script>')).toEqual(video("https://a.example/v.mp4"));
    expect(await find("<video><source src=v.mp4></video>")).toEqual(video("https://a.example/v.mp4"));
    expect(await find('<iframe src="//www.youtube.com/embed/aaaaaaaaaaa"></iframe>')).toEqual({ youtubeId: "aaaaaaaaaaa", startSeconds: null, media: null });
  });
  it("says why when there is nothing to play", async () => {
    const blocked = { "https://a.example/p": { body: '<meta name="twitter:player" content="https://a.example/x">' }, "https://a.example/x": { headers: { "x-frame-options": "DENY" } } };
    await expect(findVideo("https://a.example/p", web(blocked))).rejects.toThrow(/doesn’t let its videos/);
    await expect(findVideo("https://a.example/p", web({ "https://a.example/p": {} }))).rejects.toThrow(/couldn’t find a video/);
    await expect(findVideo("https://a.example/p", web({}))).rejects.toThrow(/couldn’t be opened/);
    await expect(findVideo("nonsense", web({}))).rejects.toThrow(/web address/);
  });
  it("reads framing rules as browsers do", () => {
    expect(allowsFraming({})).toBe(true);
    expect(allowsFraming({ "x-frame-options": "SAMEORIGIN" })).toBe(false);
    expect(allowsFraming({ "content-security-policy": "frame-ancestors 'self'" })).toBe(false);
    expect(allowsFraming({ "content-security-policy": "frame-ancestors *", "x-frame-options": "DENY" })).toBe(true);
  });
});

describe("links into this network", () => {
  it.each(["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "172.20.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "2002:7f00:1::"])("treats %s as private", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
  it("lets public addresses through", () => {
    expect(isPublicAddress("1.1.1.1")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
  });
  it.each(["https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://1.1.1.1:8443/", "https://2130706433/"])("refuses to open %s", async (url) => {
    await expect(fetchPublicPage(new URL(url), AbortSignal.timeout(3000))).rejects.toThrow(/not allowed/);
  });
});

describe("ranges", () => {
  it("answers within one part", () => {
    expect(rangeWithinPart("bytes=0-1", 100)).toEqual({ start: 0, end: 1 });
    expect(rangeWithinPart("bytes=0-", PART_SIZE * 2)).toEqual({ start: 0, end: PART_SIZE - 1 });
    expect(rangeWithinPart(`bytes=${PART_SIZE}-`, PART_SIZE + 5)).toEqual({ start: PART_SIZE, end: PART_SIZE + 4 });
    expect(rangeWithinPart("bytes=-5", 100)).toEqual({ start: 95, end: 99 });
    for (const bad of ["bytes=100-", "bytes=5-2", "bytes=-", "bytes=0-1,3-4"]) expect(rangeWithinPart(bad, 100)).toBeNull();
  });
});

describe("choosing content", () => {
  it("insists on a format for videos but not pictures", () => {
    const link = { ...EMPTY_DRAFT, link: "vimeo.com/1" };
    expect(draftProblem(EMPTY_DRAFT)).toBe("Paste a link.");
    expect(draftProblem(link)).toMatch(/vertical or horizontal/);
    expect(draftProblem({ ...link, format: "vertical" })).toBeNull();
    const file = { blob: new Blob(), width: 1, height: 2 };
    expect(draftProblem({ ...EMPTY_DRAFT, source: "file", file: { ...file, type: "video" } })).toMatch(/vertical or horizontal/);
    expect(draftProblem({ ...EMPTY_DRAFT, source: "file", file: { ...file, type: "picture" } })).toBeNull();
  });
  it("lets a viewer's version stand in for a seed scene, or hide it", () => {
    const [first, second] = [seed.scenes[0]!, seed.scenes[1]!];
    const { scenes } = mergeCollection(seed, { actors: [], scenes: [{ ...first, title: "Mine" }, { ...second, hidden: true }] });
    expect(scenes.length).toBe(seed.scenes.length - 1);
    expect(scenes.filter((s) => s.id === first.id).map((s) => s.title)).toEqual(["Mine"]);
    expect(scenes.some((s) => s.id === second.id)).toBe(false);
  });
});
