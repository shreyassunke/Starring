import type { Viewport } from "next";
import { ReelsFeed } from "@/components/reels-feed";
import { newShuffle } from "@/lib/collection";

/** Black on phones, like the feed there. The rest is as in the layout. */
export const viewport: Viewport = {
  themeColor: [
    { media: "(max-width: 759px)", color: "#000000" },
    { media: "(prefers-color-scheme: light)", color: "#fafaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0b" },
  ],
};

export default async function ReelsPage({ searchParams }: PageProps<"/">) {
  const { actor, scene } = await searchParams;
  return (
    <ReelsFeed
      actorId={typeof actor === "string" ? actor : undefined}
      startId={typeof scene === "string" ? scene : undefined}
      // Chosen on the server, so the browser starts with the order it was sent. This runs again on every click on Reels.
      shuffle={newShuffle()}
    />
  );
}
