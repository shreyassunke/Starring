const HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtube-nocookie.com",
]);

/** Reads "90", "90s" and "1h2m3s". */
function parseStart(value: string | null): number | null {
  const m = value?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!m) return null;
  const seconds = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return seconds || null;
}

export function parseYouTubeUrl(
  input: string,
): { youtubeId: string; startSeconds: number | null } | null {
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname)) return null;
  const path = url.pathname.split("/").filter(Boolean);
  const id =
    url.hostname === "youtu.be"
      ? path[0]
      : path[0] === "watch"
        ? url.searchParams.get("v")
        : path[0] === "shorts" || path[0] === "embed" || path[0] === "live"
          ? path[1]
          : null;
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  return {
    youtubeId: id,
    startSeconds: parseStart(url.searchParams.get("t") ?? url.searchParams.get("start")),
  };
}
