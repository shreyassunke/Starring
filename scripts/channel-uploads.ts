import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { TRUSTED_HANDLES } from "@/lib/clip-search";
import { type Upload, listUploads } from "@/server/clip-finder";
import { uploadsFile } from "@/server/review";

const WEEK = 7 * 24 * 60 * 60 * 1000;
/** The newest 5,000 uploads of each channel. */
const PAGES_PER_CHANNEL = 100;

const uploadsSchema = z.object({
  listedAt: z.number(),
  uploads: z.array(z.object({ youtubeId: z.string(), title: z.string() })),
});

/** Every trusted channel's uploads. Listing them costs up to 2,800 of YouTube's 10,000 daily units, so the list is kept for a week. With `whole`, a list with gaps is refused. */
export async function allUploads(key: string, { whole = false } = {}): Promise<Upload[]> {
  const kept = await readFile(uploadsFile(), "utf8").then((text) => uploadsSchema.parse(JSON.parse(text)), () => null);
  if (kept && Date.now() - kept.listedAt < WEEK) return kept.uploads;
  const handles = [...TRUSTED_HANDLES];
  const uploads: Upload[] = [];
  const failed: string[] = [];
  console.log(`Listing ${handles.length} trusted channels…`);
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let handle = handles.shift(); handle; handle = handles.shift()) {
        try {
          const listed = await listUploads(handle, key, PAGES_PER_CHANNEL);
          uploads.push(...listed);
          console.log(`  ${handle}: ${listed.length}`);
        } catch (error) {
          failed.push(`${handle} (${error instanceof Error ? error.message : "failed"})`);
        }
      }
    }),
  );
  if (failed.length && whole) throw new Error(`Couldn't list ${failed.join(", ")}.`);
  // A list with gaps isn't kept, so the next run tries again.
  if (failed.length) console.log(`Couldn't list ${failed.join(", ")}.`);
  else {
    await mkdir(path.dirname(uploadsFile()), { recursive: true });
    await writeFile(uploadsFile(), JSON.stringify({ listedAt: Date.now(), uploads }));
  }
  return uploads;
}
