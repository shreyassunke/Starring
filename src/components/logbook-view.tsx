"use client";

import Link from "next/link";
import { useState } from "react";
import { plural } from "@/lib/collection";
import { useCollection, useHydrated, useLogbook } from "@/lib/hooks";
import { MAX_NOTE } from "@/lib/saved-data";
import { type LoggedScene, logbookText, loggedScenes, logStats } from "@/lib/logbook";
import { WhereSaved } from "./save-status";

export function LogbookView() {
  const { collection } = useCollection();
  const { log, setNote } = useLogbook();
  if (!useHydrated()) return null;

  const logged = loggedScenes(collection, log);
  const stats = logStats(logged);
  const most = Math.max(1, ...stats.regions.map((r) => r.count));

  return (
    <>
      <h1 className="text-[clamp(36px,6vw,56px)]">
        {logged.length ? `${plural(logged.length, "scene")} logged` : "Your logbook is empty"}
      </h1>
      {logged.length === 0 && (
        <p className="mt-3 max-w-[58ch] text-mute">
          Swipe through the reels and tap Log on the scenes you’ve seen.{" "}
          <Link href="/" className="text-ink underline underline-offset-4">
            Open reels
          </Link>
        </p>
      )}

      <WhereSaved className="mt-3" />
      <dl className="my-7 grid grid-cols-2 border-y border-line md:grid-cols-4">
        <Stat value={logged.length} label={`of ${collection.scenes.length} scenes`} />
        <Stat value={stats.actors} label="actors" />
        <Stat value={stats.average?.toFixed(1) ?? "–"} label="average rating" />
        <Stat value={stats.regions.length} label="cinemas" />
      </dl>

      {stats.regions.map(({ region, count }) => (
        <div
          key={region}
          className="my-2 grid grid-cols-[minmax(0,120px)_minmax(0,1fr)_28px] items-center gap-3 text-[14px]"
        >
          <span>{region}</span>
          <span aria-hidden="true" className="h-0.5 bg-acc" style={{ width: `${(count / most) * 100}%` }} />
          <span className="tabular-nums">{count}</span>
        </div>
      ))}

      <ul className="mt-6">
        {logged.map(({ scene, actor, rating, note }) => (
          <li
            key={scene.id}
            className="grid grid-cols-[48px_minmax(0,1fr)] gap-x-[18px] gap-y-1 border-b border-line py-5 md:grid-cols-[64px_minmax(0,1fr)]"
          >
            <span className="font-display text-[22px] text-mute">{scene.year}</span>
            <div>
              <h2 className="text-[24px] leading-[1.15]">{scene.title}</h2>
              <p className="text-[14px] text-mute">
                <Link href={`/actors/${actor.id}`} className="underline underline-offset-4 hover:text-ink">
                  {actor.name}
                </Link>{" "}
                · <i>{scene.film}</i>
                {rating && (
                  <>
                    {" · "}
                    <span role="img" aria-label={`Rated ${rating} of 5`} className="tracking-[2px] text-acc">
                      {"★".repeat(rating)}
                    </span>
                  </>
                )}
              </p>
            </div>
            <textarea
              value={note ?? ""}
              maxLength={MAX_NOTE}
              onChange={(e) => setNote(scene.id, e.target.value)}
              aria-label={`Notes on ${scene.title}`}
              placeholder="What stayed with you?"
              className="col-start-2 mt-2 min-h-[52px] w-full resize-y rounded-md border border-line bg-transparent px-3 py-2.5 focus-visible:border-acc"
            />
          </li>
        ))}
      </ul>
      {logged.length > 0 && <ExportButtons logged={logged} />}
    </>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="flex flex-col-reverse justify-end py-5">
      <dt className="text-[14px] text-mute">{label}</dt>
      <dd className="font-display text-[52px] leading-none">{value}</dd>
    </div>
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
    <div className="mt-6 flex flex-wrap items-center gap-3">
      <button type="button" onClick={copy} className="pill">
        Copy logbook
      </button>
      <button type="button" onClick={download} className="pill">
        Download
      </button>
      <p role="status" className="text-[14px] text-mute">
        {message}
      </p>
    </div>
  );
}
