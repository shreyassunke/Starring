import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Page } from "@/components/page";
import { type ReviewItem, ReviewBoard } from "@/components/review-board";
import { findFilm } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { loadQueues, loadShared } from "@/server/review";

export const metadata: Metadata = { title: "Review clips" };

/** Judging the clips that `npm run scenes:find` found. Exists only in `npm run dev`, never on the public site. */
export default async function ReviewPage({ searchParams }: PageProps<"/review">) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { actor } = await searchParams;
  const queues = (await loadQueues()).filter((q) => q.candidates.length);
  const queue = queues.find((q) => q.slug === actor) ?? queues[0];
  return (
    <Page>
      <h1 className="text-[clamp(36px,6vw,56px)]">Review clips</h1>
      {queue ? (
        <>
          <nav aria-label="Actors with clips to review" className="mt-6 flex flex-wrap gap-2">
            {queues.map((q) => (
              <Link
                key={q.slug}
                href={`/review?actor=${q.slug}`}
                aria-current={q === queue ? "page" : undefined}
                className={`pill px-4 text-[15px] ${q === queue ? "pill-solid" : ""}`}
              >
                {q.name} · {q.candidates.length}
              </Link>
            ))}
          </nav>
          <ReviewBoard key={queue.slug} slug={queue.slug} items={await loadItems(queue.candidates)} />
        </>
      ) : (
        <p className="mt-3 max-w-[58ch] text-mute">
          Nothing is waiting. Stop this server, run <code>npm run scenes:find -- --actor mohanlal</code> with any actor in
          the catalogue, then start it again.
        </p>
      )}
    </Page>
  );
}

/** Each clip with who could be its lead, and the scenes from its film that still have no clip. */
async function loadItems(candidates: ReviewItem["candidate"][]): Promise<ReviewItem[]> {
  const db = await getDb();
  const files = await loadShared();
  const known = new Set(files.actors.map((a) => a.id));
  const filmIds = [...new Set(candidates.map((c) => c.filmId))];
  const films = new Map(await Promise.all(filmIds.map(async (id) => [id, await findFilm(db, id)] as const)));
  return candidates.map((candidate) => ({
    candidate,
    leads: (films.get(candidate.filmId)?.cast ?? []).map(({ slug, name }) => ({ slug, name, isNew: !known.has(slug) })),
    clipless: files.scenes.flatMap((s) =>
      !s.youtubeId && files["scene-films"][s.id] === candidate.filmId ? [{ id: s.id, actorSlug: s.actorId, title: s.title }] : [],
    ),
  }));
}
