/**
 * The address of the player a well-known site offers for its videos, or null.
 * Each starts muted where the site allows it, because browsers block autoplay with sound.
 */
export function playerFor(url: URL): string | null {
  const host = url.hostname.replace(/^(www|m|mobile)\./, "");
  const path = url.pathname;
  const id = (pattern: RegExp) => path.match(pattern)?.[1];
  let found: string | undefined;

  switch (host) {
    case "vimeo.com":
    case "player.vimeo.com": {
      const m = path.match(/\/(\d{5,})(?:\/([0-9a-f]+))?/);
      if (!m) return null;
      const hash = m[2] ?? url.searchParams.get("h");
      return `https://player.vimeo.com/video/${m[1]}?${hash ? `h=${encodeURIComponent(hash)}&` : ""}autoplay=1&muted=1&playsinline=1`;
    }
    case "dailymotion.com":
    case "dai.ly":
      found = id(host === "dai.ly" ? /^\/(\w+)/ : /\/video\/(\w+)/);
      return found ? `https://geo.dailymotion.com/player.html?video=${found}&mute=true` : null;
    case "tiktok.com":
      found = id(/\/(?:video|v1|v2)\/(\d+)/);
      return found ? `https://www.tiktok.com/player/v1/${found}?autoplay=1&loop=1&rel=0` : null;
    case "instagram.com":
      found = id(/\/(?:p|reels?|tv)\/([\w-]+)/);
      return found ? `https://www.instagram.com/reel/${found}/embed/` : null;
    case "facebook.com": {
      const watch = path.startsWith("/watch") && url.searchParams.get("v");
      if (!watch && !/\/(?:videos|reel)\/(?:[^/]+\/)?\d+/.test(path)) return null;
      const page = watch ? `https://www.facebook.com/watch/?v=${encodeURIComponent(watch)}` : `https://www.facebook.com${path}`;
      return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(page)}&autoplay=true&mute=true&show_text=false`;
    }
    case "streamable.com":
      found = id(/^\/(?:e\/|o\/)?(\w+)$/);
      return found ? `https://streamable.com/e/${found}?autoplay=1&muted=1` : null;
    case "x.com":
    case "twitter.com":
      found = id(/\/status\/(\d+)/);
      return found ? `https://platform.twitter.com/embed/Tweet.html?id=${found}&theme=dark` : null;
    case "drive.google.com":
      found = id(/\/file\/d\/([\w-]+)/);
      return found ? `https://drive.google.com/file/d/${found}/preview` : null;
    default:
      return null;
  }
}
