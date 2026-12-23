import { ReelsFeed } from "@/components/reels-feed";

export default async function ReelsPage({ searchParams }: PageProps<"/">) {
  const { actor, scene } = await searchParams;
  return (
    <ReelsFeed
      actorId={typeof actor === "string" ? actor : undefined}
      startId={typeof scene === "string" ? scene : undefined}
    />
  );
}
