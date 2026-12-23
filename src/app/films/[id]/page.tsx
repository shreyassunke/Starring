import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FilmScenes } from "@/components/film-scenes";
import { Page } from "@/components/page";
import { findFilm } from "@/server/catalogue";
import { getDb } from "@/server/db";

/** A day, as for actor pages. */
export const revalidate = 86400;

/** Made on the first visit, for the same reason as actor pages. */
export function generateStaticParams() {
  return [];
}

const loadFilm = cache(async (id: string) => (/^Q\d+$/.test(id) ? findFilm(await getDb(), id) : null));

export async function generateMetadata({ params }: PageProps<"/films/[id]">): Promise<Metadata> {
  const film = await loadFilm((await params).id).catch(() => null);
  return { title: film ? film.title : "Film" };
}

export default async function FilmPage({ params }: PageProps<"/films/[id]">) {
  const film = await loadFilm((await params).id);
  if (!film) notFound();
  const row = "flex min-h-14 items-center gap-4 border-b border-line py-2.5";
  return (
    <Page>
      <h1 className="max-w-[18ch] text-[clamp(36px,6vw,64px)] italic">{film.title}</h1>
      <p className="mt-2.5 text-mute">
        {[film.kind === "tv" ? "Series" : "Film", film.year ?? "date unknown"].join(" · ")}
      </p>
      <FilmScenes id={film.id} title={film.title} year={film.year} />
      <section className="mt-12 max-w-[760px]">
        <h2 className="text-[30px]">In this {film.kind === "tv" ? "series" : "film"}</h2>
        <p className="mt-2 mb-5 text-[15px] text-mute">Only actors Starring knows about, not the whole cast.</p>
        <ul className="border-t border-line">
          {film.cast.map(({ slug, name, role }) => (
            <li key={slug}>
              <Link href={`/actors/${slug}`} prefetch={false} className={`group ${row}`}>
                <span className="flex-1 font-display text-[19px] underline-offset-4 group-hover:underline">{name}</span>
                {role && <span className="max-w-[45%] text-right text-[15px] text-mute">{role}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      {film.awards.length > 0 && (
        <section className="mt-12 max-w-[760px]">
          <h2 className="mb-5 text-[30px]">Awards</h2>
          <ul className="border-t border-line">
            {film.awards.map(({ id, name, year, winner }) => (
              <li key={id} className={row}>
                <span className="w-10 flex-none text-[15px] text-mute tabular-nums">{year}</span>
                <span className="min-w-0 flex-1">
                  {name}
                  <span className="block text-[15px] text-mute">{winner}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
