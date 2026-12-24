"use client";

import Link from "next/link";
import { useState } from "react";
import { type Award, type FilmCredit, type FilmWithScenes, filmsWithScenes, firstFilms, groupByDecade } from "@/lib/catalogue";
import { initials, plural, seed } from "@/lib/collection";
import { useCollection, useLogbook } from "@/lib/hooks";
import { revealOnScroll } from "@/lib/reveal";
import type { Actor, Scene } from "@/lib/schema";
import { ConfirmButton } from "./confirm-button";
import { SceneCard } from "./scene-card";
import { SceneEditor } from "./scene-editor";

/** Enough to recognise someone's work. Some actors have over 300. Films with scenes are shown on top of these. */
const SHOWN_AT_FIRST = 24;

/** Someone's films and series, each with their scenes from it. This is the only place on a profile that shows scenes. */
export function Filmography({ actor, films, scenes, thisYear }: { actor: Actor; films: FilmCredit[]; scenes: Scene[]; thisYear: number }) {
  const { log } = useLogbook();
  const { additions, restoreScenes } = useCollection();
  const [editingId, setEditingId] = useState<string>();
  const [message, setMessage] = useState("");
  const edited = scenes.find((s) => s.id === editingId);
  const changed = new Set(additions.scenes.map((s) => s.id));
  const canRestore = seed.scenes.some((s) => s.actorId === actor.id && changed.has(s.id));

  const entries = filmsWithScenes(films, scenes);
  const cinema = entries.filter((f) => f.kind === "film");
  const television = entries.filter((f) => f.kind === "tv");
  const card = (scene: Scene) => (
    <SceneCard
      key={scene.id}
      scene={scene}
      hue={actor.hue}
      logged={!!log[scene.id]}
      onEdit={() => {
        setMessage("");
        setEditingId(scene.id);
      }}
    />
  );

  return (
    <>
      <p role="status" className="mt-8 text-[14px] text-acc empty:hidden">
        {message}
      </p>
      {cinema.length > 0 && <FilmList title="Filmography" noun="films" films={cinema} thisYear={thisYear} card={card} />}
      {television.length > 0 && <FilmList title="Television" noun="series" films={television} thisYear={thisYear} card={card} />}
      {canRestore && (
        <ConfirmButton
          armedLabel="Press again to restore. Your changes to them are lost."
          onConfirm={() => {
            restoreScenes(actor.id);
            setMessage("The original scenes are back.");
          }}
          className="mt-4 min-h-11 text-[14px] text-mute underline underline-offset-4 hover:text-ink"
        >
          Restore the original scenes
        </ConfirmButton>
      )}
      {edited && (
        <SceneEditor
          key={edited.id}
          scene={edited}
          actor={actor}
          canRestore={seed.scenes.some((s) => s.id === edited.id)}
          onClose={(done) => {
            setEditingId(undefined);
            setMessage(done ?? "");
          }}
        />
      )}
    </>
  );
}

type Card = (scene: Scene) => React.ReactNode;

/** By decade: first the films with scenes, then the others as posters, or as a plain list when TMDB gave no poster at all. */
function FilmList({ title, noun, films, thisYear, card }: { title: string; noun: string; films: FilmWithScenes[]; thisYear: number; card: Card }) {
  const [all, setAll] = useState(false);
  const groups = groupByDecade(films, thisYear);
  const first = firstFilms(groups, SHOWN_AT_FIRST);
  const isCut = first.flatMap((g) => g.films).length < films.length;
  const posters = films.some((f) => f.posterPath);
  const scenes = films.flatMap((f) => f.scenes);
  return (
    <section className="mt-14">
      <h2 ref={revealOnScroll} className="text-[30px]">
        {title}
      </h2>
      {scenes.length > 0 && (
        <p ref={revealOnScroll} className="mt-1.5 text-[15px] text-mute">
          {plural(scenes.length, "scene")}
          {scenes.some((s) => s.youtubeId) && " · Clips from YouTube"}
        </p>
      )}
      {(all ? groups : first).map(({ heading, films: inGroup }) => {
        const played = inGroup.filter((f) => f.scenes.length > 0);
        const others = inGroup.filter((f) => !f.scenes.length);
        return (
          <section key={heading} className="mt-9">
            <h3 ref={revealOnScroll} className="mb-4 text-[20px] text-mute">
              {heading}
            </h3>
            {played.length > 0 && (
              <ul className="film-rows">
                {played.map((film) => (
                  <SceneFilm key={film.id ?? `${film.title} ${film.year}`} film={film} card={card} />
                ))}
              </ul>
            )}
            {others.length > 0 && (
              <ul className={`${posters ? "poster-grid" : "max-w-[760px] border-t border-line"} ${played.length ? "mt-9" : ""}`}>
                {others.map((film) => (posters ? <PosterCard key={film.id} film={film} /> : <FilmRow key={film.id} film={film} />))}
              </ul>
            )}
          </section>
        );
      })}
      {!all && isCut && (
        <button type="button" onClick={() => setAll(true)} className="pill mt-8">
          Show all {films.length} {noun}
        </button>
      )}
    </section>
  );
}

const detailOf = ({ year, role }: FilmWithScenes) => [year, role].filter(Boolean).join(" · ");

/** A film's poster with the scenes from it beside it, or below it on a phone. */
function SceneFilm({ film, card }: { film: FilmWithScenes; card: Card }) {
  const page = film.id && `/films/${film.id}`;
  return (
    <li ref={revealOnScroll} className="film-row" style={{ "--n": film.scenes.length }}>
      <div className="film-text">
        <h4 className="font-display text-[21px] leading-tight wrap-anywhere italic">
          {page ? (
            <Link href={page} prefetch={false} className="underline-offset-4 hover:underline">
              {film.title}
            </Link>
          ) : (
            film.title
          )}
        </h4>
        <p className="mt-0.5 text-[14px] leading-snug text-mute wrap-anywhere">{detailOf(film)}</p>
      </div>
      {/* The title above is the same link, so keyboards and screen readers skip this one. */}
      {page ? (
        <Link href={page} prefetch={false} tabIndex={-1} aria-hidden="true" className="film-poster">
          <Poster film={film} />
        </Link>
      ) : (
        <span aria-hidden="true" className="film-poster">
          <Poster film={film} />
        </span>
      )}
      <ul className="film-scenes">{film.scenes.map(card)}</ul>
    </li>
  );
}

function FilmRow({ film }: { film: FilmWithScenes }) {
  return (
    <li ref={revealOnScroll} className="border-b border-line">
      <Link href={`/films/${film.id}`} prefetch={false} className="group flex min-h-14 items-center gap-4 py-2.5">
        <span className="w-10 flex-none text-[15px] text-mute tabular-nums">{film.year}</span>
        <span className="min-w-0 flex-1 md:flex md:items-baseline md:justify-between md:gap-6">
          <span className="font-display text-[19px] leading-tight italic underline-offset-4 group-hover:underline">{film.title}</span>
          {film.role && <span className="block text-[15px] text-mute md:max-w-[45%] md:text-right">{film.role}</span>}
        </span>
      </Link>
    </li>
  );
}

function PosterCard({ film }: { film: FilmWithScenes }) {
  return (
    <li ref={revealOnScroll}>
      <Link href={`/films/${film.id}`} prefetch={false} className="group block">
        <Poster film={film} />
        <span className="mt-2.5 block font-display text-[17px] leading-tight wrap-anywhere italic underline-offset-4 group-hover:underline">
          {film.title}
        </span>
        <span className="mt-1 block text-[14px] leading-snug text-mute wrap-anywhere">{detailOf(film)}</span>
      </Link>
    </li>
  );
}

const posterAt = (path: string, width: number) => `https://image.tmdb.org/t/p/w${width}${path} ${width}w`;

/** A film without a poster gets its initials, as an actor without a portrait does. */
function Poster({ film: { title, posterPath } }: { film: FilmWithScenes }) {
  return (
    <span className="relative grid aspect-2/3 place-items-center overflow-hidden rounded-sm border border-line bg-card">
      {posterPath ? (
        // eslint-disable-next-line @next/next/no-img-element -- TMDB already gives it at the right size
        <img
          src={`https://image.tmdb.org/t/p/w342${posterPath}`}
          srcSet={[posterAt(posterPath, 185), posterAt(posterPath, 342)].join(", ")}
          sizes="(width >= 760px) 170px, 30vw"
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <span aria-hidden="true" className="font-display text-[34px] text-mute italic">
          {initials(title)}
        </span>
      )}
    </span>
  );
}

export function Awards({ awards }: { awards: Award[] }) {
  const [all, setAll] = useState(false);
  if (!awards.length) return null;
  return (
    <section className="mt-14 max-w-[760px]">
      <h2 ref={revealOnScroll} className="mb-5 text-[30px]">
        Awards
      </h2>
      <ul className="border-t border-line">
        {(all ? awards : awards.slice(0, SHOWN_AT_FIRST)).map((award) => (
          <li key={award.id} ref={revealOnScroll} className="flex min-h-14 items-center gap-4 border-b border-line py-2.5">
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
