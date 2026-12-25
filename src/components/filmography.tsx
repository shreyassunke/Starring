"use client";

import Link from "next/link";
import { useState } from "react";
import { type Award, type FilmCredit, type FilmWithScenes, filmsWithScenes, firstFilms, groupByDecade } from "@/lib/catalogue";
import { plural } from "@/lib/collection";
import type { Scene } from "@/lib/schema";
import { Poster } from "./poster";

/** Enough to recognise someone's work. Some actors have over 300. Films with scenes are shown on top of these. */
const SHOWN_AT_FIRST = 24;

/** Someone's films and series as posters. Each opens the film's own page, where its scenes are. */
export function Filmography({ films, scenes, thisYear }: { films: FilmCredit[]; scenes: Scene[]; thisYear: number }) {
  const entries = filmsWithScenes(films, scenes);
  return (
    <>
      <FilmList title="Filmography" noun="films" films={entries.filter((f) => f.kind === "film")} thisYear={thisYear} />
      <FilmList title="Television" noun="series" films={entries.filter((f) => f.kind === "tv")} thisYear={thisYear} />
    </>
  );
}

/** By decade. Those with scenes lead each one. */
function FilmList({ title, noun, films, thisYear }: { title: string; noun: string; films: FilmWithScenes[]; thisYear: number }) {
  const [all, setAll] = useState(false);
  if (!films.length) return null;
  const groups = groupByDecade(films, thisYear);
  const first = firstFilms(groups, SHOWN_AT_FIRST);
  const isCut = first.flatMap((g) => g.films).length < films.length;
  return (
    <section className="mt-14">
      <h2 className="text-[30px]">{title}</h2>
      {(all ? groups : first).map(({ heading, films: inGroup }) => (
        <section key={heading} className="mt-8">
          <h3 className="mb-4 text-[20px] text-mute">{heading}</h3>
          <ul className="poster-grid">
            {inGroup
              .toSorted((a, b) => Number(b.scenes.length > 0) - Number(a.scenes.length > 0))
              .map((film) => (
                <PosterLink key={film.id ?? `${film.title} ${film.year}`} film={film} />
              ))}
          </ul>
        </section>
      ))}
      {!all && isCut && (
        <button type="button" onClick={() => setAll(true)} className="pill mt-8">
          Show all {films.length} {noun}
        </button>
      )}
    </section>
  );
}

/** Only the poster. What it is fades in under a pointer or keyboard focus, and is always there for screen readers. */
export function PosterLink({ film }: { film: FilmWithScenes }) {
  const { id, title, year, role, scenes } = film;
  const details = [year, role, scenes.length > 0 && plural(scenes.length, "scene")].filter(Boolean);
  return (
    <li>
      <Link
        // A film that only a scene of the viewer's names isn't in the catalogue, and has a page only for them.
        href={id ? `/films/${id}` : `/films/mine?scene=${encodeURIComponent(scenes[0]?.id ?? "")}`}
        prefetch={false}
        aria-label={[title, ...details].join(", ")}
        className="poster-link"
      >
        <Poster title={title} posterPath={film.posterPath} sizes="(width >= 760px) 200px, 31vw" />
        <span aria-hidden="true" className="poster-caption">
          <span className="block font-display text-[17px] leading-tight wrap-anywhere italic">{title}</span>
          <span className="mt-1 block text-[13px] leading-snug wrap-anywhere opacity-80">{details.join(" · ")}</span>
        </span>
      </Link>
    </li>
  );
}

export function Awards({ awards }: { awards: Award[] }) {
  const [all, setAll] = useState(false);
  if (!awards.length) return null;
  return (
    <section className="mt-14 max-w-[760px]">
      <h2 className="mb-5 text-[30px]">Awards</h2>
      <ul className="border-t border-line">
        {(all ? awards : awards.slice(0, SHOWN_AT_FIRST)).map((award) => (
          <li key={award.id} className="flex min-h-14 items-center gap-4 border-b border-line py-2.5">
            <span className="w-10 flex-none text-[15px] text-mute tabular-nums">{award.year}</span>
            <span className="min-w-0 flex-1 md:flex md:items-baseline md:justify-between md:gap-6">
              <span>{award.name}</span>
              {award.film && (
                <Link
                  href={`/films/${award.film.id}`}
                  prefetch={false}
                  className="block py-1 font-display text-[17px] text-mute italic underline-offset-4 hover:text-ink hover:underline md:max-w-[45%] md:text-right"
                >
                  {award.film.title}
                </Link>
              )}
            </span>
          </li>
        ))}
      </ul>
      {!all && awards.length > SHOWN_AT_FIRST && (
        <button type="button" onClick={() => setAll(true)} className="pill mt-6">
          Show all {awards.length} awards
        </button>
      )}
    </section>
  );
}
