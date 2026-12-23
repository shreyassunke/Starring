"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { type Award, type FilmCredit, firstFilms, groupByDecade } from "@/lib/catalogue";

/** Enough to recognise someone's work. Some actors have over 300. */
const SHOWN_AT_FIRST = 20;

export function Filmography({ films, thisYear }: { films: FilmCredit[]; thisYear: number }) {
  const cinema = films.filter((f) => f.kind === "film");
  const television = films.filter((f) => f.kind === "tv");
  return (
    <>
      {cinema.length > 0 && <FilmList title="Filmography" noun="films" films={cinema} thisYear={thisYear} />}
      {television.length > 0 && <FilmList title="Television" noun="series" films={television} thisYear={thisYear} />}
    </>
  );
}

function FilmList({ title, noun, films, thisYear }: { title: string; noun: string; films: FilmCredit[]; thisYear: number }) {
  const [all, setAll] = useState(false);
  const groups = groupByDecade(films, thisYear);
  const posters = films.some((f) => f.posterPath);
  return (
    <section className="mt-14 max-w-[760px]">
      <h2 className="text-[30px]">{title}</h2>
      {(all ? groups : firstFilms(groups, SHOWN_AT_FIRST)).map(({ heading, films: inGroup }) => (
        <section key={heading} className="mt-7">
          <h3 className="mb-2 text-[20px] text-mute">{heading}</h3>
          <ul className="border-t border-line">
            {inGroup.map((film) => (
              <li key={film.id} className="border-b border-line">
                <Link href={`/films/${film.id}`} prefetch={false} className="group flex min-h-14 items-center gap-4 py-2.5">
                  <span className="w-10 flex-none text-[15px] text-mute tabular-nums">{film.year}</span>
                  {posters && <Poster path={film.posterPath} />}
                  <span className="min-w-0 flex-1 md:flex md:items-baseline md:justify-between md:gap-6">
                    <span className="font-display text-[19px] leading-tight italic underline-offset-4 group-hover:underline">
                      {film.title}
                    </span>
                    {film.role && <span className="block text-[15px] text-mute md:max-w-[45%] md:text-right">{film.role}</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!all && films.length > SHOWN_AT_FIRST && (
        <button type="button" onClick={() => setAll(true)} className="pill mt-6">
          Show all {films.length} {noun}
        </button>
      )}
    </section>
  );
}

/** Only from 760px up. Phones never download it. */
function Poster({ path }: { path: string | null }) {
  return (
    <span className="relative h-[54px] w-9 flex-none overflow-hidden rounded-[2px] bg-line max-md:hidden">
      {path && <Image src={`https://image.tmdb.org/t/p/w92${path}`} alt="" fill sizes="36px" unoptimized className="object-cover" />}
    </span>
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
