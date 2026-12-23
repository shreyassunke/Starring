"use client";

import Link from "next/link";
import { useState } from "react";
import { plural } from "@/lib/collection";
import { useCollection, useHydrated, useLogbook } from "@/lib/hooks";
import { MAX_NOTE } from "@/lib/saved-data";
import { type LoggedScene, logbookText, loggedScenes, logStats } from "@/lib/logbook";
import { WhereSaved } from "./save-status";
import { SceneThumb } from "./scene-thumb";

export function LogbookView() {
  const { collection } = useCollection();
  const { log, setNote } = useLogbook();
  if (!useHydrated()) return null;

  const logged = loggedScenes(collection, log);
  if (!logged.length) return <EmptyLogbook />;

  return (
    <div className="max-w-[1000px]">
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div>
          <h1 className="text-[clamp(36px,6vw,56px)]">{plural(logged.length, "scene")} logged</h1>
          <Summary logged={logged} />
          <WhereSaved className="mt-1 text-[15px]" />
        </div>
        <ExportButtons logged={logged} />
      </header>
      <ul className="mt-12 grid grid-cols-1 gap-12 md:mt-16 md:gap-14">
        {logged.map((entry) => (
          <Entry key={entry.scene.id} entry={entry} onNote={(note) => setNote(entry.scene.id, note)} />
        ))}
      </ul>
    </div>
  );
}

function EmptyLogbook() {
  return (
    <>
      <h1 className="text-[clamp(36px,6vw,56px)]">Your logbook is empty</h1>
      <p className="mt-3 max-w-[58ch] text-mute">
        Swipe through the reels and tap Log on the scenes you’ve seen.{" "}
        <Link href="/" className="text-ink underline underline-offset-4">
          Open reels
        </Link>
      </p>
      <WhereSaved className="mt-3" />
    </>
  );
}

/** The totals in one line and, once there is more than one cinema, how the scenes divide between them. */
function Summary({ logged }: { logged: LoggedScene[] }) {
  const { actors, average, regions } = logStats(logged);
  const totals = [
    plural(actors, "actor"),
    plural(regions.length, "cinema"),
    ...(average === null ? [] : [`${average.toFixed(1)} average rating`]),
  ];
  return (
    <>
      <p className="mt-4">{totals.join(" · ")}</p>
      {regions.length > 1 && (
        <ul aria-label="Scenes from each cinema" className="mt-1 flex flex-wrap gap-x-5 text-[15px]">
          {regions.map(({ region, count }) => (
            <li key={region}>
              {region} <span className="text-mute tabular-nums">{count}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Entry({ entry: { scene, actor, rating, note }, onNote }: { entry: LoggedScene; onNote: (note: string) => void }) {
  const reel = `/?actor=${actor.id}&scene=${scene.id}`;
  return (
    <li className="grid grid-cols-[132px_minmax(0,1fr)] gap-x-4 md:grid-cols-[300px_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:gap-x-8">
      {/* The title is the same link, so keyboards and screen readers only need that one. */}
      <Link
        href={reel}
        tabIndex={-1}
        aria-hidden="true"
        className="relative isolate grid aspect-video place-items-center self-start overflow-hidden rounded-md md:row-span-2 md:rounded-[10px]"
        style={{ "--h": actor.hue }}
      >
        {/* Behind the picture, so it only shows when there is none. */}
        <span className="font-display text-[32px] text-white/25 md:text-[56px]">{scene.year}</span>
        <SceneThumb scene={scene} />
      </Link>
      <div className="self-center md:self-start md:pt-1">
        <h2 className="text-[22px] leading-[1.15] wrap-anywhere md:text-[28px]">
          <Link href={reel} className="decoration-1 underline-offset-4 hover:underline">
            {scene.title}
          </Link>
        </h2>
        <p className="mt-1.5 text-[15px] leading-normal text-mute">
          <Link href={`/actors/${actor.id}`} className="text-ink underline-offset-4 hover:underline">
            {actor.name}
          </Link>
          {" · "}
          <i>{scene.film}</i>, {scene.year}
          {scene.youtubeId && " · YouTube"}
        </p>
        {rating && (
          <p role="img" aria-label={`Rated ${rating} of 5`} className="mt-1 text-[15px] tracking-[2px] text-acc">
            {"★".repeat(rating)}
          </p>
        )}
      </div>
      <textarea
        value={note ?? ""}
        maxLength={MAX_NOTE}
        rows={1}
        onChange={(e) => onNote(e.target.value)}
        aria-label={`Notes on ${scene.title}`}
        placeholder="What stayed with you?"
        className="field col-span-2 mt-2 field-sizing-content self-start supports-[field-sizing:content]:resize-none md:col-span-1 md:col-start-2"
      />
    </li>
  );
}

function ExportButtons({ logged }: { logged: LoggedScene[] }) {
  const [message, setMessage] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(logbookText(logged));
      setMessage("Copied.");
    } catch {
      setMessage("Your browser blocked copying. Download it instead.");
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([logbookText(logged)], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "starring-logbook.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="relative flex flex-wrap gap-3">
      <button type="button" onClick={copy} className="pill">
        Copy logbook
      </button>
      <button type="button" onClick={download} className="pill">
        Download
      </button>
      <p role="status" className="absolute top-full left-0 mt-2 text-[14px] whitespace-nowrap text-mute md:right-0 md:left-auto">
        {message}
      </p>
    </div>
  );
}
