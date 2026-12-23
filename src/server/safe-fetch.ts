import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

/** Addresses that belong to this machine or its network, which no pasted link may reach. */
const internal = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) internal.addSubnet(net, bits, "ipv4");
// Of IPv6 only 2000::/3 is public, and parts of that carry IPv4 addresses inside.
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) internal.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !internal.check(address, "ipv4");
  return family === 6 && publicV6.check(address, "ipv6") && !internal.check(address, "ipv6");
}

export type Page = { url: URL; status: number; headers: IncomingMessage["headers"]; body: string };

const MAX_BODY = 2 * 1024 * 1024;

function getOnce(url: URL, signal: AbortSignal): Promise<Page> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || (url.port && url.port !== "443") || (isIP(host) && !isPublicAddress(host))) {
      return reject(new Error("Address not allowed"));
    }
    const req = request(
      url,
      {
        signal,
        headers: { Accept: "text/html,application/json,video/*;q=0.9,*/*;q=0.5", "User-Agent": "Mozilla/5.0 (compatible; video link preview)" },
        // The connection uses the very address checked here, so a name can't change its mind in between.
        lookup: (name, options, done) =>
          lookup(name, { ...options, all: true }, (error, found) => {
            if (error) return done(error, "", 0);
            const first = found[0];
            if (!first || !found.every((a) => isPublicAddress(a.address))) return done(new Error("Address not allowed"), "", 0);
            if (options.all) (done as unknown as (e: null, a: typeof found) => void)(null, found);
            else done(null, first.address, first.family);
          }),
      },
      (res) => {
        const finish = (body: string) => resolve({ url, status: res.statusCode ?? 0, headers: res.headers, body });
        const readable = /html|json/.test(res.headers["content-type"] ?? "");
        if (!readable) {
          finish("");
          return res.destroy();
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > MAX_BODY) {
            finish(Buffer.concat(chunks).toString("utf8"));
            res.destroy();
          }
        });
        res.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Fetches a page someone pasted a link to. Only text is read; anything else gives an empty body. */
export async function fetchPublicPage(start: URL, signal: AbortSignal): Promise<Page> {
  let url = start;
  for (let hop = 0; hop < 6; hop++) {
    const page = await getOnce(url, signal);
    const next = page.status >= 300 && page.status < 400 && page.headers.location;
    if (!next) return page;
    url = secure(new URL(next, url));
  }
  throw new Error("Too many redirects");
}

export function secure(url: URL): URL {
  if (url.protocol !== "http:") return url;
  const copy = new URL(url);
  copy.protocol = "https:";
  return copy;
}
