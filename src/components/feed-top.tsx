"use client";

import Link from "next/link";
import { useState } from "react";
import type { FeedView } from "@/lib/collection";
import type { Region } from "@/lib/schema";
import { Icon } from "./icons";
import { LogoMark } from "./logo";

const VIEWS: { view: FeedView; label: string }[] = [
  { view: "all", label: "Reels" },
  { view: "following", label: "Following" },
  { view: "liked", label: "Liked" },
];

/**
 * The row above the reels on a phone. The filter takes the place of the views while it is open, because a sheet or menu
 * would lie over a player, which YouTube's terms forbid. `only` is the actor's name when the feed is all theirs.
 */
export function FeedTop({
  only,
  view,
  onView,
  region,
  regions,
  onRegion,
}: {
  only?: string;
  view: FeedView;
  onView: (view: FeedView) => void;
  region?: Region;
  regions: Region[];
  onRegion: (region?: Region) => void;
}) {
  const [filtering, setFiltering] = useState(false);
  if (only) {
    return (
      <div className="feed-top">
        <p className="min-w-0 flex-1 truncate pl-4 text-[19px] font-medium">{only}</p>
        <Link href="/" aria-label="Show reels from all actors" className="feed-top-button">
          <Icon name="close" size={24} />
        </Link>
      </div>
    );
  }
  return (
    <div className="feed-top">
      {filtering ? (
        <CinemaTabs region={region} regions={regions} onRegion={onRegion} />
      ) : (
        <>
          <Link href="/about" aria-label="About Starring" className="feed-top-button">
            <LogoMark className="size-7" />
          </Link>
          <div role="group" aria-label="Which reels to show" className="flex min-w-0 flex-1 justify-center">
            {VIEWS.map((v) => (
              <button key={v.view} type="button" aria-pressed={view === v.view} onClick={() => onView(v.view)} className="feed-view">
                {v.label}
              </button>
            ))}
          </div>
        </>
      )}
      <button
        type="button"
        aria-expanded={filtering}
        aria-label={region ? `Filter by cinema, showing ${region}` : "Filter by cinema"}
        data-on={!!region}
        onClick={() => setFiltering(!filtering)}
        className="feed-top-button"
      >
        <Icon name={filtering ? "close" : "filter"} size={24} />
      </button>
    </div>
  );
}

export function CinemaTabs({ region, regions, onRegion }: { region?: Region; regions: Region[]; onRegion: (region?: Region) => void }) {
  return (
    <div role="group" aria-label="Filter reels by cinema" className="filter-tabs no-scrollbar">
      {[undefined, ...regions].map((r) => (
        <button
          key={r ?? "all"}
          type="button"
          aria-pressed={region === r}
          onClick={(e) => {
            onRegion(r);
            e.currentTarget.scrollIntoView({ block: "nearest", inline: "center" });
          }}
          className="filter-tab"
        >
          {r ?? "All cinemas"}
        </button>
      ))}
    </div>
  );
}
