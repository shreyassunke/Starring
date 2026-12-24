import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FilmCast } from "@/components/film-cast";
import { FilmScenes } from "@/components/film-scenes";
import { Page } from "@/components/page";
import { Poster } from "@/components/poster";
import { dateInWords } from "@/lib/catalogue";
import { hueFor, plural } from "@/lib/collection";
import { getDb } from "@/server/db";
import { type FilmPage as FilmFacts, loadFilmPage } from "@/server/film-page";

/** A day, as for actor pages. */
export const revalidate = 86400;

/** Made on the first visit, for the same reason as actor pages. */
export function generateStaticParams() {
  return [];
}

const loadFilm = cache(async (id: string) => (/^Q\d+$/.test(id) ? loadFilmPage(await getDb(), id) : null));

export async function generateMetadata({ params }: PageProps<"/films/[id]">): Promise<Metadata> {
  const film = await loadFilm((await params).id).catch(() => null);
  return film ? { title: film.title, description: film.details?.overview ?? undefined } : { title: "Film" };
}

export default async function FilmPage({ params }: PageProps<"/films/[id]">) {
  const film = await loadFilm((await params).id);
  if (!film) notFound();
  return (
    <Page>
      <FilmTop film={film} />
      <FilmScenes film={{ id: film.id, title: film.title, year: film.year }} known={film.known} />
      <About film={film} />
      <FilmCast cast={film.cast} />
      <FilmAwards awards={film.awards} />
    </Page>
  );
}

function inHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}

/** The poster and title, over a still from the film. */
function FilmTop({ film: { title, year, kind, details } }: { film: FilmFacts }) {
  const isSeries = kind === "tv";
  const length = isSeries ? details?.seasons && plural(details.seasons, "season") : details?.minutes && inHours(details.minutes);
  return (
    <div className="profile-top film-top" style={{ "--h": hueFor(title) }}>
      {details?.backdropPath && (
        <div aria-hidden="true" className="profile-backdrop">
          <div>
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element -- TMDB already gives it at the right size */}
              <img src={`https://image.tmdb.org/t/p/w1280${details.backdropPath}`} alt="" fetchPriority="high" />
            </div>
          </div>
        </div>
      )}
      <div className="profile-portrait">
        <Poster title={title} posterPath={details?.posterPath ?? null} sizes="(width >= 760px) 300px, 120px" priority />
      </div>
      <div className="profile-text">
        <h1 className="wrap-anywhere italic">{title}</h1>
        <p className="mt-2.5 text-mute">{[isSeries ? "Series" : "Film", year ?? "date unknown", length].filter(Boolean).join(" · ")}</p>
        {!!details?.madeBy.length && (
          <p className="mt-1 text-mute">
            {isSeries ? "Created" : "Directed"} by <span className="text-ink">{details.madeBy.join(", ")}</span>
          </p>
        )}
        {details?.tagline && <p className="mt-[18px] max-w-[34ch] font-display text-[21px] leading-[1.4] italic">{details.tagline}</p>}
      </div>
    </div>
  );
}

/** The story and the facts. Whatever TMDB doesn't say is left out. */
function About({ film: { kind, details } }: { film: FilmFacts }) {
  if (!details) return null;
  const facts = [
    ["Genre", details.genres.join(", ")],
    [kind === "tv" ? "First shown" : "Released", details.released && dateInWords(details.released)],
    ["Episodes", details.episodes],
    ["Written by", details.writers.join(", ")],
    ["Country", details.countries.join(", ")],
    ["Original language", details.language],
    ["Original title", details.originalTitle],
  ].filter(([, value]) => value);
  if (!facts.length && !details.overview) return null;
  return (
    <section className="mt-14 max-w-[760px]">
      <h2 className="text-[30px]">About the {kind === "tv" ? "series" : "film"}</h2>
      {details.overview && <p className="mt-4 max-w-[62ch]">{details.overview}</p>}
      <dl className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(min(45%,170px),1fr))] gap-x-6 gap-y-5">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[14px] text-mute">{label}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-[13px] text-mute">
        Details and cast from{" "}
        <a href={details.source} className="underline underline-offset-4 hover:text-ink">
          TMDB
        </a>
        .
      </p>
    </section>
  );
}

function FilmAwards({ awards }: { awards: FilmFacts["awards"] }) {
  if (!awards.length) return null;
  return (
    <section className="mt-14 max-w-[760px]">
      <h2 className="mb-5 text-[30px]">Awards</h2>
      <ul className="border-t border-line">
        {awards.map(({ id, name, year, winner }) => (
          <li key={id} className="flex min-h-14 items-center gap-4 border-b border-line py-2.5">
            <span className="w-10 flex-none text-[15px] text-mute tabular-nums">{year}</span>
            <span className="min-w-0 flex-1">
              {name}
              <span className="block text-[15px] text-mute">{winner}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
