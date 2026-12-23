import { seed } from "@/lib/collection";
import { clipProblems, loadVideos } from "@/server/clip-finder";
import { loadQueues } from "@/server/review";

/**
 * Reports clips in the collection that were removed, can't be embedded, don't play everywhere or are
 * made for kids. It changes nothing. Run it at least every 30 days: `npm run scenes:check`.
 */

try {
  process.loadEnvFile(".env.local");
} catch {}
const key = process.env.YOUTUBE_API_KEY;
if (!key) {
  console.error("Set YOUTUBE_API_KEY in .env.local first (see .env.example).");
  process.exit(1);
}

// Also deletes anything found for review more than 30 days ago.
await loadQueues();
const scenes = seed.scenes.flatMap((s) => (s.youtubeId ? [{ ...s, youtubeId: s.youtubeId }] : []));
const videos = await loadVideos(scenes.map((s) => s.youtubeId), key);
const reports = scenes.flatMap((s) => {
  const problems = clipProblems(videos.get(s.youtubeId));
  return problems.length ? [`${s.id} ${s.film}, ${s.title}: ${problems.join("; ")}`] : [];
});
console.log(`Checked ${scenes.length} clips. ${reports.length} need a look.\n${reports.join("\n")}`);
