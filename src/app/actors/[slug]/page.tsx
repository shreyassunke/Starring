import type { Metadata } from "next";
import { cache } from "react";
import { ActorProfile } from "@/components/actor-profile";
import { Biography } from "@/components/bio";
import { Awards, Filmography } from "@/components/filmography";
import { Page } from "@/components/page";
import { seed } from "@/lib/collection";
import { findPerson } from "@/server/catalogue";
import { getDb } from "@/server/db";
import { withPortraits, withTmdb } from "@/server/tmdb";

/** A day. New imports reach pages that have already been made once this passes. */
export const revalidate = 86400;

/**
 * Pages are made on their first visit. Making them during the build would open the local database
 * from several processes at once, which it can't do.
 */
export function generateStaticParams() {
  return [];
}

/** Addresses ending in "-x" are actors people added, whom only their browser knows. */
const loadPerson = cache(async (slug: string) => (slug.endsWith("-x") ? null : findPerson(await getDb(), slug)));

export async function generateMetadata({ params }: PageProps<"/actors/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const actor = seed.actors.find((a) => a.id === slug);
  if (actor) return { title: actor.name, description: actor.tagline };
  // The page itself reports a failure; a missing title shouldn't get in first.
  const person = await loadPerson(slug).catch(() => null);
  return person ? { title: person.name, description: `The films and defining scenes of ${person.name}.` } : { title: "Actor" };
}

export default async function ActorPage({ params }: PageProps<"/actors/[slug]">) {
  const { slug } = await params;
  const found = await loadPerson(slug);
  const [[person = null], films] = await Promise.all([
    withPortraits(found ? [found] : []),
    found && withTmdb(found.films, found.tmdbId),
  ]);
  return (
    <Page>
      <ActorProfile
        slug={slug}
        person={person}
        work={
          <>
            {films && <Filmography films={films} thisYear={new Date().getFullYear()} />}
            {person && <Awards awards={person.awards} />}
          </>
        }
      >
        {person && <Biography bio={person.bio} today={new Date().toISOString().slice(0, 10)} />}
      </ActorProfile>
    </Page>
  );
}
