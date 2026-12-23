"use client";

import { useState } from "react";
import type { Format } from "@/lib/schema";
import type { Candidate } from "@/server/clip-finder";
import type { Approval } from "@/server/review";
import { Field } from "./actor-fields";
import { FormatChoice } from "./content-picker";

export type ReviewItem = {
  candidate: Candidate;
  leads: { slug: string; name: string; isNew: boolean }[];
  clipless: { id: string; actorSlug: string; title: string }[];
};

/** Reads "1:23" or "83". Null when it is neither. */
function readTime(text: string): number | null {
  const m = text.trim().match(/^(?:(\d{1,3}):)?(\d{1,4})$/);
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null;
}
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function whereItPlays({ onlyIn, blockedIn }: Candidate): string {
  if (onlyIn) return `Plays only in ${onlyIn.length > 6 ? `${onlyIn.length} countries` : onlyIn.join(", ") || "no country"}`;
  if (blockedIn.length) return `Blocked in ${blockedIn.length > 6 ? `${blockedIn.length} countries` : blockedIn.join(", ")}`;
  return "Plays everywhere";
}

/** One clip at a time, with the form to turn it into a scene. */
export function ReviewBoard({ slug, items }: { slug: string; items: ReviewItem[] }) {
  // The page refreshes itself when a file in `data/` changes, so judged clips are tracked by id.
  const [judged, setJudged] = useState<readonly string[]>([]);
  const waiting = items.filter((i) => !judged.includes(i.candidate.youtubeId));
  const item = waiting[0];
  if (!item) return <p className="mt-8 text-mute">That was the last one.</p>;
  return (
    <ReviewForm
      key={item.candidate.youtubeId}
      slug={slug}
      item={item}
      left={waiting.length}
      onJudged={() => setJudged((all) => [...all, item.candidate.youtubeId])}
    />
  );
}

function ReviewForm({ slug, item, left, onJudged }: { slug: string; item: ReviewItem; left: number; onJudged: () => void }) {
  const { candidate, leads, clipless } = item;
  const [actorSlug, setActorSlug] = useState(leads.some((l) => l.slug === slug) ? slug : (leads[0]?.slug ?? ""));
  const [sceneId, setSceneId] = useState<string | null>(clipless.find((s) => s.actorSlug === slug)?.id ?? null);
  const [format, setFormat] = useState<Format>("horizontal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isNew = leads.find((l) => l.slug === actorSlug)?.isNew;

  async function send(body: object) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) return onJudged();
      const answer = (await res.json()) as { error?: string };
      setError(answer.error ?? "That couldn’t be saved.");
    } catch {
      setError("The server didn’t answer. Is npm run dev still running?");
    }
    setBusy(false);
  }

  function approve(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const start = text("start").trim();
    const startSeconds = start ? readTime(start) : null;
    if (start && startSeconds === null) return setError("Write the start as minutes and seconds, such as 1:23.");
    const approval: Approval = {
      youtubeId: candidate.youtubeId,
      actorSlug,
      sceneId,
      title: text("title"),
      why: text("why"),
      tagline: text("tagline"),
      startSeconds,
      format,
    };
    void send({ action: "approve", ...approval });
  }

  return (
    <div className="mt-8 grid gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div>
        {/* Nothing may sit in front of the player. */}
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${candidate.youtubeId}?rel=0&playsinline=1`}
          title={`${candidate.film}, on YouTube`}
          allow="encrypted-media; fullscreen; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          className="aspect-video min-h-[200px] w-full"
        />
        <p className="mt-3">{candidate.videoTitle}</p>
        <p className="mt-1 text-[14px] text-mute">
          {candidate.channel} on YouTube · {clock(candidate.seconds)} · found by {candidate.foundBy}
        </p>
        <p className={`text-[14px] ${candidate.onlyIn ? "text-acc" : "text-mute"}`}>{whereItPlays(candidate)}</p>
      </div>

      <form onSubmit={approve}>
        <h2 className="text-[26px] italic">
          {candidate.film}, {candidate.year}
        </h2>
        <p className="mt-1 text-[14px] text-mute">{left} left to review</p>
        <fieldset disabled={busy} className="min-w-0">
          {clipless.length > 0 && (
            <Field label="Use this clip for">
              {(id) => (
                <select id={id} value={sceneId ?? ""} onChange={(e) => setSceneId(e.target.value || null)} className="field">
                  {clipless.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} (has no clip yet)
                    </option>
                  ))}
                  <option value="">A new scene</option>
                </select>
              )}
            </Field>
          )}
          {!sceneId && (
            <>
              <Field label="Lead actor">
                {(id) => (
                  <select id={id} value={actorSlug} onChange={(e) => setActorSlug(e.target.value)} className="field">
                    {leads.map((l) => (
                      <option key={l.slug} value={l.slug}>
                        {l.name}
                        {l.isNew ? " (new to the collection)" : ""}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {isNew && (
                <Field label="Their tagline: what makes them great">
                  {(id) => <textarea id={id} name="tagline" required maxLength={240} className="field min-h-16 resize-y" />}
                </Field>
              )}
              <Field label="Scene title, in our own words">
                {(id) => <input id={id} name="title" required maxLength={80} autoComplete="off" className="field" />}
              </Field>
              <Field label="Why it matters (can wait)">
                {(id) => <textarea id={id} name="why" maxLength={400} className="field min-h-20 resize-y" />}
              </Field>
            </>
          )}
          <Field label="Start at (optional)">
            {(id) => <input id={id} name="start" placeholder="0:00" autoComplete="off" className="field max-w-32" />}
          </Field>
          <FormatChoice legend="Video format" format={format} onChange={setFormat} />
          <div className="mt-6 flex flex-wrap gap-2.5">
            <button type="submit" className="pill pill-solid">
              Approve
            </button>
            <button type="button" onClick={() => void send({ action: "skip", youtubeId: candidate.youtubeId })} className="pill">
              Skip
            </button>
          </div>
        </fieldset>
        <p role="status" className="mt-2.5 min-h-[1.6em] text-[14px] text-acc">
          {error}
        </p>
      </form>
    </div>
  );
}
